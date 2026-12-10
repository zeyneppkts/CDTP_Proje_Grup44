import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, '..');
const tmpDir = path.join(appDir, '.tmp_test_build');

// 1. İlgili TypeScript modüllerini geçici CJS çıktısına derle
fs.rmSync(tmpDir, { recursive: true, force: true });
execSync(
  `npx tsc --ignoreConfig --skipLibCheck src/types/telemetry.ts src/services/taskEvaluator.ts src/vision/arucoDict.ts src/vision/arucoDetector.ts src/vision/motionTracker.ts --module commonjs --target es2020 --esModuleInterop --outDir "${tmpDir}"`,
  { cwd: appDir, stdio: 'inherit' }
);

const { evaluateTestSession } = await import(
  `file:///${path.join(tmpDir, 'services', 'taskEvaluator.js').replace(/\\/g, '/')}`
);
const { VisualMotionTracker } = await import(
  `file:///${path.join(tmpDir, 'vision', 'motionTracker.js').replace(/\\/g, '/')}`
);
const { DICT_4X4_50 } = await import(
  `file:///${path.join(tmpDir, 'vision', 'arucoDict.js').replace(/\\/g, '/')}`
);
const { detectArucoMarkers } = await import(
  `file:///${path.join(tmpDir, 'vision', 'arucoDetector.js').replace(/\\/g, '/')}`
);

function makeBaseStats(overrides = {}) {
  return {
    taskId: 'STATIC_BALANCE',
    startedAtIso: '2026-12-10T08:00:00.000Z',
    endedAtIso: '2026-12-10T08:00:30.000Z',
    durationSec: 30.0,
    holdSteadySec: 30.0,
    maxAbsPitchDeg: 3.2,
    fallDetected: false,
    maxConnectionGapMs: 520,
    connectionViolated: false,
    chargingDetectedAtSec: null,
    distanceMeters: 0.02,
    dominantDirection: 'SABIT',
    lastCommand: 'STOP',
    medicineBoxIntact: true,
    finalBatteryPct: 84,
    sampleCount: 60,
    videoUri: null,
    timeline: [],
    ...overrides,
  };
}

let passedCount = 0;
function test(name, fn) {
  fn();
  passedCount++;
  console.log(`  [PASS] ${name}`);
}

console.log('=== Modül D Otomatik Test Paketi ===');

// Ö4.3 — Statik Denge
test('Statik Denge: 30 sn dengede -> GEÇTİ', () => {
  const res = evaluateTestSession(makeBaseStats({ taskId: 'STATIC_BALANCE', durationSec: 30 }));
  assert.equal(res.passed, true);
});

test('Statik Denge: >2 sn bağlantı kopması -> KALDI', () => {
  const res = evaluateTestSession(
    makeBaseStats({ taskId: 'STATIC_BALANCE', maxConnectionGapMs: 2400, connectionViolated: true })
  );
  assert.equal(res.passed, false);
});

// Ö4.3 — Robot Yönlendirmesi
test('Robot Yönlendirmesi: 1.0 m ve FORWARD==ILERI -> GEÇTİ', () => {
  const res = evaluateTestSession(
    makeBaseStats({
      taskId: 'ROBOT_NAVIGATION',
      distanceMeters: 1.02,
      lastCommand: 'FORWARD',
      dominantDirection: 'ILERI',
    })
  );
  assert.equal(res.passed, true);
});

test('Robot Yönlendirmesi: yön uyuşmazlığı (FORWARD vs GERI) -> KALDI', () => {
  const res = evaluateTestSession(
    makeBaseStats({
      taskId: 'ROBOT_NAVIGATION',
      distanceMeters: 1.0,
      lastCommand: 'FORWARD',
      dominantDirection: 'GERI',
    })
  );
  assert.equal(res.passed, false);
});

test('Robot Yönlendirmesi: mesafe aralık dışı (0.55 m) -> KALDI', () => {
  const res = evaluateTestSession(
    makeBaseStats({
      taskId: 'ROBOT_NAVIGATION',
      distanceMeters: 0.55,
      lastCommand: 'FORWARD',
      dominantDirection: 'ILERI',
    })
  );
  assert.equal(res.passed, false);
});

// Ö4.3 — Şarj Etme
test('Şarj Etme: 3.2 sn içinde şarj başlangıcı -> GEÇTİ', () => {
  const res = evaluateTestSession(
    makeBaseStats({ taskId: 'CHARGING', chargingDetectedAtSec: 3.2 })
  );
  assert.equal(res.passed, true);
});

