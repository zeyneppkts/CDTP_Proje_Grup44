"""
CDTP Grup 44 — Modül D
Masaüstü OpenCV + ArUco (DICT_4X4_50) Görsel Takip Prototipi

Özellikler:
- Robot üzerindeki ID 0 ArUco işaretçisinden (varsayılan 10 cm) anlık piksel -> cm kalibrasyonu.
- Başlangıç referansına göre kat edilen mesafe (metre) hesabı.
- Hareket durumu sınıflandırması: STATIK_DENGE, HAREKET_EDIYOR, DONUYOR, TOPARLANMA.
- Hareket yönü tespiti: ILERI, GERI, SAG, SOL, SABIT.
- 'r' tuşu ile başlangıç noktasını sıfırlama, 'q' ile çıkış.
"""

from collections import deque
import math
import time
import cv2
import numpy as np

ROBOT_MARKER_ID = 0
DOCK_MARKER_ID = 1
BOX_MARKER_ID = 2
ROBOT_MARKER_SIZE_CM = 10.0  # Baskı boyutunuza göre güncelleyin


def marker_center_and_size(corners: np.ndarray) -> tuple[tuple[float, float], float, float]:
    pts = corners.reshape(4, 2)
    cx = float(np.mean(pts[:, 0]))
    cy = float(np.mean(pts[:, 1]))
    # 4 kenar uzunluğunun ortalaması -> piksel cinsinden işaretçi kenarı
    edges = [np.linalg.norm(pts[(i + 1) % 4] - pts[i]) for i in range(4)]
    side_px = float(np.mean(edges))
    # Üst kenar vektöründen yönelim açısı (derece)
    dx = pts[1][0] - pts[0][0]
    dy = pts[1][1] - pts[0][1]
    angle_deg = math.degrees(math.atan2(dy, dx))
    return (cx, cy), side_px, angle_deg


def classify_motion(
    history: deque[tuple[float, float, float, float]],
    px_per_cm: float,
) -> tuple[str, str]:
    """Son ~0.4 saniyelik pencereden hareket durumunu ve yönünü sınıflandırır."""
    if len(history) < 2 or px_per_cm <= 0:
        return "STATIK_DENGE", "SABIT"

    t0, x0, y0, a0 = history[0]
    t1, x1, y1, a1 = history[-1]
    dt = max(t1 - t0, 1e-3)

    dx_cm = (x1 - x0) / px_per_cm
    dy_cm = (y1 - y0) / px_per_cm
    speed_cm_s = math.hypot(dx_cm, dy_cm) / dt
    ang_rate_deg_s = abs(((a1 - a0 + 180) % 360) - 180) / dt

    if speed_cm_s < 4.0 and ang_rate_deg_s < 12.0:
        return "STATIK_DENGE", "SABIT"
    if ang_rate_deg_s >= 20.0 and speed_cm_s < 8.0:
        direction = "SAG" if ((a1 - a0 + 180) % 360) - 180 > 0 else "SOL"
        return "DONUYOR", direction
    if speed_cm_s >= 4.0:
        if abs(dx_cm) >= abs(dy_cm):
            direction = "SAG" if dx_cm > 0 else "SOL"
        else:
            direction = "ILERI" if dy_cm < 0 else "GERI"
        return "HAREKET_EDIYOR", direction

    return "TOPARLANMA", "SABIT"


def main() -> None:
    cap = cv2.VideoCapture(0)
    if not cap.isOpened():
        print("[HATA] Kamera acilamadi.")
        return

    aruco_dict = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
    detector = cv2.aruco.ArucoDetector(aruco_dict, cv2.aruco.DetectorParameters())

    origin_px: tuple[float, float] | None = None
    history: deque[tuple[float, float, float, float]] = deque(maxlen=12)

    print("Kamera baslatildi. 'r': baslangic noktasini sifirla | 'q': cikis")

    while True:
        ok, frame = cap.read()
        if not ok:
            break

        corners_list, ids, _ = detector.detectMarkers(frame)
        status_text = "ROBOT BULUNAMADI (ID 0)"
        distance_m = 0.0
        motion_state = "BEKLENIYOR"
        direction = "-"
        box_visible = False

        if ids is not None:
            cv2.aruco.drawDetectedMarkers(frame, corners_list, ids)
            id_map = {int(m_id): c for c, m_id in zip(corners_list, ids.flatten())}
            box_visible = BOX_MARKER_ID in id_map

            if ROBOT_MARKER_ID in id_map:
                (cx, cy), side_px, angle_deg = marker_center_and_size(id_map[ROBOT_MARKER_ID])
                px_per_cm = side_px / ROBOT_MARKER_SIZE_CM

                if origin_px is None:
                    origin_px = (cx, cy)

                dist_cm = math.hypot(cx - origin_px[0], cy - origin_px[1]) / max(px_per_cm, 1e-3)
                distance_m = dist_cm / 100.0

                history.append((time.time(), cx, cy, angle_deg))
                motion_state, direction = classify_motion(history, px_per_cm)
                status_text = f"Mesafe: {distance_m:.2f} m | Durum: {motion_state} | Yon: {direction}"

                # Başlangıç noktasından güncel merkeze çizgi
                cv2.circle(frame, (int(origin_px[0]), int(origin_px[1])), 6, (0, 255, 255), -1)
                cv2.line(
                    frame,
                    (int(origin_px[0]), int(origin_px[1])),
                    (int(cx), int(cy)),
                    (0, 255, 0),
                    2,
                )

        # HUD Paneli
        cv2.rectangle(frame, (10, 10), (630, 95), (20, 24, 32), -1)
        cv2.putText(frame, status_text, (20, 42), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (0, 255, 180), 2)
        cv2.putText(
            frame,
            f"Ilac Kutusu (ID 2): {'VAR' if box_visible else 'GORUNMUYOR'} | [r] Sifirla  [q] Cikis",
            (20, 76),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            (220, 220, 220),
            1,
        )

        cv2.imshow("CDTP Grup 44 - ArUco Takip Prototipi", frame)
        key = cv2.waitKey(1) & 0xFF
        if key == ord("q"):
            break
        if key == ord("r"):
            origin_px = None
            history.clear()
            print("[BILGI] Baslangic noktasi sifirlandi.")

    cap.release()
    cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
