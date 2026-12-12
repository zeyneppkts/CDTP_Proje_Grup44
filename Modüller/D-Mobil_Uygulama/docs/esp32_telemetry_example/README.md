# ESP32 Telemetri Köprüsü (Modül A → Modül D)

Bu klasördeki [`esp32_ws_server.ino`](esp32_ws_server.ino) dosyası, denge robotu üzerindeki ana ESP32 kartının mobil uygulamaya (Modül D) **Wi-Fi SoftAP + WebSocket (2 Hz JSON)** üzerinden telemetri göndermesi için hazır başlangıç şablonudur.

## Hızlı Kurulum (Arduino IDE)

1. **Kütüphane Kurulumu:** Arduino IDE → *Library Manager* → **`WebSockets` by Markus Sattler** paketini kurun.
2. **Sensör Bağlantıları (`broadcastTelemetry` içinde):**
   - `g_pitchDeg`: IMU/Kalman filtresinden gelen güncel eğim açısı (derece).
   - `g_charging`: Şarj devresinin donanımsal `CHG/STAT` pininden okunan gerçek şarj durumu (`true`/`false`).
   - `g_batteryPct`: Batarya gerilim bölücü ADC okuması (`0–100`).
   - `g_lastCmd` & `g_cmdTsMs`: Eldivenden (Modül B) gelen son komut (`FORWARD`, `BACKWARD`, `LEFT`, `RIGHT`, `STOP`).
3. **Telefondan Bağlanma:**
   - Telefonu **`CDTP_Grup44_Robot`** Wi-Fi ağına bağlayın (şifre: `cdtp44robot`).
   - Mobil uygulamada **`ESP32 SoftAP`** profiline tıklayıp **`Bağlan`** butonuna basın (`ws://192.168.4.1:8765`).

> **Şartname Notu:** WebSocket sunucusu gelen mesajları bilerek yok sayar; kabul testinde telefondan robota sürüş komutu gönderilemez.
