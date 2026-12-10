"""
CDTP Grup 44 — Modül D
DICT_4X4_50 ArUco işaretçilerini (ID 0: Robot, ID 1: Şarj İstasyonu, ID 2: İlaç Kutusu)
beyaz kenar boşluğu (quiet zone) ile basılabilir PNG olarak üretir.
"""

from pathlib import Path
import cv2
import numpy as np

OUTPUT_DIR = Path(__file__).resolve().parent.parent / "docs" / "aruco_markers"

MARKERS = [
    (0, "robot_10cm", 1000, "ID 0 - ROBOT (10x10 cm)"),
    (1, "sarj_istasyonu_8cm", 800, "ID 1 - SARJ ISTASYONU (8x8 cm)"),
    (2, "ilac_kutusu_4cm", 600, "ID 2 - ILAC KUTUSU (4x4 cm)"),
]


def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    aruco_dict = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)

    for marker_id, slug, size_px, label in MARKERS:
        marker_img = cv2.aruco.generateImageMarker(aruco_dict, marker_id, size_px)
        border = int(size_px * 0.15)
        canvas = np.full(
            (size_px + border * 2 + 60, size_px + border * 2),
            255,
            dtype=np.uint8,
        )
        canvas[border : border + size_px, border : border + size_px] = marker_img

        cv2.putText(
            canvas,
            label,
            (border, size_px + border + 42),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.9,
            (0,),
            2,
            cv2.LINE_AA,
        )

        out_path = OUTPUT_DIR / f"aruco_4x4_id{marker_id}_{slug}.png"
        ok, encoded = cv2.imencode(".png", canvas)
        if not ok:
            raise RuntimeError(f"PNG kodlama hatasi: {out_path}")
        encoded.tofile(str(out_path))
        print(f"[OK] Olusturuldu: {out_path}")


if __name__ == "__main__":
    main()
