"""
CDTP Grup 44 — Modül D
Bağımsız SHA-256 Test Raporu Bütünlük Doğrulayıcı (Ö4.4)

Mobil uygulamadan dışa aktarılan cdtp_rapor_*.json dosyalarının sonradan
elle değiştirilip değiştirilmediğini kriptografik olarak doğrular.

Kullanım:
    python verify_report.py ../sample_reports/sample_passed_report.json
"""

import hashlib
import json
import sys
from pathlib import Path


def verify_report_file(path: Path) -> tuple[bool, str, str]:
    data = json.loads(path.read_text(encoding="utf-8"))
    payload = data["payload"]
    expected_hash = data["sha256"]

    # JS JSON.stringify(payload) ile birebir aynı kompakt anahtar/ayırıcı biçimi
    canonical = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    actual_hash = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    return actual_hash == expected_hash, actual_hash, expected_hash


def main() -> int:
    if len(sys.argv) < 2:
        print("Kullanım: python verify_report.py <rapor.json>")
        return 2

    report_path = Path(sys.argv[1])
    if not report_path.exists():
        print(f"[HATA] Dosya bulunamadı: {report_path}")
        return 2

    ok, actual, expected = verify_report_file(report_path)
    print(f"Dosya   : {report_path.name}")
    print(f"Beklenen: {expected}")
    print(f"Hesap   : {actual}")
    if ok:
        print("SONUÇ   : VALID (Bütünlük doğrulandı — elle değiştirilmemiş)")
        return 0
    print("SONUÇ   : TAMPERED (UYARI — Rapor sonradan değiştirilmiş!)")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
