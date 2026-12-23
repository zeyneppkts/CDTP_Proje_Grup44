import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { TelemetrySnapshot } from '../services/telemetryClient';
import { VisualTrackingState } from '../vision/motionTracker';

interface Props {
  snapshot: TelemetrySnapshot;
  visual?: VisualTrackingState;
}

export const TelemetryBar: React.FC<Props> = ({ snapshot, visual }) => {
  const { status, latest, hz, maxGapMs, errorMessage } = snapshot;

  const pitchDeg = latest ? latest.pitch_deg : null;
  const pitchText =
    pitchDeg !== null ? `${pitchDeg >= 0 ? '+' : ''}${pitchDeg.toFixed(1)}°` : '--';
  const pitchSub =
    pitchDeg === null
      ? 'Veri bekleniyor'
      : Math.abs(pitchDeg) < 10
      ? 'Aktif Dengede'
      : Math.abs(pitchDeg) < 28
      ? 'Toparlanma'
      : 'Devrilme Riski!';

  const batteryText = latest ? `%${Math.round(latest.battery_pct)}` : '--';
  const chargingText = latest ? (latest.charging ? '⚡ Şarj Oluyor' : 'Pilde Çalışıyor') : 'Bağlantı yok';
  const distanceText = visual ? `${visual.distanceMeters.toFixed(2)} m` : '0.00 m';
  const dirText = visual ? `Yön: ${visual.direction}` : 'Yön: SABIT';

  const boxLabel = !visual
    ? 'HAZIR'
    : visual.boxVisible
    ? 'GÜVENLİ'
    : visual.medicineBoxIntact
    ? 'BEKLENİYOR'
    : 'DÜŞTÜ!';
  const boxColor = !visual
    ? '#475569'
    : !visual.medicineBoxIntact
    ? '#DC2626'
    : visual.boxVisible
    ? '#059669'
    : '#0D9488';

  return (
    <View style={styles.wrapper}>
      {status === 'TIMEOUT' || errorMessage ? (
        <View style={styles.alertBox}>
          <Text style={styles.alertText}>
            ⚠ {errorMessage ?? '2 sn bağlantı sınırı aşıldı!'} (Maks: {(maxGapMs / 1000).toFixed(2)} sn)
          </Text>
        </View>
      ) : null}

      <View style={styles.grid}>
        <View style={styles.card}>
          <Text style={styles.label}>Eğim Açısı</Text>
          <Text style={styles.value}>{pitchText}</Text>
          <Text
            style={[
              styles.sub,
              { color: pitchDeg !== null && Math.abs(pitchDeg) >= 28 ? '#DC2626' : '#059669' },
            ]}
          >
            {pitchSub}
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>Batarya & Şarj</Text>
          <Text style={[styles.value, { color: '#0D9488' }]}>{batteryText}</Text>
          <Text
            style={[
              styles.sub,
              { color: latest?.charging ? '#059669' : '#64748B' },
            ]}
          >
            {chargingText} · {hz.toFixed(1)} Hz
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>Kat Edilen Mesafe</Text>
          <Text style={styles.value}>{distanceText}</Text>
          <Text style={styles.sub}>
            {dirText} · {latest?.last_cmd ?? '--'}
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.label}>İlaç Kutusu (ID 2)</Text>
          <Text style={[styles.value, { fontSize: 16, color: boxColor }]}>{boxLabel}</Text>
          <Text style={styles.sub}>
            Kesinti: {(maxGapMs / 1000).toFixed(2)} sn
          </Text>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    gap: 8,
  },
  alertBox: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  alertText: {
    color: '#B91C1C',
    fontSize: 12,
    fontWeight: '700',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  card: {
    width: '48.6%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  label: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '600',
  },
  value: {
    color: '#0F172A',
    fontSize: 20,
    fontWeight: '800',
    marginTop: 2,
  },
  sub: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
});
