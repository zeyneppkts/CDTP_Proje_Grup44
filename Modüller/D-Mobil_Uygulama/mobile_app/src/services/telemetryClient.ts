import { ConnectionStatus, RobotCommand, TelemetryPacket } from '../types/telemetry';

export type DemoScenario = 'STATIC' | 'FORWARD' | 'CHARGING' | 'FALL' | 'DROP_LINK';

export interface TelemetrySnapshot {
  status: ConnectionStatus;
  latest: TelemetryPacket | null;
  hz: number;
  lastPacketAgeMs: number;
  maxGapMs: number;
  disconnectCount: number;
  errorMessage: string | null;
  demoMode: boolean;
}

type Listener = (snapshot: TelemetrySnapshot) => void;

const VALID_COMMANDS = new Set<RobotCommand>([
  'NONE',
  'FORWARD',
  'BACKWARD',
  'LEFT',
  'RIGHT',
  'STOP',
]);

/**
 * Ö4.1: Robot ile >=1 Hz kablosuz telemetri bağlantısı ve 2000 ms kopma denetçisi.
 * - Gerçek testte ESP32 SoftAP WebSocket sunucusuna salt okunur bağlanır.
 * - Saha/sunum testi için dahili Demo Simülatörü desteği içerir (varsayılan kapalı).
 */
export class TelemetryClient {
  private ws: WebSocket | null = null;
  private url = '';
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private demoTimer: ReturnType<typeof setInterval> | null = null;
  private shouldReconnect = false;

  private demoMode = false;
  private demoScenario: DemoScenario = 'STATIC';
  private demoTick = 0;
  private demoBattery = 86;
  private demoDropUntil = 0;

  private status: ConnectionStatus = 'DISCONNECTED';
  private latest: TelemetryPacket | null = null;
  private lastPacketAtMs: number | null = null;
  private recentTimestamps: number[] = [];
  private maxGapMs = 0;
  private disconnectCount = 0;
  private errorMessage: string | null = null;
  private listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  resetSessionMetrics(): void {
    this.maxGapMs = 0;
    this.disconnectCount = 0;
    if (this.status === 'CONNECTED' || this.demoMode) {
      this.lastPacketAtMs = Date.now();
      this.errorMessage = null;
    }
    this.emit();
  }

  connect(url: string): void {
    this.disconnect();
    this.demoMode = false;
    this.url = url.trim();
    this.shouldReconnect = true;
    this.errorMessage = null;
    this.openSocket();
    this.startWatchdog();
  }

  startDemoMode(scenario: DemoScenario = 'STATIC'): void {
    this.disconnect();
    this.demoMode = true;
    this.demoScenario = scenario;
    this.demoTick = 0;
    this.demoDropUntil = 0;
    this.shouldReconnect = true;
    this.status = 'CONNECTED';
    this.lastPacketAtMs = Date.now();
    this.errorMessage = null;
    this.startWatchdog();

    this.demoTimer = setInterval(() => {
      const now = Date.now();
      if (now < this.demoDropUntil) return;

      this.demoTick += 1;
      let pitchDeg = Number((Math.sin(this.demoTick * 0.4) * 1.3).toFixed(2));
      let charging = false;
      let lastCmd: RobotCommand = 'STOP';

      if (this.demoScenario === 'FORWARD') {
        pitchDeg = Number((3.6 + Math.sin(this.demoTick) * 0.4).toFixed(2));
        lastCmd = 'FORWARD';
      } else if (this.demoScenario === 'CHARGING') {
        pitchDeg = 0.2;
        charging = true;
        this.demoBattery = Math.min(100, Number((this.demoBattery + 0.1).toFixed(1)));
      } else if (this.demoScenario === 'FALL') {
        pitchDeg = 38.5;
      }

      const packet: TelemetryPacket = {
        ts_ms: now,
        pitch_deg: pitchDeg,
        charging,
        battery_pct: this.demoBattery,
        last_cmd: lastCmd,
        cmd_ts_ms: now,
      };
      this.ingestPacket(packet);
    }, 500);

    this.emit();
  }

  setDemoScenario(scenario: DemoScenario): void {
    this.demoScenario = scenario;
    if (scenario === 'DROP_LINK') {
      this.demoDropUntil = Date.now() + 3200;
      this.demoScenario = 'STATIC';
    }
  }

