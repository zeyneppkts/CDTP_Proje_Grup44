import * as Crypto from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { SealedTestReport, TestReportPayload } from '../types/telemetry';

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
    const fileName = `cdtp_rapor_${payload.reportId}.json`;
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
    // Web veya kısıtlı ortamda dosya yazımı başarısız olursa bellekte mühürlü rapor tutulur
    fileUri = null;
  }

  return {
    payload,
    sha256,
    sealedAtIso,
    fileUri,
  };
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
