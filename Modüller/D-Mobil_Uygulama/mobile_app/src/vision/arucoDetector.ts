import { matchAruco4x4 } from './arucoDict';

export interface Point2D {
  x: number;
  y: number;
}

export interface DetectedMarker {
  id: number;
  /** Saat yönünde 4 köşe (piksel — işlenen görüntü koordinatında) */
  corners: [Point2D, Point2D, Point2D, Point2D];
  /** Ekrana çizim için [0..1] normalize edilmiş köşeler */
  normalizedCorners: [Point2D, Point2D, Point2D, Point2D];
  center: Point2D;
  normalizedCenter: Point2D;
  sidePx: number;
  angleDeg: number;
  hamming: number;
}

export interface DetectionFrameResult {
  width: number;
  height: number;
  markers: DetectedMarker[];
  processingMs: number;
}

/**
 * RGBA görüntüyü maxDim boyutuna indirgeyip gri tonlamaya çevirir.
 */
function downsampleToGray(
  rgba: Uint8Array,
  srcW: number,
  srcH: number,
  maxDim = 320
): { gray: Uint8Array; width: number; height: number } {
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const width = Math.max(16, Math.round(srcW * scale));
  const height = Math.max(16, Math.round(srcH * scale));
  const gray = new Uint8Array(width * height);

  const stepX = srcW / width;
  const stepY = srcH / height;

  for (let y = 0; y < height; y++) {
    const sy = Math.min(srcH - 1, Math.floor(y * stepY));
    const rowOff = sy * srcW * 4;
    const dstOff = y * width;
    for (let x = 0; x < width; x++) {
      const sx = Math.min(srcW - 1, Math.floor(x * stepX));
      const idx = rowOff + sx * 4;
      // BT.601 luma
      gray[dstOff + x] = (rgba[idx] * 77 + rgba[idx + 1] * 150 + rgba[idx + 2] * 29) >> 8;
    }
  }

  return { gray, width, height };
}

/**
 * Integral görüntü kullanarak hızlı yerel uyarlanabilir eşikleme (Adaptive Mean).
 * Siyah (koyu) pikseller = 1, beyaz (açık) pikseller = 0.
 */
function adaptiveThresholdDark(
  gray: Uint8Array,
  width: number,
  height: number,
  radius = 9,
  cOffset = 7
): Uint8Array {
  const stride = width + 1;
  const integral = new Int32Array(stride * (height + 1));

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const gRow = y * width;
    const iRow = (y + 1) * stride;
    const prevRow = y * stride;
    for (let x = 0; x < width; x++) {
      rowSum += gray[gRow + x];
      integral[iRow + x + 1] = integral[prevRow + x + 1] + rowSum;
    }
  }

  const binary = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    const rowOff = y * width;
    const iY0 = y0 * stride;
    const iY1 = (y1 + 1) * stride;
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[iY1 + x1 + 1] -
        integral[iY0 + x1 + 1] -
        integral[iY1 + x0] +
        integral[iY0 + x0];
      const mean = sum / area;
      binary[rowOff + x] = gray[rowOff + x] < mean - cOffset ? 1 : 0;
    }
  }

  return binary;
}

/**
 * Koyu bağlantılı bileşenleri (ArUco siyah dış çerçevesi adayları) bulur ve
 * her bileşenin 4 uç köşesini çıkarır.
 */