  disconnect(): void {
    this.shouldReconnect = false;
    this.demoMode = false;
    if (this.demoTimer) {
      clearInterval(this.demoTimer);
      this.demoTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    this.status = 'DISCONNECTED';
    this.emit();
  }

  private ingestPacket(parsed: TelemetryPacket): void {
    const now = Date.now();
    if (this.lastPacketAtMs !== null) {
      const gap = now - this.lastPacketAtMs;
      if (gap > this.maxGapMs) {
        this.maxGapMs = gap;
      }
    }
    this.lastPacketAtMs = now;
    this.latest = parsed;
    this.status = 'CONNECTED';
    this.errorMessage = null;

    this.recentTimestamps.push(now);
    const cutoff = now - 5000;
    this.recentTimestamps = this.recentTimestamps.filter((t) => t >= cutoff);
    this.emit();
  }

  private openSocket(): void {
    if (!this.url) return;
    this.status = 'CONNECTING';
    this.emit();

    try {
      const socket = new WebSocket(this.url);
      this.ws = socket;

      socket.onopen = () => {
        this.status = 'CONNECTED';
        this.errorMessage = null;
        this.lastPacketAtMs = Date.now();
        this.emit();
      };

      socket.onmessage = (event) => {
        const parsed = this.parsePacket(String(event.data));
        if (parsed) {
          this.ingestPacket(parsed);
        }
      };

      socket.onerror = () => {
        this.errorMessage = 'WebSocket bağlantı hatası';
        this.emit();
      };

      socket.onclose = () => {
        if (this.shouldReconnect && !this.demoMode) {
          this.status = 'TIMEOUT';
          this.disconnectCount += 1;
          this.emit();
          this.reconnectTimer = setTimeout(() => this.openSocket(), 1000);
        } else {
          this.status = 'DISCONNECTED';
          this.emit();
        }
      };
    } catch (err) {
      this.status = 'DISCONNECTED';
      this.errorMessage = err instanceof Error ? err.message : 'Geçersiz WebSocket adresi';
      this.emit();
    }
  }

  private startWatchdog(): void {
    let consecutiveOverLimit = 0;
    this.watchdogTimer = setInterval(() => {
      if (!this.shouldReconnect || this.lastPacketAtMs === null) return;
      const age = Date.now() - this.lastPacketAtMs;
      if (age > 2000) {
        consecutiveOverLimit += 1;
        // Ardışık 2 kontrolde (gerçek kopma) ihlal kaydet; anlık JS kare gecikmesinde sahte alarm verme
        if (consecutiveOverLimit >= 2) {
          if (age > this.maxGapMs) {
            this.maxGapMs = age;
          }
          if (this.status !== 'TIMEOUT') {
            this.status = 'TIMEOUT';
            this.disconnectCount += 1;
            this.errorMessage = `2 sn bağlantı sınırı aşıldı (${(age / 1000).toFixed(1)} sn)`;
          }
        }
      } else {
        consecutiveOverLimit = 0;
      }
      this.emit();
    }, 250);
  }

  private parsePacket(raw: string): TelemetryPacket | null {
    try {
      const obj = JSON.parse(raw);
      if (
        typeof obj.ts_ms !== 'number' ||
        typeof obj.pitch_deg !== 'number' ||
        typeof obj.charging !== 'boolean' ||
        typeof obj.battery_pct !== 'number' ||
        typeof obj.cmd_ts_ms !== 'number' ||
        !VALID_COMMANDS.has(obj.last_cmd)
      ) {
        return null;
      }
      return obj as TelemetryPacket;
    } catch {
      return null;
    }
  }

  getSnapshot(): TelemetrySnapshot {
    const now = Date.now();
    const lastPacketAgeMs = this.lastPacketAtMs ? now - this.lastPacketAtMs : 0;
    const hz = Number((this.recentTimestamps.length / 5).toFixed(1));
    return {
      status: this.status,
      latest: this.latest,
      hz,
      lastPacketAgeMs,
      maxGapMs: this.maxGapMs,
      disconnectCount: this.disconnectCount,
      errorMessage: this.errorMessage,
      demoMode: this.demoMode,
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((l) => l(snap));
  }
}
