/*
 * CDTP Grup 44 — Modül A -> Modül D Telemetri Köprüsü (ESP32 SoftAP + WebSocket)
 *
 * Gereken Kütüphaneler (Arduino Library Manager):
 *   - WebSockets by Markus Sattler (WebSocketsServer)
 *
 * Bağlantı Bilgileri:
 *   Wi-Fi SSID : CDTP_Grup44_Robot
 *   Wi-Fi Şifre: cdtp44robot
 *   Robot IP   : 192.168.4.1
 *   WebSocket  : ws://192.168.4.1:8765
 *
 * Not: Mobil uygulama salt okunur çalışır; kabul testi kuralı gereği
 *      WebSocket üzerinden robota hiçbir sürüş komutu kabul edilmez.
 */

#include <WiFi.h>
#include <WebSocketsServer.h>

const char* AP_SSID = "CDTP_Grup44_Robot";
const char* AP_PASS = "cdtp44robot";
const uint16_t WS_PORT = 8765;

// Donanım pin örnekleri (Modül A & C pin yerleşimine göre güncelleyin)
const int PIN_CHG_STAT = 34;  // Şarj devresi donanımsal CHG/STAT çıkışı (aktif LOW/HIGH kontrol edin)

WebSocketsServer webSocket(WS_PORT);

// Modül A, B ve C tarafından güncellenecek ortak durum değişkenleri
volatile float g_pitchDeg = 0.0f;
volatile bool g_charging = false;
volatile float g_batteryPct = 85.0f;
String g_lastCmd = "STOP";
unsigned long g_cmdTsMs = 0;

unsigned long g_lastSendMs = 0;
const unsigned long TELEMETRY_INTERVAL_MS = 500;  // 2 Hz (>= 1 Hz şartname)

void onWebSocketEvent(uint8_t num, WStype_t type, uint8_t* payload, size_t length) {
  (void)payload;
  (void)length;
  if (type == WStype_CONNECTED) {
    Serial.printf("[WS] Mobil istemci baglandi (#%u)\n", num);
  } else if (type == WStype_DISCONNECTED) {
    Serial.printf("[WS] Mobil istemci ayrildi (#%u)\n", num);
  }
  // WStype_TEXT bilerek yok sayılır (telefondan manuel komut yasaktır)
}

void broadcastTelemetry() {
  unsigned long nowMs = millis();

  // TODO (Modül A): IMU/Kalman filtresinden güncel eğim açısını g_pitchDeg değişkenine yazın
  // TODO (Modül B): Eldivenden gelen son komutu ("FORWARD","BACKWARD","LEFT","RIGHT","STOP") g_lastCmd'ye yazın
  // TODO (Modül C): Donanımsal CHG/STAT pininden gerçek şarj durumunu okuyun:
  // g_charging = (digitalRead(PIN_CHG_STAT) == LOW);

  char jsonBuf[256];
  snprintf(
      jsonBuf,
      sizeof(jsonBuf),
      "{\"ts_ms\":%lu,\"pitch_deg\":%.2f,\"charging\":%s,\"battery_pct\":%.1f,\"last_cmd\":\"%s\",\"cmd_ts_ms\":%lu}",
      nowMs,
      g_pitchDeg,
      g_charging ? "true" : "false",
      g_batteryPct,
      g_lastCmd.c_str(),
      g_cmdTsMs);

  webSocket.broadcastTXT(jsonBuf);
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_CHG_STAT, INPUT);

  WiFi.mode(WIFI_AP);
  WiFi.softAP(AP_SSID, AP_PASS);
  IPAddress ip = WiFi.softAPIP();
  Serial.print("[AP] CDTP_Grup44_Robot hazir -> ws://");
  Serial.print(ip);
  Serial.printf(":%u\n", WS_PORT);

  webSocket.begin();
  webSocket.onEvent(onWebSocketEvent);
}

void loop() {
  webSocket.loop();

  unsigned long nowMs = millis();
  if (nowMs - g_lastSendMs >= TELEMETRY_INTERVAL_MS) {
    g_lastSendMs = nowMs;
    broadcastTelemetry();
  }
}
