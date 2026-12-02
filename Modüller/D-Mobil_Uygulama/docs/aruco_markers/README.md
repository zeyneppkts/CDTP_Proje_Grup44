# ArUco İşaretçileri (`DICT_4X4_50`)

Bu klasörde robot, şarj istasyonu ve ilaç kutusunun sabit telefon kamerasıyla yüksek doğrulukla takip edilmesi için kullanılacak `DICT_4X4_50` ArUco işaretçileri bulunur.

## İşaretçi Kimlik (ID) Atamaları

| Marker ID | Nesne | Önerilen Baskı Boyutu | Kullanım Amacı |
| :---: | :--- | :---: | :--- |
| **ID 0** | Denge Robotu Gövdesi | `10 x 10 cm` | Piksel-santimetre kalibrasyonu, merkez konumu (`0.8-1.2 m` mesafe), yön ve hareket durumu |
| **ID 1** | Otomatik Şarj İstasyonu | `8 x 8 cm` | Şarj istasyonu yaklaşma bölgesi (`30 cm`) ve yerleşim tespiti |
| **ID 2** | Standart İlaç Kutusu | `4 x 4 cm` | İlaç kutusunun robot üzerinde taşınıp taşınmadığının görsel takibi |

## Baskı ve Montaj Kuralları
1. İşaretçiler **mat beyaz kâğıda** yüksek kontrastlı siyah-beyaz basılmalıdır (parlak/laminasyonlu yüzey ışık yansıması yapar).
2. Siyah karenin etrafında en az **1–2 cm beyaz kenar boşluğu (quiet zone)** bırakılmalıdır.
3. İşaretçi baskı sonrası cetvelle ölçülerek gerçek kenar uzunluğu (cm) doğrulanmalıdır.

## İşaretçileri Yeniden Üretme
```bash
cd ../../prototype_pc
python generate_aruco.py
```
