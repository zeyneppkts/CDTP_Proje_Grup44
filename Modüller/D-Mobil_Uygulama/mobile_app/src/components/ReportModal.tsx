import React, { useEffect, useState } from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SealedTestReport } from '../types/telemetry';
import { shareSealedReport, verifySealedReport } from '../services/reportService';

interface Props {
  report: SealedTestReport | null;
  onClose: () => void;
}

export const ReportModal: React.FC<Props> = ({ report, onClose }) => {
  const [verified, setVerified] = useState<boolean | null>(null);

  useEffect(() => {
    if (!report) {
      setVerified(null);
      return;
    }
    verifySealedReport(report).then(setVerified);
  }, [report]);

  if (!report) return null;

  const { payload, sha256, sealedAtIso } = report;
  const { stats } = payload;
  const timeline = stats.timeline ?? [];

  return (
    <Modal visible animationType="slide" transparent>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View
            style={[
              styles.resultBanner,
              { backgroundColor: payload.passed ? '#0D9488' : '#DC2626' },
            ]}
          >
            <Text style={styles.resultTitle}>
              {payload.passed ? 'GEÇTİ · 5 / 5 PUAN' : 'KALDI · 0 / 5 PUAN'}
            </Text>
            <Text style={styles.resultSub}>
              {payload.taskTitle} ({payload.moduleCode}) — Salt Okunur Klinik Rapor
            </Text>
          </View>

          <ScrollView style={styles.body} contentContainerStyle={{ gap: 10 }}>
            <View style={styles.box}>
              <Text style={styles.sectionTitle}>Ölçülen Metrikler</Text>
              <Text style={styles.rowText}>Rapor No: {payload.reportId}</Text>
              <Text style={styles.rowText}>Başlangıç: {stats.startedAtIso}</Text>
              <Text style={styles.rowText}>Toplam Süre: {stats.durationSec.toFixed(1)} sn</Text>
              <Text style={styles.rowText}>
                Dengede Bekleme: {(stats.holdSteadySec ?? 0).toFixed(1)} sn
              </Text>
              <Text style={styles.rowText}>
                Kat Edilen Mesafe: {stats.distanceMeters.toFixed(2)} m
              </Text>
              <Text style={styles.rowText}>
                Baskın Yön: {stats.dominantDirection} (Son komut: {stats.lastCommand})
              </Text>
              <Text style={styles.rowText}>
                Maks. Eğim Açısı: {stats.maxAbsPitchDeg.toFixed(1)}°
              </Text>
              <Text style={styles.rowText}>
                Maks. Bağlantı Kesintisi: {(stats.maxConnectionGapMs / 1000).toFixed(2)} sn
              </Text>
              <Text style={styles.rowText}>
                Şarj Tespiti:{' '}
                {stats.chargingDetectedAtSec !== null
                  ? `${stats.chargingDetectedAtSec.toFixed(1)} sn`
                  : 'Tespit edilmedi'}
              </Text>
              <Text style={styles.rowText}>
                Kayıt Kanıtı: {timeline.length} zaman damgalı örnek
                {stats.videoUri ? ' + MP4 Video' : ''}
              </Text>
            </View>

            <View style={styles.box}>
              <Text style={styles.sectionTitle}>Otomatik Değerlendirme Gerekçeleri</Text>
              {payload.reasons.map((r, idx) => (
                <Text key={idx} style={styles.reasonText}>
                  • {r}
                </Text>
              ))}
            </View>

            {timeline.length > 0 ? (
              <View style={styles.box}>
                <Text style={styles.sectionTitle}>
                  Zaman Damgalı Kayıt Özeti (Son {Math.min(timeline.length, 6)} Örnek)
                </Text>
                {timeline.slice(-6).map((sample, idx) => (
                  <Text key={idx} style={styles.timelineText}>
                    t={sample.tSec.toFixed(1)}s | eğim:
                    {sample.pitchDeg !== null ? `${sample.pitchDeg.toFixed(1)}°` : '--'} |{' '}
                    {sample.distanceMeters.toFixed(2)}m | {sample.motionState} ({sample.direction})
                    {sample.charging ? ' ⚡' : ''}
                  </Text>
                ))}
              </View>
            ) : null}

            <View style={styles.box}>
              <Text style={styles.sectionTitle}>Bütünlük Mührü (SHA-256)</Text>
              <Text
                style={[
                  styles.verifyText,
                  { color: verified === false ? '#DC2626' : '#059669' },
                ]}
              >
                Durum:{' '}
                {verified === true
                  ? '✓ DOĞRULANDI (Değiştirilmemiş)'
                  : verified === false
                  ? '⚠ UYARI: BÜTÜNLÜK BOZULMUŞ!'
                  : 'Kontrol ediliyor...'}
              </Text>
              <Text style={styles.hashText} selectable>
                {sha256}
              </Text>
              <Text style={styles.metaText}>Mühür Zamanı: {sealedAtIso}</Text>
            </View>
          </ScrollView>

          <View style={styles.footer}>
            {report.fileUri ? (
              <TouchableOpacity
                style={styles.shareBtn}
                onPress={() => shareSealedReport(report)}
              >
                <Text style={styles.btnText}>JSON Raporu Paylaş</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
              <Text style={styles.closeBtnText}>Kapat</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    padding: 16,
  },
  sheet: {
    backgroundColor: '#F8FAFC',
    borderRadius: 22,
    overflow: 'hidden',
    maxHeight: '88%',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  resultBanner: {
    padding: 18,
    alignItems: 'center',
  },
  resultTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '900',
  },
  resultSub: {
    color: '#F0FDFA',
    fontSize: 12,
    marginTop: 2,
  },
  body: {
    padding: 14,
  },
  box: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    gap: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sectionTitle: {
    color: '#0D9488',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 4,
  },
  rowText: {
    color: '#1E293B',
    fontSize: 12,
  },
  reasonText: {
    color: '#334155',
    fontSize: 12,
    lineHeight: 18,
  },
  timelineText: {
    color: '#475569',
    fontSize: 10,
    fontFamily: 'monospace',
  },
  verifyText: {
    fontWeight: '800',
    fontSize: 12,
  },
  hashText: {
    color: '#475569',
    fontSize: 10,
    fontFamily: 'monospace',
    marginTop: 4,
  },
  metaText: {
    color: '#94A3B8',
    fontSize: 10,
    marginTop: 2,
  },
  footer: {
    flexDirection: 'row',
    padding: 12,
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  shareBtn: {
    flex: 1,
    backgroundColor: '#0D9488',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  closeBtn: {
    flex: 1,
    backgroundColor: '#E2E8F0',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  btnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  closeBtnText: {
    color: '#0F172A',
    fontWeight: '700',
    fontSize: 13,
  },
});
