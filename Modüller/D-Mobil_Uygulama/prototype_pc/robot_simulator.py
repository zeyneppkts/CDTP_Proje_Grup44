"""
CDTP Grup 44 — Modül D
Sanal Robot Telemetri Simülatörü (WebSocket Sunucusu, 2 Hz JSON)

Fiziksel robot hazır olmadan mobil uygulamanın:
- 1-2 Hz canlı eğim (pitch_deg), pil (battery_pct) ve şarj (charging) göstergelerini,
- >2 s bağlantı kopma alarmını,
- 4 görev modunun otomatik Geçti/Kaldı mantığını
test edebilmesi için kullanılır.

Kullanım:
    python robot_simulator.py
    Mobil uygulamadan bağlanılacak adres: ws://<PC_IP>:8765
"""

import asyncio
import json
import math
import random
import socket
import sys
import time
from dataclasses import dataclass, field
from typing import Set

import websockets


@dataclass
class RobotState:
    mode: str = "STATIC"  # STATIC | FORWARD | BACKWARD | LEFT | RIGHT | CHARGING | FALL | DROP_LINK
    pitch_deg: float = 0.0
    charging: bool = False
    battery_pct: float = 84.0
    last_cmd: str = "STOP"
    cmd_ts_ms: int = field(default_factory=lambda: int(time.time() * 1000))
    tick: int = 0
    drop_until: float = 0.0

    def step(self) -> dict | None:
        now = time.time()
        now_ms = int(now * 1000)
        self.tick += 1

        # Bağlantı kopma testi (>2s sessizlik)
        if now < self.drop_until:
            return None

        if self.mode == "STATIC":
            self.pitch_deg = round(math.sin(self.tick * 0.4) * 1.2 + random.uniform(-0.3, 0.3), 2)
            self.charging = False
            self.battery_pct = max(10.0, round(self.battery_pct - 0.01, 2))
        elif self.mode == "FORWARD":
            self.pitch_deg = round(3.8 + random.uniform(-0.5, 0.5), 2)
            self.charging = False
            self.battery_pct = max(10.0, round(self.battery_pct - 0.03, 2))
        elif self.mode == "BACKWARD":
            self.pitch_deg = round(-3.8 + random.uniform(-0.5, 0.5), 2)
            self.charging = False
            self.battery_pct = max(10.0, round(self.battery_pct - 0.03, 2))
        elif self.mode in ("LEFT", "RIGHT"):
            self.pitch_deg = round(1.5 + random.uniform(-0.6, 0.6), 2)
            self.charging = False
        elif self.mode == "CHARGING":
            self.pitch_deg = round(0.2 + random.uniform(-0.1, 0.1), 2)
            self.charging = True
            self.battery_pct = min(100.0, round(self.battery_pct + 0.08, 2))
        elif self.mode == "FALL":
            self.pitch_deg = round(42.5 + random.uniform(-1.0, 1.0), 2)
            self.charging = False

        return {
            "ts_ms": now_ms,
            "pitch_deg": self.pitch_deg,
            "charging": self.charging,
            "battery_pct": round(self.battery_pct, 1),
            "last_cmd": self.last_cmd,
            "cmd_ts_ms": self.cmd_ts_ms,
        }


CLIENTS: Set[websockets.ServerConnection] = set()
STATE = RobotState()


def get_local_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return "127.0.0.1"


async def handle_client(websocket: websockets.ServerConnection) -> None:
    CLIENTS.add(websocket)
    peer = websocket.remote_address
    print(f"[+] Mobil istemci baglandi: {peer} (toplam: {len(CLIENTS)})")
    try:
        async for _ in websocket:
            # Mobil uygulama kabul testinde robota kontrol komutu gondermez; gelen mesajlar yok sayilir.
            pass
    except websockets.ConnectionClosed:
        pass
    finally:
        CLIENTS.discard(websocket)
        print(f"[-] Istemci ayrildi: {peer} (toplam: {len(CLIENTS)})")


async def broadcast_loop(hz: float = 2.0) -> None:
    interval = 1.0 / hz
    while True:
        packet = STATE.step()
        if packet is not None and CLIENTS:
            payload = json.dumps(packet)
            await asyncio.gather(
                *(client.send(payload) for client in list(CLIENTS)),
                return_exceptions=True,
            )
        await asyncio.sleep(interval)


async def console_control() -> None:
    menu = (
        "\n--- Sanal Robot Senaryo Kontrolu ---\n"
        "  1: Statik Denge (STOP)\n"
        "  2: Ileri Hareket (FORWARD)\n"
        "  3: Geri Hareket (BACKWARD)\n"
        "  4: Sola Don (LEFT)\n"
        "  5: Saga Don (RIGHT)\n"
        "  6: Sarj Istasyonu (charging=true)\n"
        "  7: Denge Bozulmasi (pitch ~42 deg)\n"
        "  8: 3.5 sn Baglanti Kopmasi Testi (>2s alarmi)\n"
        "  q: Cikis\n"
    )
    print(menu)
    loop = asyncio.get_running_loop()
    while True:
        cmd = await loop.run_in_executor(None, sys.stdin.readline)
        if not cmd:
            break
        key = cmd.strip().lower()
        now_ms = int(time.time() * 1000)

        if key == "1":
            STATE.mode, STATE.last_cmd, STATE.cmd_ts_ms = "STATIC", "STOP", now_ms
            print("[MOD] Statik Denge")
        elif key == "2":
            STATE.mode, STATE.last_cmd, STATE.cmd_ts_ms = "FORWARD", "FORWARD", now_ms
            print("[MOD] Ileri Hareket")
        elif key == "3":
            STATE.mode, STATE.last_cmd, STATE.cmd_ts_ms = "BACKWARD", "BACKWARD", now_ms
            print("[MOD] Geri Hareket")
        elif key == "4":
            STATE.mode, STATE.last_cmd, STATE.cmd_ts_ms = "LEFT", "LEFT", now_ms
            print("[MOD] Sola Don")
        elif key == "5":
            STATE.mode, STATE.last_cmd, STATE.cmd_ts_ms = "RIGHT", "RIGHT", now_ms
            print("[MOD] Saga Don")
        elif key == "6":
            STATE.mode, STATE.last_cmd, STATE.cmd_ts_ms = "CHARGING", "STOP", now_ms
            print("[MOD] Otomatik Sarj Aktif (charging=true)")
        elif key == "7":
            STATE.mode = "FALL"
            print("[MOD] Denge Bozulmasi (42 derece)")
        elif key == "8":
            STATE.drop_until = time.time() + 3.5
            print("[TEST] 3.5 saniyelik paket kesintisi baslatildi...")
        elif key == "q":
            print("Kapatiliyor...")
            for task in asyncio.all_tasks():
                task.cancel()
            break
        else:
            print(menu)


async def main() -> None:
    host = "0.0.0.0"
    port = 8765
    local_ip = get_local_ip()
    print("=" * 55)
    print(" CDTP Grup 44 — Sanal Robot Telemetri Simulatoru (2 Hz)")
    print(f" WebSocket Adresi : ws://{local_ip}:{port}")
    print("=" * 55)

    async with websockets.serve(handle_client, host, port):
        await asyncio.gather(broadcast_loop(hz=2.0), console_control())


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except (KeyboardInterrupt, asyncio.CancelledError):
        pass
