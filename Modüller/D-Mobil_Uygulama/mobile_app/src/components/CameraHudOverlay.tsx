import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  BOX_MARKER_ID,
  DOCK_MARKER_ID,
  ROBOT_MARKER_ID,
  VisualTrackingState,
} from '../vision/motionTracker';

interface Props {
  visual: VisualTrackingState;
  isTesting: boolean;
  elapsedSec: number;
  visionActive: boolean;
  visionDebug?: string | null;
}

const MARKER_COLORS: Record<number, { border: string; label: string }> = {
  [ROBOT_MARKER_ID]: { border: '#22C55E', label: 'ROBOT (ID 0)' },
  [DOCK_MARKER_ID]: { border: '#38BDF8', label: 'ŞARJ (ID 1)' },
  [BOX_MARKER_ID]: { border: '#F59E0B', label: 'KUTU (ID 2)' },
};

export const CameraHudOverlay: React.FC<Props> = ({
  visual,
  isTesting,
  elapsedSec,
  visionActive,
  visionDebug,
}) => {
  return (
    <View style={styles.overlay} pointerEvents="none">
      {/* Tespit edilen ArUco işaretçi kutuları */}
      {visual.markers.map((marker) => {
        const xs = marker.normalizedCorners.map((p) => p.x);
        const ys = marker.normalizedCorners.map((p) => p.y);
        const minX = Math.max(0, Math.min(...xs));
        const maxX = Math.min(1, Math.max(...xs));
        const minY = Math.max(0, Math.min(...ys));
        const maxY = Math.min(1, Math.max(...ys));
        const meta = MARKER_COLORS[marker.id] ?? {
          border: '#A855F7',
          label: `ID ${marker.id}`,
        };

        return (
          <View
            key={marker.id}
            style={[
              styles.markerBox,
              {
                left: `${minX * 100}%`,
                top: `${minY * 100}%`,
                width: `${Math.max((maxX - minX) * 100, 6)}%`,
                height: `${Math.max((maxY - minY) * 100, 6)}%`,
                borderColor: meta.border,
              },
            ]}
          >
            <Text style={[styles.markerTag, { backgroundColor: meta.border }]}>
              {meta.label}
            </Text>
          </View>
        );
      })}

      {/* Başlangıç referans noktası işareti */}
      {visual.originNormalized ? (
        <View
          style={[
            styles.originDot,
            {
              left: `${visual.originNormalized.x * 100}%`,
              top: `${visual.originNormalized.y * 100}%`,
            },
          ]}
        />
      ) : null}

      {/* Üst HUD satırı */}
      <View style={styles.hudRow}>
        <Text style={[styles.hudChip, isTesting && styles.hudChipRec]}>
          {isTesting ? `● KAYIT ${elapsedSec.toFixed(1)} sn` : visionActive ? '● ARUCO AKTİF' : 'HAZIR'}
        </Text>
        <Text style={styles.hudChip}>
          Mesafe: {visual.distanceMeters.toFixed(2)} m
        </Text>
      </View>

      {/* Orta bilgi şeridi: Kalibrasyon + Kutu + Şarj mesafesi */}
      <View style={styles.hudMidRow}>
        <Text style={styles.hudSmall}>
          {visual.calibrated
            ? `Kalibre: ${visual.pxPerCm} px/cm (${visual.processingMs} ms)`
            : 'Kalibrasyon için ID 0 gösterin'}
        </Text>
        {visionDebug ? (
          <Text style={[styles.hudSmall, { color: '#BAE6FD' }]}>{visionDebug}</Text>
        ) : null}
        <Text
          style={[
            styles.hudSmall,
            { color: visual.medicineBoxIntact ? '#86EFAC' : '#FCA5A5' },
          ]}
        >
          Kutu (ID 2): {visual.boxVisible ? 'GÖRÜNÜYOR' : visual.medicineBoxIntact ? 'BEKLENİYOR' : 'DÜŞTÜ!'}
        </Text>
        {visual.dockDistanceCm !== null ? (
          <Text
            style={[
              styles.hudSmall,
              { color: visual.dockAligned ? '#38BDF8' : '#CBD5E1' },
            ]}
          >
            İstasyon: {visual.dockDistanceCm} cm {visual.dockAligned ? '(BÖLGEDE)' : ''}
          </Text>
        ) : null}
      </View>

      {/* Alt HUD satırı: Hareket Durumu + Yön */}
      <View style={styles.hudRow}>
        <Text style={styles.hudChip}>Durum: {visual.motionState}</Text>
        <Text style={styles.hudChip}>Yön: {visual.direction}</Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: 'space-between',
    padding: 8,
  },
  markerBox: {
    position: 'absolute',
    borderWidth: 2,
    borderRadius: 4,
  },
  markerTag: {
    position: 'absolute',
    top: -16,
    left: -2,
    color: '#020617',
    fontSize: 9,
    fontWeight: '900',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 3,
    overflow: 'hidden',
  },
  originDot: {
    position: 'absolute',
    width: 10,
    height: 10,
    borderRadius: 5,
    marginLeft: -5,
    marginTop: -5,
    backgroundColor: '#FACC15',
    borderWidth: 1.5,
    borderColor: '#020617',
  },
  hudRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  hudMidRow: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(2, 6, 23, 0.65)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    gap: 2,
  },
  hudChip: {
    backgroundColor: 'rgba(2, 6, 23, 0.78)',
    color: '#F8FAFC',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    fontSize: 11,
    fontWeight: '700',
    overflow: 'hidden',
  },
  hudChipRec: {
    backgroundColor: 'rgba(220, 38, 38, 0.88)',
  },
  hudSmall: {
    color: '#E2E8F0',
    fontSize: 10,
    fontWeight: '600',
  },
});
