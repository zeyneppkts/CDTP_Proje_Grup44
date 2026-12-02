import { ConnectionStatus, RobotCommand, TelemetryPacket } from '../types/telemetry';

export interface TelemetrySnapshot {
  status: ConnectionStatus;
  latest: TelemetryPacket | null;
  hz: number;
  lastPacketAgeMs: number;
  maxGapMs: number;
  disconnectCount: number;
  errorMessage: string | null;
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
 * Not: Kabul testi kuralı gereği bu istemci robota hiçbir kontrol komutu göndermez (salt okunur).
 */
export class TelemetryClient {
  private ws: WebSocket | null = null;
  private url = '';
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private shouldReconnect = false;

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
    this.emit();
  }

  connect(url: string): void {
    this.disconnect();
    this.url = url.trim();
    this.shouldReconnect = true;
    this.errorMessage = null;
    this.openSocket();
    this.startWatchdog();
  }

  disconnect(): void {
    this.shouldReconnect = false;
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
        if (!parsed) return;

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

        // Son 5 saniyedeki paket sayısından gerçek zamanlı Hz hesabı
        this.recentTimestamps.push(now);
        const cutoff = now - 5000;
        this.recentTimestamps = this.recentTimestamps.filter((t) => t >= cutoff);

        this.emit();
      };

      socket.onerror = () => {
        this.errorMessage = 'WebSocket bağlantı hatası';
        this.emit();
      };

      socket.onclose = () => {
        if (this.shouldReconnect) {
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
    this.watchdogTimer = setInterval(() => {
      if (!this.shouldReconnect || this.lastPacketAtMs === null) return;
      const age = Date.now() - this.lastPacketAtMs;
      if (age > this.maxGapMs) {
        this.maxGapMs = age;
      }
      // Teknik şartname: Bağlantı uygulama çalışırken 2 sn'den fazla kopmamalıdır
      if (age > 2000 && this.status !== 'TIMEOUT') {
        this.status = 'TIMEOUT';
        this.disconnectCount += 1;
        this.errorMessage = `2 sn bağlantı sınırı aşıldı (${(age / 1000).toFixed(1)} sn)`;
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
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((l) => l(snap));
  }
}