function findCandidateQuads(
  binary: Uint8Array,
  width: number,
  height: number
): [Point2D, Point2D, Point2D, Point2D][] {
  const visited = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const quads: [Point2D, Point2D, Point2D, Point2D][] = [];

  const minPixels = Math.max(80, Math.floor(width * height * 0.0012));
  const maxPixels = Math.floor(width * height * 0.55);

  for (let start = 0; start < width * height; start++) {
    if (binary[start] !== 1 || visited[start]) continue;

    let sp = 0;
    stack[sp++] = start;
    visited[start] = 1;

    let count = 0;
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;

    // 4 uç köşe adayı (x+y min/max ve x-y min/max)
    let tlSum = Infinity;
    let brSum = -Infinity;
    let trDiff = -Infinity;
    let blDiff = Infinity;
    let tl: Point2D = { x: 0, y: 0 };
    let tr: Point2D = { x: 0, y: 0 };
    let br: Point2D = { x: 0, y: 0 };
    let bl: Point2D = { x: 0, y: 0 };

    while (sp > 0) {
      const idx = stack[--sp];
      const y = Math.floor(idx / width);
      const x = idx - y * width;
      count++;

      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      const s = x + y;
      const d = x - y;
      if (s < tlSum) {
        tlSum = s;
        tl = { x, y };
      }
      if (s > brSum) {
        brSum = s;
        br = { x, y };
      }
      if (d > trDiff) {
        trDiff = d;
        tr = { x, y };
      }
      if (d < blDiff) {
        blDiff = d;
        bl = { x, y };
      }

      // 4-komşuluk
      if (x > 0) {
        const n = idx - 1;
        if (binary[n] === 1 && !visited[n]) {
          visited[n] = 1;
          stack[sp++] = n;
        }
      }
      if (x + 1 < width) {
        const n = idx + 1;
        if (binary[n] === 1 && !visited[n]) {
          visited[n] = 1;
          stack[sp++] = n;
        }
      }
      if (y > 0) {
        const n = idx - width;
        if (binary[n] === 1 && !visited[n]) {
          visited[n] = 1;
          stack[sp++] = n;
        }
      }
      if (y + 1 < height) {
        const n = idx + width;
        if (binary[n] === 1 && !visited[n]) {
          visited[n] = 1;
          stack[sp++] = n;
        }
      }
    }

    if (count < minPixels || count > maxPixels) continue;

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bw < 18 || bh < 18) continue;

    const aspect = bw / bh;
    if (aspect < 0.45 || aspect > 2.2) continue;

    // 4 köşenin kenar uzunluklarını kontrol et
    const e0 = Math.hypot(tr.x - tl.x, tr.y - tl.y);
    const e1 = Math.hypot(br.x - tr.x, br.y - tr.y);
    const e2 = Math.hypot(bl.x - br.x, bl.y - br.y);
    const e3 = Math.hypot(tl.x - bl.x, tl.y - bl.y);
    const minE = Math.min(e0, e1, e2, e3);
    const maxE = Math.max(e0, e1, e2, e3);
    if (minE < 14 || maxE / minE > 2.2) continue;

    quads.push([tl, tr, br, bl]);
  }

  return quads;
}

/**
 * Birim kareden (u,v) -> dörtgen köşelerine bilineer haritalama ile
 * 6x6 ArUco hücrelerinin ortalama parlaklığını örnekler.
 */
function sampleAruco6x6(
  gray: Uint8Array,
  width: number,
  height: number,
  quad: [Point2D, Point2D, Point2D, Point2D]
): number[][] | null {
  const [tl, tr, br, bl] = quad;
  const cellMeans: number[][] = Array.from({ length: 6 }, () => new Array(6).fill(0));
  let minVal = 255;
  let maxVal = 0;

  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 6; col++) {
      let sum = 0;
      let samples = 0;
      // Her hücrenin iç merkez bölgesinden 3x3 alt örnekleme
      for (const dv of [0.35, 0.5, 0.65]) {
        const v = (row + dv) / 6;
        for (const du of [0.35, 0.5, 0.65]) {
          const u = (col + du) / 6;
          const x =
            (1 - u) * (1 - v) * tl.x +
            u * (1 - v) * tr.x +
            u * v * br.x +
            (1 - u) * v * bl.x;
          const y =
            (1 - u) * (1 - v) * tl.y +
            u * (1 - v) * tr.y +
            u * v * br.y +
            (1 - u) * v * bl.y;
          const ix = Math.max(0, Math.min(width - 1, Math.round(x)));
          const iy = Math.max(0, Math.min(height - 1, Math.round(y)));
          sum += gray[iy * width + ix];
          samples++;
        }
      }
      const mean = sum / samples;
      cellMeans[row][col] = mean;
      if (mean < minVal) minVal = mean;
      if (mean > maxVal) maxVal = mean;
    }
  }

  // Kontrast yetersizse işaretçi değildir
  if (maxVal - minVal < 25) return null;

  const thresh = (minVal + maxVal) * 0.5;

  // Dış 1 hücrelik siyah çerçeveyi doğrula (20 hücrenin en az 16'sı siyah olmalı)
  let darkBorder = 0;
  for (let i = 0; i < 6; i++) {
    if (cellMeans[0][i] < thresh) darkBorder++;
    if (cellMeans[5][i] < thresh) darkBorder++;
  }
  for (let i = 1; i < 5; i++) {
    if (cellMeans[i][0] < thresh) darkBorder++;
    if (cellMeans[i][5] < thresh) darkBorder++;
  }
  if (darkBorder < 16) return null;

  // İç 4x4 veri bitlerini çıkar (1 = beyaz, 0 = siyah)
  const bits: number[][] = Array.from({ length: 4 }, (_, r) =>
    Array.from({ length: 4 }, (_, c) => (cellMeans[r + 1][c + 1] >= thresh ? 1 : 0))
  );
  return bits;
}

