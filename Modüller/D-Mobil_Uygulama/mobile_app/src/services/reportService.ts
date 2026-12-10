import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { SealedTestReport, TestReportPayload } from '../types/telemetry';

const REPORT_PREFIX = 'cdtp_rapor_';

/**
 * Rapor içeriğini deterministik JSON dizesine dönüştürüp SHA-256 özetini hesaplar.
 * Ö4.4: Sonucun sonradan elle "Geçti" olarak değiştirilmesini kriptografik olarak engeller.
 */
export async function computePayloadHash(payload: TestReportPayload): Promise<string> {
  const canonical = JSON.stringify(payload);
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, canonical);
}

export async function sealAndSaveReport(
  payload: TestReportPayload
): Promise<SealedTestReport> {
  const sha256 = await computePayloadHash(payload);
  const sealedAtIso = new Date().toISOString();

  let fileUri: string | null = null;
  try {
    const fileName = `${REPORT_PREFIX}${payload.reportId}.json`;
    const file = new File(Paths.document, fileName);
    const content = JSON.stringify(
      {
        payload,
        sha256,
        sealedAtIso,
      },
      null,
      2
    );
    file.write(content);
    fileUri = file.uri;
  } catch {
    fileUri = null;
  }

  return {
    payload,
    sha256,
    sealedAtIso,
    fileUri,
  };
}

/**
 * Cihaz belleğinde saklanan tüm mühürlü raporları uygulama açılışında yükler.
 */
export async function loadSavedReports(): Promise<SealedTestReport[]> {
  try {
    const dir = new Directory(Paths.document);
    if (!dir.exists) return [];
    const entries = dir.list();
    const reports: SealedTestReport[] = [];

    for (const entry of entries) {
      if (entry instanceof File && entry.name.startsWith(REPORT_PREFIX) && entry.name.endsWith('.json')) {
        try {
          const text = await entry.text();
          const parsed = JSON.parse(text);
          if (parsed?.payload?.reportId && typeof parsed?.sha256 === 'string') {
            reports.push({
              payload: parsed.payload as TestReportPayload,
              sha256: parsed.sha256,
              sealedAtIso: parsed.sealedAtIso ?? '',
              fileUri: entry.uri,
            });
          }
        } catch {
          // Bozuk/okunamayan dosya atlanır
        }
      }
    }

    return reports.sort((a, b) => b.sealedAtIso.localeCompare(a.sealedAtIso));
  } catch {
    return [];
  }
}

export async function verifySealedReport(report: SealedTestReport): Promise<boolean> {
  const recalculated = await computePayloadHash(report.payload);
  return recalculated === report.sha256;
}

export async function shareSealedReport(report: SealedTestReport): Promise<boolean> {
  if (!report.fileUri) return false;
  const available = await Sharing.isAvailableAsync();
  if (!available) return false;
  await Sharing.shareAsync(report.fileUri, {
    mimeType: 'application/json',
    dialogTitle: 'CDTP Grup 44 Test Raporunu Paylaş',
  });
  return true;
}
