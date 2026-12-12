import {
  MotionDirection,
  MotionState,
  RobotCommand,
  TelemetryPacket,
  TestSessionStats,
} from '../types/telemetry';

export interface EvaluationResult {
  passed: boolean;
  reasons: string[];
}

export const FALL_PITCH_THRESHOLD_DEG = 28.0;
export const RECOVERY_PITCH_THRESHOLD_DEG = 10.0;
export const MAX_CONNECTION_GAP_MS = 2000;

const COMMAND_TO_EXPECTED_DIRECTION: Partial<Record<RobotCommand, MotionDirection>> = {
  FORWARD: 'ILERI',
  BACKWARD: 'GERI',
  LEFT: 'SOL',
  RIGHT: 'SAG',
};

/**
 * Eğim ve hareket verisinden teknik şartnamedeki 4 hareket durumunu türetir:
 * - STATIK_DENGE
 * - HAREKET_EDIYOR
 * - DONUYOR
 * - TOPARLANMA
 */
export function inferMotionFromTelemetry(
  packet: TelemetryPacket | null
): { state: MotionState; direction: MotionDirection } {
  if (!packet) {
    return { state: 'STATIK_DENGE', direction: 'SABIT' };
  }
  const absPitch = Math.abs(packet.pitch_deg);
  if (absPitch >= RECOVERY_PITCH_THRESHOLD_DEG) {
    return { state: 'TOPARLANMA', direction: 'SABIT' };
  }
  switch (packet.last_cmd) {
    case 'FORWARD':
      return { state: 'HAREKET_EDIYOR', direction: 'ILERI' };
    case 'BACKWARD':
      return { state: 'HAREKET_EDIYOR', direction: 'GERI' };
    case 'LEFT':
      return { state: 'DONUYOR', direction: 'SOL' };
    case 'RIGHT':
      return { state: 'DONUYOR', direction: 'SAG' };
    default:
      return { state: 'STATIK_DENGE', direction: 'SABIT' };
  }
}

/**
 * Ö4.3 & Ö5: Seçilen 4 görevden her biri için teknik şartnamedeki metriklere göre
 * otomatik Geçti / Kaldı değerlendirmesi yapar.
 */
export function evaluateTestSession(stats: TestSessionStats): EvaluationResult {
  const reasons: string[] = [];
  let passed = true;

  // Ortak kurallar (Bütün testler için geçerli)
  if (stats.connectionViolated || stats.maxConnectionGapMs > MAX_CONNECTION_GAP_MS) {
    passed = false;
    reasons.push(
      `Bağlantı kopması 2 sn sınırını aştı (maks: ${(stats.maxConnectionGapMs / 1000).toFixed(2)} sn).`
    );
  } else {
    reasons.push(
      `Kablosuz bağlantı kararlı (maks kesinti: ${(stats.maxConnectionGapMs / 1000).toFixed(2)} sn ≤ 2.0 sn).`
    );
  }

  if (stats.fallDetected) {
    passed = false;
    reasons.push(
      `Denge bozulması/devrilme tespit edildi (maks eğim: ${stats.maxAbsPitchDeg.toFixed(1)}°).`
    );
  } else {
    reasons.push(`Aktif denge korundu (maks eğim: ${stats.maxAbsPitchDeg.toFixed(1)}°).`);
  }

  if (!stats.medicineBoxIntact) {
    passed = false;
    reasons.push('Standart ilaç kutusu görev sırasında düştü / kayboldu.');
  }

  // Görev bazlı kurallar
  switch (stats.taskId) {
    case 'STATIC_BALANCE': {
      // 30 sn ± 2 sn tolerans (en az 28 sn dengede)
      const okDuration = stats.durationSec >= 28.0;
      if (!okDuration) {
        passed = false;
        reasons.push(
          `Statik denge süresi yetersiz: ${stats.durationSec.toFixed(1)} sn (hedef: 30 sn ±2 sn).`
        );
      } else {
        reasons.push(`Statik denge süresi sağlandı: ${stats.durationSec.toFixed(1)} sn.`);
      }
      break;
    }

    case 'ROBOT_NAVIGATION': {
      const okDistance = stats.distanceMeters >= 0.8 && stats.distanceMeters <= 1.2;
      if (!okDistance) {
        passed = false;
        reasons.push(
          `Kat edilen mesafe hedef aralığın dışında: ${stats.distanceMeters.toFixed(2)} m (hedef: 0.80–1.20 m).`
        );
      } else {
        reasons.push(`Mesafe koşulu sağlandı: ${stats.distanceMeters.toFixed(2)} m.`);
      }

      const expectedDir = COMMAND_TO_EXPECTED_DIRECTION[stats.lastCommand];
      if (stats.dominantDirection === 'SABIT') {
        passed = false;
        reasons.push('Geçerli bir yön hareketi tespit edilemedi.');
      } else if (expectedDir && stats.dominantDirection !== expectedDir) {
        passed = false;
        reasons.push(
          `Yön uyuşmazlığı: Eldiven komutu ${stats.lastCommand} (${expectedDir}), kameradan ölçülen yön ${stats.dominantDirection}.`
        );
      } else {
        reasons.push(
          `Hareket yönü doğrulandı: ${stats.dominantDirection} (komut: ${stats.lastCommand}).`
        );
      }
      break;
    }

    case 'CHARGING': {
      const okCharge =
        stats.chargingDetectedAtSec !== null && stats.chargingDetectedAtSec <= 5.0;
      if (!okCharge) {
        passed = false;
        reasons.push(
          stats.chargingDetectedAtSec === null
            ? 'Şarj başlangıcı (charging=true) tespit edilemedi.'
            : `Şarj 5 sn sınırından geç başladı (${stats.chargingDetectedAtSec.toFixed(1)} sn).`
        );
      } else {
        reasons.push(
          `Otomatik şarj ${stats.chargingDetectedAtSec!.toFixed(1)} sn içinde tespit edildi (≤ 5 sn).`
        );
      }
      break;
    }

    case 'INTEGRATED_MISSION': {
      const okHold = stats.holdSteadySec >= 5.0;
      if (!okHold) {
        passed = false;
        reasons.push(
          `Hedef/başlangıç dengede bekleme süresi yetersiz: ${stats.holdSteadySec.toFixed(1)} sn (hedef: ≥ 5.0 sn).`
        );
      } else {
        reasons.push(
          `Dengede bekleme süresi sağlandı: ${stats.holdSteadySec.toFixed(1)} sn (≥ 5.0 sn).`
        );
      }

      const okCharge = stats.chargingDetectedAtSec !== null;
      if (!okCharge) {
        passed = false;
        reasons.push('Görev sonunda otomatik şarj başlangıcı doğrulanamadı.');
      } else {
        reasons.push(
          `Bütünleşik görev sonunda şarj doğrulandı (${stats.chargingDetectedAtSec!.toFixed(1)} sn).`
        );
      }

      if (stats.medicineBoxIntact) {
        reasons.push('İlaç kutusu görev boyunca güvenli biçimde taşındı.');
      }
      break;
    }
  }

  return { passed, reasons };
}
