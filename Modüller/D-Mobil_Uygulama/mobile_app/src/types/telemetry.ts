export type RobotCommand = 'NONE' | 'FORWARD' | 'BACKWARD' | 'LEFT' | 'RIGHT' | 'STOP';

/**
 * docs/telemetry_schema.json ile birebir uyumlu telemetri paketi (A -> D)
 */
export interface TelemetryPacket {
  ts_ms: number;
  pitch_deg: number;
  charging: boolean;
  battery_pct: number;
  last_cmd: RobotCommand;
  cmd_ts_ms: number;
}

export type ConnectionStatus = 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED' | 'TIMEOUT';

export type MotionState =
  | 'STATIK_DENGE'
  | 'HAREKET_EDIYOR'
  | 'DONUYOR'
  | 'TOPARLANMA';

export type MotionDirection = 'ILERI' | 'GERI' | 'SAG' | 'SOL' | 'SABIT';

export type TaskId =
  | 'STATIC_BALANCE'
  | 'ROBOT_NAVIGATION'
  | 'CHARGING'
  | 'INTEGRATED_MISSION';

export interface TaskDefinition {
  id: TaskId;
  title: string;
  moduleCode: string;
  metricSummary: string;
  targetDurationSec?: number;
}

export const OFFICIAL_TASKS: TaskDefinition[] = [
  {
    id: 'STATIC_BALANCE',
    title: 'Statik Denge',
    moduleCode: 'Modül A',
    metricSummary: '30 sn dengede kalmak (±2 sn tolerans)',
    targetDurationSec: 30,
  },
  {
    id: 'ROBOT_NAVIGATION',
    title: 'Robot Yönlendirmesi',
    moduleCode: 'Modül B',
    metricSummary: 'Doğru yön ve 0.8–1.2 m kat edilen mesafe',
  },
  {
    id: 'CHARGING',
    title: 'Şarj Etme',
    moduleCode: 'Modül C',
    metricSummary: 'Şarj başlangıcının 5 sn içinde tespit edilmesi',
  },
  {
    id: 'INTEGRATED_MISSION',
    title: 'Bütünleşik Görev',
    moduleCode: 'Modül E',
    metricSummary: 'İlaç kutusu + 5 sn bekleme + otonom şarj',
  },
];

export interface VisualMetrics {
  distanceMeters: number;
  motionState: MotionState;
  direction: MotionDirection;
  medicineBoxIntact: boolean;
  dockAligned: boolean;
}

export interface TimelineSample {
  tSec: number;
  pitchDeg: number | null;
  charging: boolean;
  distanceMeters: number;
  motionState: MotionState;
  direction: MotionDirection;
  lastCommand: RobotCommand;
}

export interface TestSessionStats {
  taskId: TaskId;
  startedAtIso: string;
  endedAtIso: string;
  durationSec: number;
  holdSteadySec: number;
  maxAbsPitchDeg: number;
  fallDetected: boolean;
  maxConnectionGapMs: number;
  connectionViolated: boolean;
  chargingDetectedAtSec: number | null;
  distanceMeters: number;
  dominantDirection: MotionDirection;
  lastCommand: RobotCommand;
  medicineBoxIntact: boolean;
  finalBatteryPct: number | null;
  sampleCount: number;
  videoUri: string | null;
  timeline: TimelineSample[];
}

export interface TestReportPayload {
  schemaVersion: '1.1';
  project: 'YTU-EEF-CDTP-Grup44';
  reportId: string;
  taskTitle: string;
  moduleCode: string;
  stats: TestSessionStats;
  passed: boolean;
  reasons: string[];
}

export interface SealedTestReport {
  payload: TestReportPayload;
  sha256: string;
  sealedAtIso: string;
  fileUri: string | null;
}
