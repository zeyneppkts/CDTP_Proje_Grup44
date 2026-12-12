/**
 * OpenCV DICT_4X4_50 ikili (4x4) matrisleri (1 = beyaz, 0 = siyah).
 * Doğrudan OpenCV 5.1 cv2.aruco.DICT_4X4_50 sözlüğünden doğrulanmıştır.
 * ID 0: Robot Gövdesi (10x10 cm)
 * ID 1: Şarj İstasyonu (8x8 cm)
 * ID 2: İlaç Kutusu (4x4 cm)
 */
export const DICT_4X4_50: Record<number, number[][]> = {
  0: [
    [1, 0, 1, 1],
    [0, 1, 0, 1],
    [0, 0, 1, 1],
    [0, 0, 1, 0],
  ],
  1: [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [1, 0, 0, 1],
    [1, 0, 1, 0],
  ],
  2: [
    [0, 0, 1, 1],
    [0, 0, 1, 1],
    [0, 0, 1, 0],
    [1, 1, 0, 1],
  ],
  3: [
    [1, 0, 0, 1],
    [1, 0, 0, 1],
    [0, 1, 0, 0],
    [0, 1, 1, 0],
  ],
  4: [
    [0, 1, 0, 1],
    [0, 1, 0, 0],
    [1, 0, 0, 1],
    [1, 1, 1, 0],
  ],
  5: [
    [0, 1, 1, 1],
    [1, 0, 0, 1],
    [1, 1, 0, 0],
    [1, 1, 0, 1],
  ],
  6: [
    [1, 0, 0, 1],
    [1, 1, 1, 0],
    [0, 0, 1, 0],
    [1, 1, 1, 0],
  ],
  7: [
    [1, 1, 0, 0],
    [0, 1, 0, 0],
    [1, 1, 1, 1],
    [0, 0, 1, 0],
  ],
  8: [
    [1, 1, 1, 1],
    [1, 1, 1, 0],
    [1, 1, 0, 1],
    [1, 0, 1, 0],
  ],
  9: [
    [1, 1, 0, 0],
    [1, 1, 1, 1],
    [0, 1, 0, 1],
    [0, 1, 1, 0],
  ],
};

function rotate90CW(mat: number[][]): number[][] {
  const n = mat.length;
  const out: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      out[c][n - 1 - r] = mat[r][c];
    }
  }
  return out;
}

function hammingDistance(a: number[][], b: number[][]): number {
  let dist = 0;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (a[r][c] !== b[r][c]) dist++;
    }
  }
  return dist;
}

export interface ArucoMatch {
  id: number;
  rotationSteps: number; // 0, 1, 2, 3 (90° CW)
  hamming: number;
}

/**
 * 4x4 bit matrisini tüm 4 dönme açısında DICT_4X4_50 ile eşleştirir.
 * Maksimum 1 bit hata toleransı (gürültülü ışık koşulları için) tanır.
 */
export function matchAruco4x4(bits: number[][], maxHamming = 1): ArucoMatch | null {
  let best: ArucoMatch | null = null;
  let current = bits;

  for (let rot = 0; rot < 4; rot++) {
    for (const [idStr, pattern] of Object.entries(DICT_4X4_50)) {
      const dist = hammingDistance(current, pattern);
      if (dist <= maxHamming && (best === null || dist < best.hamming)) {
        best = {
          id: Number(idStr),
          rotationSteps: rot,
          hamming: dist,
        };
      }
    }
    current = rotate90CW(current);
  }

  return best;
}
