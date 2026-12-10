# Modül D — Mobil İzleme ve Değerlendirme Uygulaması

**Sorumlu:** Zeynep Pektaş (Bilgisayar Mühendisliği)  
**Hedef Ölçüt:** Ö4 (20 Puan — 4×5 puanlık alt test) + Ö5 Bütünleşik Görev Raporlaması (20 Puan)

---

## Klasör Yapısı

```text
Modüller/D-Mobil_Uygulama/
├── README.md                         # Bu dosya (Ö4 kabul kriterleri ve çalıştırma rehberi)
├── docs/
│   ├── telemetry_schema.json         # Robot (A) -> Mobil (D) ortak JSON veri sözleşmesi
│   ├── aruco_markers/                # Basılıp robota/istasyona/kutuya yapıştırılacak DICT_4X4_50 PNG'ler
│   └── esp32_telemetry_example/      # Modül A için hazır ESP32 SoftAP + 2 Hz WebSocket şablonu
├── prototype_pc/
│   ├── robot_simulator.py            # 2 Hz WebSocket sanal robot simülatörü
│   ├── aruco_tracker.py              # PC OpenCV ArUco görsel takip prototipi
│   ├── generate_aruco.py             # DICT_4X4_50 işaretçi üretici
│   └── verify_report.py              # Bağımsız SHA-256 rapor bütünlük doğrulayıcı
├── mobile_app/                       # React Native (Expo + TypeScript) çapraz platform mobil uygulama
└── sample_reports/                   # SHA-256 mühürlü örnek test raporu çıktıları (geçerli & bozulmuş)
```

---

## Ö4 Kabul Kriterleri ve Geliştirme Kontrol Listesi

### 1. Kablosuz Telemetri (5 Puan)
* [x] Robot SoftAP (`ws://192.168.4.1:8765`) veya PC simülatörüne salt okunur WebSocket bağlantısı
* [x] 1–2 Hz sıklığında `pitch_deg`, `charging`, `battery_pct` ve `last_cmd` verilerini canlı gösterme
* [x] Bağlantı kesintisinin 2 s sınırını aşması durumunda görsel uyarı ve rapor ihlal kaydı üretme
* [x] Modül A ekibi için hazır ESP32 WebSocket sunucu şablonu (`docs/esp32_telemetry_example/esp32_ws_server.ino`)

### 2. Kamera Tabanlı Görsel Takip (5 Puan)
* [x] Sabit telefon kamerasından canlı görüntü akışı alma (`expo-camera`)
* [x] Cihaz içi saf TypeScript `DICT_4X4_50` ArUco tespiti ve otomatik piksel-santimetre kalibrasyonu (`ID 0`: 8/10/12 cm)
* [x] Robot hareket durumunu (*STATIK_DENGE*, *HAREKET_EDIYOR*, *DONUYOR*, *TOPARLANMA*) ve yönünü (*ILERI*, *GERI*, *SAG*, *SOL*) canlı HUD üzerinde gösterme
* [x] Şarj istasyonu (`ID 1`, ≤ 30 cm) ve ilaç kutusu (`ID 2`, düşme kontrolü) görsel doğrulaması

### 3. Otomatik Görev Değerlendirme (5 Puan)
* [x] Arayüzden 4 görev modunu seçebilme (*Statik Denge*, *Robot Yönlendirmesi*, *Şarj Etme*, *Bütünleşik Görev*)
* [x] "Testi Başlat" / "Testi Bitir" zaman damgası ve otomatik bitiş koşulları (*Statik Denge* 30 sn, *Şarj Etme* şarj tespiti)
* [x] Süre (±2 s), mesafe (0.8–1.2 m), komut–yön tutarlılığı, 5 sn bekleme ve şarj sinyaline göre otomatik **Geçti / Kaldı** kararı
* [x] Ö5 Bütünleşik Görev için 4 bağımsız tekrar (4×5 = 20 puan) seri takip paneli

### 4. Değiştirilemez Raporlama (5 Puan)
* [x] Test boyunca 1 Hz zaman damgalı telemetri/görsel kayıt (`timeline[]`) ve opsiyonel MP4 video kaydı
* [x] Test sonunda JSON sonuç raporu oluşturma, `SHA-256` ile mühürleme (`expo-crypto`) ve cihazda kalıcı saklama
* [x] Rapor ekranında ve PC'de (`verify_report.py`) bağımsız kriptografik bütünlük doğrulama

---

## Hızlı Çalıştırma ve Test

### 1. Mobil Uygulama (Expo Go — Android / iOS)
```powershell
cd Modüller/D-Mobil_Uygulama/mobile_app
npm install
npm start -- -c
```

### 2. Sanal Robot Telemetri Simülatörü (PC)
```powershell
cd Modüller/D-Mobil_Uygulama/prototype_pc
.\.venv\Scripts\python robot_simulator.py
```

### 3. Otomatik Birim Testleri ve Rapor Doğrulama
```powershell
cd Modüller/D-Mobil_Uygulama/mobile_app
npx tsc --noEmit
npm test

cd ..\prototype_pc
.\.venv\Scripts\python verify_report.py ..\sample_reports\sample_passed_report.json
```