test('Şarj Etme: 6.1 sn gecikmeli şarj -> KALDI', () => {
  const res = evaluateTestSession(
    makeBaseStats({ taskId: 'CHARGING', chargingDetectedAtSec: 6.1 })
  );
  assert.equal(res.passed, false);
});

// Ö5 — Bütünleşik Görev
test('Bütünleşik Görev: kutu sağlam + 6 sn bekleme + şarj -> GEÇTİ', () => {
  const res = evaluateTestSession(
    makeBaseStats({
      taskId: 'INTEGRATED_MISSION',
      holdSteadySec: 6.0,
      chargingDetectedAtSec: 22.4,
      medicineBoxIntact: true,
    })
  );
  assert.equal(res.passed, true);
});

test('Bütünleşik Görev: ilaç kutusu düştü -> KALDI', () => {
  const res = evaluateTestSession(
    makeBaseStats({
      taskId: 'INTEGRATED_MISSION',
      holdSteadySec: 6.0,
      chargingDetectedAtSec: 22.4,
      medicineBoxIntact: false,
    })
  );
  assert.equal(res.passed, false);
});

// Görsel Takipçi (VisualMotionTracker)
test('VisualMotionTracker: 10 cm işaretçiden 1.00 m hareket ve istasyon hizalama', () => {
  const tracker = new VisualMotionTracker(10.0);
  const mk = (id, x, y, sidePx = 20) => ({
    id,
    corners: [
      { x: x - 10, y: y - 10 },
      { x: x + 10, y: y - 10 },
      { x: x + 10, y: y + 10 },
      { x: x - 10, y: y + 10 },
    ],
    normalizedCorners: [
      { x: 0.1, y: 0.1 },
      { x: 0.2, y: 0.1 },
      { x: 0.2, y: 0.2 },
      { x: 0.1, y: 0.2 },
    ],
    center: { x, y },
    normalizedCenter: { x: x / 320, y: y / 240 },
    sidePx,
    angleDeg: 0,
    hamming: 0,
  });

  // 20 px / 10 cm = 2 px/cm -> 200 px hareket = 100 cm = 1.00 m
  tracker.update([mk(0, 100, 220, 20), mk(2, 100, 200, 8)], 12, 1.0, 1000);
  const s2 = tracker.update([mk(0, 100, 20, 20), mk(1, 120, 20, 16), mk(2, 100, 10, 8)], 12, 2.0, 2000);

  assert.equal(s2.calibrated, true);
  assert.equal(s2.distanceMeters, 1.0);
  assert.equal(s2.direction, 'ILERI');
  assert.equal(s2.motionState, 'HAREKET_EDIYOR');
  assert.equal(s2.dockAligned, true);
  assert.equal(s2.medicineBoxIntact, true);
});

// Saf TS ArUco Dedektörü (Tek karede ID 0, ID 1, ID 2 eşzamanlı tespit)
test('detectArucoMarkers: tek RGBA karede ID 0, ID 1 ve ID 2 (hamming=0)', () => {
  const W = 320;
  const H = 240;
  const rgba = new Uint8Array(W * H * 4);
  rgba.fill(245); // Beyaz arka plan

  function drawMarker(id, ox, oy, cellPx) {
    const bits = DICT_4X4_50[id];
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        const isBorder = r === 0 || r === 5 || c === 0 || c === 5;
        const val = isBorder ? 10 : bits[r - 1][c - 1] === 1 ? 245 : 10;
        for (let py = 0; py < cellPx; py++) {
          for (let px = 0; px < cellPx; px++) {
            const x = ox + c * cellPx + px;
            const y = oy + r * cellPx + py;
            const idx = (y * W + x) * 4;
            rgba[idx] = val;
            rgba[idx + 1] = val;
            rgba[idx + 2] = val;
            rgba[idx + 3] = 255;
          }
        }
      }
    }
  }

  drawMarker(0, 20, 60, 12);   // 72x72 px -> Robot
  drawMarker(1, 130, 60, 10);  // 60x60 px -> Şarj istasyonu
  drawMarker(2, 230, 60, 8);   // 48x48 px -> İlaç kutusu

  const result = detectArucoMarkers(rgba, W, H);
  const foundIds = result.markers.map((m) => m.id).sort((a, b) => a - b);
  assert.deepEqual(foundIds, [0, 1, 2]);
  for (const m of result.markers) {
    assert.equal(m.hamming, 0);
  }
});

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log(`\nTüm ${passedCount} test başarıyla geçti.`);