/**
 * Otsu küresel eşikleme (ekran parlaması veya yüksek kontrastlı kareler için yedek geçiş).
 */
function otsuThresholdDark(gray: Uint8Array): Uint8Array {
  const hist = new Int32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;

  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      threshold = t;
    }
  }

  const binary = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) {
    binary[i] = gray[i] < threshold ? 1 : 0;
  }
  return binary;
}

/**
 * RGBA görüntü tamponunda DICT_4X4_50 ArUco işaretçilerini tespit eder.
 * Gerçek kamera fotoğrafları için çift geçişli (Adaptive + Otsu) çalışır.
 */
export function detectArucoMarkers(
  rgba: Uint8Array,
  srcWidth: number,
  srcHeight: number
): DetectionFrameResult {
  const t0 = Date.now();
  const { gray, width, height } = downsampleToGray(rgba, srcWidth, srcHeight, 320);

  const byId = new Map<number, DetectedMarker>();

  const runPass = (binary: Uint8Array) => {
    const quads = findCandidateQuads(binary, width, height);
    for (const quad of quads) {
      const bits = sampleAruco6x6(gray, width, height, quad);
      if (!bits) continue;

      const match = matchAruco4x4(bits, 1);
      if (!match) continue;

      const shift = (4 - match.rotationSteps) % 4;
      const rotated: [Point2D, Point2D, Point2D, Point2D] = [
        quad[shift % 4],
        quad[(shift + 1) % 4],
        quad[(shift + 2) % 4],
        quad[(shift + 3) % 4],
      ];

      const cx = (rotated[0].x + rotated[1].x + rotated[2].x + rotated[3].x) / 4;
      const cy = (rotated[0].y + rotated[1].y + rotated[2].y + rotated[3].y) / 4;
      const edges = [0, 1, 2, 3].map((i) => {
        const a = rotated[i];
        const b = rotated[(i + 1) % 4];
        return Math.hypot(b.x - a.x, b.y - a.y);
      });
      const sidePx = (edges[0] + edges[1] + edges[2] + edges[3]) / 4;
      const angleDeg =
        (Math.atan2(rotated[1].y - rotated[0].y, rotated[1].x - rotated[0].x) * 180) /
        Math.PI;

      const marker: DetectedMarker = {
        id: match.id,
        corners: rotated,
        normalizedCorners: [
          { x: rotated[0].x / width, y: rotated[0].y / height },
          { x: rotated[1].x / width, y: rotated[1].y / height },
          { x: rotated[2].x / width, y: rotated[2].y / height },
          { x: rotated[3].x / width, y: rotated[3].y / height },
        ],
        center: { x: cx, y: cy },
        normalizedCenter: { x: cx / width, y: cy / height },
        sidePx,
        angleDeg,
        hamming: match.hamming,
      };

      const existing = byId.get(match.id);
      if (!existing || marker.hamming < existing.hamming || marker.sidePx > existing.sidePx) {
        byId.set(match.id, marker);
      }
    }
  };

  // 1. Geçiş: Geniş pencereli yerel uyarlanabilir eşikleme (gölge/ışık değişimleri)
  runPass(adaptiveThresholdDark(gray, width, height, 18, 6));

  // 2. Geçiş: İşaretçi bulunamadıysa küresel Otsu eşikleme (ekran/parlak kâğıt)
  if (byId.size === 0) {
    runPass(otsuThresholdDark(gray));
  }

  return {
    width,
    height,
    markers: Array.from(byId.values()),
    processingMs: Date.now() - t0,
  };
}
