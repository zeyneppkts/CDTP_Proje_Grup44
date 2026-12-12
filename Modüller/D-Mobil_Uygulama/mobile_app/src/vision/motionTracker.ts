import { MotionDirection, MotionState } from '../types/telemetry';
import { DetectedMarker, Point2D } from './arucoDetector';

export const ROBOT_MARKER_ID = 0;
export const DOCK_MARKER_ID = 1;
export const BOX_MARKER_ID = 2;

export interface VisualTrackingState {
  robotVisible: boolean;
  dockVisible: boolean;
  boxVisible: boolean;
  calibrated: boolean;
  pxPerCm: number;
  distanceMeters: number;
  dockDistanceCm: number | null;
  dockAligned: boolean;
  motionState: MotionState;
  direction: MotionDirection;
  medicineBoxIntact: boolean;
  originNormalized: Point2D | null;
  markers: DetectedMarker[];
  processingMs: number;
}

interface HistorySample {
  tSec: number;
  x: number;
  y: number;
  angleDeg: number;
}

/**
 * prototype_pc/aruco_tracker.py mantığının mobil sürümü.
 * - ID 0 (Robot, 10 cm) üzerinden otomatik piksel/cm kalibrasyonu
 * - Başlangıç noktasına göre kat edilen mesafe (metre)
 * - Hareket durumu (STATIK_DENGE / HAREKET_EDIYOR / DONUYOR / TOPARLANMA) ve yön tespiti
 * - ID 1 (Şarj istasyonu) <= 30 cm yaklaşma kontrolü
 * - ID 2 (İlaç kutusu) düşme/kaybolma kontrolü (2.5 sn tolerans penceresi ile)
 */
export class VisualMotionTracker {
  private robotMarkerSizeCm: number;
  private pxPerCm = 0;
  private originPx: Point2D | null = null;
  private originNorm: Point2D | null = null;
  private history: HistorySample[] = [];
  private boxEverSeen = false;
  private lastBoxSeenMs = 0;
  private medicineBoxIntact = true;

  constructor(robotMarkerSizeCm = 10.0) {
    this.robotMarkerSizeCm = robotMarkerSizeCm;
  }

  setRobotMarkerSizeCm(cm: number): void {
    if (cm > 1 && cm < 50) {
      this.robotMarkerSizeCm = cm;
    }
  }

  resetSession(): void {
    this.originPx = null;
    this.originNorm = null;
    this.history = [];
    this.boxEverSeen = false;
    this.lastBoxSeenMs = 0;
    this.medicineBoxIntact = true;
  }

  update(
    markers: DetectedMarker[],
    processingMs: number,
    telemetryPitchDeg: number | null,
    nowMs = Date.now()
  ): VisualTrackingState {
    const robot = markers.find((m) => m.id === ROBOT_MARKER_ID) ?? null;
    const dock = markers.find((m) => m.id === DOCK_MARKER_ID) ?? null;
    const box = markers.find((m) => m.id === BOX_MARKER_ID) ?? null;

    if (box) {
      this.boxEverSeen = true;
      this.lastBoxSeenMs = nowMs;
      this.medicineBoxIntact = true;
    } else if (this.boxEverSeen && nowMs - this.lastBoxSeenMs > 2500) {
      // Kutu başlangıçta göründü ama 2.5 sn'den uzun süredir yok -> düşmüş kabul edilir
      this.medicineBoxIntact = false;
    }

    let distanceMeters = 0;
    let motionState: MotionState = 'STATIK_DENGE';
    let direction: MotionDirection = 'SABIT';
    let dockDistanceCm: number | null = null;
    let dockAligned = false;

    if (robot) {
      const instantPxPerCm = robot.sidePx / this.robotMarkerSizeCm;
      this.pxPerCm =
        this.pxPerCm === 0
          ? instantPxPerCm
          : this.pxPerCm * 0.75 + instantPxPerCm * 0.25;

      if (!this.originPx) {
        this.originPx = { ...robot.center };
        this.originNorm = { ...robot.normalizedCenter };
      }

      if (this.pxPerCm > 0 && this.originPx) {
        const distCm =
          Math.hypot(
            robot.center.x - this.originPx.x,
            robot.center.y - this.originPx.y
          ) / this.pxPerCm;
        distanceMeters = Number((distCm / 100).toFixed(2));
      }

      this.history.push({
        tSec: nowMs / 1000,
        x: robot.center.x,
        y: robot.center.y,
        angleDeg: robot.angleDeg,
      });
      if (this.history.length > 8) {
        this.history.shift();
      }

      const classified = this.classifyMotion(telemetryPitchDeg);
      motionState = classified.state;
      direction = classified.direction;

      if (dock && this.pxPerCm > 0) {
        const dCm =
          Math.hypot(
            robot.center.x - dock.center.x,
            robot.center.y - dock.center.y
          ) / this.pxPerCm;
        dockDistanceCm = Number(dCm.toFixed(1));
        dockAligned = dCm <= 30.0;
      }
    }

    return {
      robotVisible: Boolean(robot),
      dockVisible: Boolean(dock),
      boxVisible: Boolean(box),
      calibrated: this.pxPerCm > 0,
      pxPerCm: Number(this.pxPerCm.toFixed(2)),
      distanceMeters,
      dockDistanceCm,
      dockAligned,
      motionState,
      direction,
      medicineBoxIntact: this.medicineBoxIntact,
      originNormalized: this.originNorm,
      markers,
      processingMs,
    };
  }

  private classifyMotion(
    telemetryPitchDeg: number | null
  ): { state: MotionState; direction: MotionDirection } {
    if (telemetryPitchDeg !== null && Math.abs(telemetryPitchDeg) >= 10.0) {
      return { state: 'TOPARLANMA', direction: 'SABIT' };
    }
    if (this.history.length < 2 || this.pxPerCm <= 0) {
      return { state: 'STATIK_DENGE', direction: 'SABIT' };
    }

    const first = this.history[0];
    const last = this.history[this.history.length - 1];
    const dt = Math.max(last.tSec - first.tSec, 0.05);

    const dxCm = (last.x - first.x) / this.pxPerCm;
    const dyCm = (last.y - first.y) / this.pxPerCm;
    const speedCmS = Math.hypot(dxCm, dyCm) / dt;

    let dAngle = ((last.angleDeg - first.angleDeg + 180) % 360) - 180;
    if (dAngle < -180) dAngle += 360;
    const angRate = Math.abs(dAngle) / dt;

    if (speedCmS < 4.0 && angRate < 12.0) {
      return { state: 'STATIK_DENGE', direction: 'SABIT' };
    }
    if (angRate >= 20.0 && speedCmS < 8.0) {
      return { state: 'DONUYOR', direction: dAngle > 0 ? 'SAG' : 'SOL' };
    }
    if (speedCmS >= 4.0) {
      if (Math.abs(dxCm) >= Math.abs(dyCm)) {
        return { state: 'HAREKET_EDIYOR', direction: dxCm > 0 ? 'SAG' : 'SOL' };
      }
      return { state: 'HAREKET_EDIYOR', direction: dyCm < 0 ? 'ILERI' : 'GERI' };
    }

    return { state: 'TOPARLANMA', direction: 'SABIT' };
  }
}
