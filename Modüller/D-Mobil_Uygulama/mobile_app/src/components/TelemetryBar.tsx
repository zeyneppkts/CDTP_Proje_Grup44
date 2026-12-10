import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { TelemetrySnapshot } from '../services/telemetryClient';

interface Props {
  snapshot: TelemetrySnapshot;
}

export const TelemetryBar: React.FC<Props> = ({ snapshot }) => {
  const { status, latest, hz, maxGapMs, errorMessage } = snapshot;

  const statusColor =
    status === 'CONNECTED'
      ? '#22C55E'
      : status === 'CONNECTING'
      ? '#F59E0B'
      : status === 'TIMEOUT'
      ? '#EF4444'
      : '#64748B';

  const statusLabel =
    status === 'CONNECTED'
      ? `${snapshot.demoMode ? 'DEMO ' : ''}BAĞLI (${hz.toFixed(1)} Hz)`
      : status === 'CONNECTING'
      ? 'BAĞLANIYOR...'
      : status === 'TIMEOUT'
      ? 'KOPMA > 2 sn!'
      : 'BAĞLI DEĞİL';

  const pitchText = latest ? `${latest.pitch_deg >= 0 ? '+' : ''}${latest.pitch_deg.toFixed(1)}°` : '--';
  const batteryText = latest ? `%${Math.round(latest.battery_pct)}` : '--';
  const chargingText = latest ? (latest.charging ? 'ŞARJ OLUYOR' : 'PİLDE') : '--';

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <View style={[styles.badge, { backgroundColor: statusColor }]}>
          <Text style={styles.badgeText}>{statusLabel}</Text>
        </View>
        <Text style={styles.gapText}>
          Maks. kesinti: {(maxGapMs / 1000).toFixed(2)} sn
        </Text>
      </View>

      {errorMessage ? (
        <Text style={styles.errorText}>⚠ {errorMessage}</Text>
      ) : null}

      <View style={styles.metricsRow}>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Eğim Açısı</Text>
          <Text style={styles.metricValue}>{pitchText}</Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Batarya</Text>
          <Text style={styles.metricValue}>{batteryText}</Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Şarj Durumu</Text>
          <Text
            style={[
              styles.metricValue,
              { fontSize: 13, color: latest?.charging ? '#4ADE80' : '#E2E8F0' },
            ]}
          >
            {chargingText}
          </Text>
        </View>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>Son Komut</Text>
          <Text style={[styles.metricValue, { fontSize: 13 }]}>
            {latest?.last_cmd ?? '--'}
          </Text>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 10,
    gap: 8,
    borderWidth: 1,
    borderColor: '#334155',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeText: {
    color: '#0F172A',
    fontWeight: '800',
    fontSize: 11,
  },
  gapText: {
    color: '#94A3B8',
    fontSize: 11,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '600',
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  metricCard: {
    flex: 1,
    backgroundColor: '#0F172A',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  metricLabel: {
    color: '#94A3B8',
    fontSize: 10,
    marginBottom: 2,
  },
  metricValue: {
    color: '#F8FAFC',
    fontSize: 16,
    fontWeight: '700',
  },
});
