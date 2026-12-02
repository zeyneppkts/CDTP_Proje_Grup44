import React, { useEffect, useRef, useState } from 'react';
import {
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import {
  MotionDirection,
  MotionState,
  OFFICIAL_TASKS,
  RobotCommand,
  SealedTestReport,
  TaskId,
  TestReportPayload,
  TestSessionStats,
} from './src/types/telemetry';
import { TelemetryClient, TelemetrySnapshot } from './src/services/telemetryClient';
import {
  evaluateTestSession,
  FALL_PITCH_THRESHOLD_DEG,
  inferMotionFromTelemetry,
  MAX_CONNECTION_GAP_MS,
} from './src/services/taskEvaluator';
import { sealAndSaveReport } from './src/services/reportService';
import { TelemetryBar } from './src/components/TelemetryBar';
import { TaskSelector } from './src/components/TaskSelector';
import { ReportModal } from './src/components/ReportModal';

interface ActiveSessionAcc {
  startedAtMs: number;
  startedAtIso: string;
  maxAbsPitchDeg: number;
  fallDetected: boolean;
  chargingDetectedAtSec: number | null;
  sampleCount: number;
  dominantDirection: MotionDirection;
  lastCommand: RobotCommand;
  distanceMeters: number;
  medicineBoxIntact: boolean;
}

export default function App() {
  const clientRef = useRef<TelemetryClient>(new TelemetryClient());
  const cameraRef = useRef<CameraView | null>(null);
  const sessionAccRef = useRef<ActiveSessionAcc | null>(null);
  const recordingPromiseRef = useRef<Promise<{ uri: string } | undefined> | null>(null);

  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();

  const [wsUrl, setWsUrl] = useState('ws://192.168.1.100:8765');
  const [snapshot, setSnapshot] = useState<TelemetrySnapshot>(() =>
    clientRef.current.getSnapshot()
  );
  const [selectedTask, setSelectedTask] = useState<TaskId>('STATIC_BALANCE');
  const [isTesting, setIsTesting] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  // Görsel takip HUD durumu (Faz 3'te ArUco frame processor doğrudan besleyecek)
  const [motionState, setMotionState] = useState<MotionState>('STATIK_DENGE');
  const [direction, setDirection] = useState<MotionDirection>('SABIT');
  const [distanceMeters, setDistanceMeters] = useState(0);
  const [medicineBoxIntact, setMedicineBoxIntact] = useState(true);

  const [latestReport, setLatestReport] = useState<SealedTestReport | null>(null);
  const [history, setHistory] = useState<SealedTestReport[]>([]);

  // Telemetri istemcisine abone ol
  useEffect(() => {
    const client = clientRef.current;
    const unsub = client.subscribe((snap) => {
      setSnapshot(snap);

      const inferred = inferMotionFromTelemetry(snap.latest);
      setMotionState(inferred.state);
      setDirection(inferred.direction);

      // Aktif test oturumu varsa metrikleri biriktir
      const acc = sessionAccRef.current;
      if (acc && snap.latest) {
        const elapsed = (Date.now() - acc.startedAtMs) / 1000;
        const absPitch = Math.abs(snap.latest.pitch_deg);
        acc.sampleCount += 1;
        acc.lastCommand = snap.latest.last_cmd;
        if (absPitch > acc.maxAbsPitchDeg) {
          acc.maxAbsPitchDeg = absPitch;
        }
        if (absPitch >= FALL_PITCH_THRESHOLD_DEG) {
          acc.fallDetected = true;
        }
        if (inferred.direction !== 'SABIT') {
          acc.dominantDirection = inferred.direction;
        }
        if (snap.latest.charging && acc.chargingDetectedAtSec === null) {
          acc.chargingDetectedAtSec = elapsed;
        }
        // Faz 3 kamera ArUco ölçümü bağlanana kadar ileri/geri simülasyon mesafe kestirimi
        if (snap.latest.last_cmd === 'FORWARD' || snap.latest.last_cmd === 'BACKWARD') {
          acc.distanceMeters = Number((acc.distanceMeters + 0.12).toFixed(2));
          setDistanceMeters(acc.distanceMeters);
        }
      }
    });
    return () => {
      unsub();
      client.disconnect();
    };
  }, []);

  // Test kronometresi + otomatik bitiş koşulu
  useEffect(() => {
    if (!isTesting) return;
    const timer = setInterval(() => {
      const acc = sessionAccRef.current;
      if (!acc) return;
      const secs = (Date.now() - acc.startedAtMs) / 1000;
      setElapsedSec(secs);

      // Statik Denge için 30 sn otomatik bitiş
      if (selectedTask === 'STATIC_BALANCE' && secs >= 30.0) {
        stopTest();
      }
    }, 100);
    return () => clearInterval(timer);
  }, [isTesting, selectedTask]);

  const handleToggleConnection = () => {
    if (snapshot.status === 'CONNECTED' || snapshot.status === 'CONNECTING' || snapshot.status === 'TIMEOUT') {
      clientRef.current.disconnect();
    } else {
      clientRef.current.connect(wsUrl);
    }
  };

  const startTest = async () => {
    if (!cameraPermission?.granted) {
      await requestCameraPermission();
    }
    if (Platform.OS !== 'web' && !micPermission?.granted) {
      await requestMicPermission();
    }

    clientRef.current.resetSessionMetrics();
    const now = Date.now();
    setElapsedSec(0);
    setDistanceMeters(0);
    setMedicineBoxIntact(true);

    sessionAccRef.current = {
      startedAtMs: now,
      startedAtIso: new Date(now).toISOString(),
      maxAbsPitchDeg: 0,
      fallDetected: false,
      chargingDetectedAtSec: null,
      sampleCount: 0,
      dominantDirection: 'SABIT',
      lastCommand: snapshot.latest?.last_cmd ?? 'NONE',
      distanceMeters: 0,
      medicineBoxIntact: true,
    };

    setIsTesting(true);

    // Eşzamanlı MP4 video kaydını başlat (Web hariç)
    if (Platform.OS !== 'web' && cameraRef.current) {
      try {
        recordingPromiseRef.current = cameraRef.current.recordAsync({
          maxDuration: 120,
        });
      } catch {
        recordingPromiseRef.current = null;
      }
    }
  };

  const stopTest = async () => {
    const acc = sessionAccRef.current;
    if (!acc) return;
    sessionAccRef.current = null;
    setIsTesting(false);

    let videoUri: string | null = null;
    if (Platform.OS !== 'web' && cameraRef.current && recordingPromiseRef.current) {
      try {
        cameraRef.current.stopRecording();
        const result = await recordingPromiseRef.current;
        videoUri = result?.uri ?? null;
      } catch {
        videoUri = null;
      } finally {
        recordingPromiseRef.current = null;
      }
    }

    const endMs = Date.now();
    const currentSnap = clientRef.current.getSnapshot();
    const taskDef = OFFICIAL_TASKS.find((t) => t.id === selectedTask)!;

    const stats: TestSessionStats = {
      taskId: selectedTask,
      startedAtIso: acc.startedAtIso,
      endedAtIso: new Date(endMs).toISOString(),
      durationSec: Number(((endMs - acc.startedAtMs) / 1000).toFixed(2)),
      maxAbsPitchDeg: Number(acc.maxAbsPitchDeg.toFixed(2)),
      fallDetected: acc.fallDetected,
      maxConnectionGapMs: currentSnap.maxGapMs,
      connectionViolated: currentSnap.maxGapMs > MAX_CONNECTION_GAP_MS,
      chargingDetectedAtSec: acc.chargingDetectedAtSec,
      distanceMeters: acc.distanceMeters,
      dominantDirection: acc.dominantDirection,
      lastCommand: acc.lastCommand,
      medicineBoxIntact,
      finalBatteryPct: currentSnap.latest?.battery_pct ?? null,
      sampleCount: acc.sampleCount,
      videoUri,
    };

    const evaluation = evaluateTestSession(stats);
    const payload: TestReportPayload = {
      schemaVersion: '1.0',
      project: 'YTU-EEF-CDTP-Grup44',
      reportId: `${selectedTask}_${endMs}`,
      taskTitle: taskDef.title,
      moduleCode: taskDef.moduleCode,
      stats,
      passed: evaluation.passed,
      reasons: evaluation.reasons,
    };

    const sealed = await sealAndSaveReport(payload);
    setLatestReport(sealed);
    setHistory((prev) => [sealed, ...prev]);
  };

  const isConnectedOrActive =
    snapshot.status === 'CONNECTED' ||
    snapshot.status === 'CONNECTING' ||
    snapshot.status === 'TIMEOUT';

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.header}>
          <Text style={styles.appTitle}>CDTP Grup 44 — Modül D</Text>
          <Text style={styles.appSub}>
            Görsel İzleme & Otomatik Değerlendirme (Salt Okunur)
          </Text>
        </View>

        {/* WebSocket Bağlantı Çubuğu */}
        <View style={styles.connectRow}>
          <TextInput
            style={styles.input}
            value={wsUrl}
            onChangeText={setWsUrl}
            placeholder="ws://192.168.4.1:8765"
            placeholderTextColor="#64748B"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!isConnectedOrActive}
          />
          <TouchableOpacity
            style={[
              styles.connectBtn,
              { backgroundColor: isConnectedOrActive ? '#DC2626' : '#0284C7' },
            ]}
            onPress={handleToggleConnection}
          >
            <Text style={styles.connectBtnText}>
              {isConnectedOrActive ? 'Kes' : 'Bağlan'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Canlı Telemetri Paneli (Ö4.1) */}
        <TelemetryBar snapshot={snapshot} />

        {/* Kamera İzleme ve HUD Paneli (Ö4.2) */}
        <View style={styles.cameraContainer}>
          {cameraPermission?.granted ? (
            <CameraView
              ref={cameraRef}
              style={styles.camera}
              facing="back"
              mode="video"
            />
          ) : (
            <View style={styles.cameraPlaceholder}>
              <Text style={styles.placeholderText}>
                Sabit kamera takibi için kamera izni gereklidir.
              </Text>
              <TouchableOpacity
                style={styles.permBtn}
                onPress={requestCameraPermission}
              >
                <Text style={styles.connectBtnText}>Kamera İznini Ver</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Canlı HUD Katmanı */}
          <View style={styles.hudOverlay}>
            <View style={styles.hudTop}>
              <Text style={styles.hudChip}>
                {isTesting ? `● KAYIT ${elapsedSec.toFixed(1)} sn` : 'HAZIR'}
              </Text>
              <Text style={styles.hudChip}>Mesafe: {distanceMeters.toFixed(2)} m</Text>
            </View>
            <View style={styles.hudBottom}>
              <Text style={styles.hudChip}>Durum: {motionState}</Text>
              <Text style={styles.hudChip}>Yön: {direction}</Text>
            </View>
          </View>
        </View>

        {/* Görev Seçimi (Ö4.3) */}
        <Text style={styles.sectionHeader}>Test Görevi Seçimi</Text>
        <TaskSelector
          selectedTask={selectedTask}
          disabled={isTesting}
          onSelect={setSelectedTask}
        />

        {/* Test Başlat / Bitir Kontrolü */}
        <TouchableOpacity
          style={[
            styles.primaryBtn,
            { backgroundColor: isTesting ? '#EF4444' : '#22C55E' },
          ]}
          onPress={isTesting ? stopTest : startTest}
        >
          <Text style={styles.primaryBtnText}>
            {isTesting ? 'TESTİ BİTİR VE RAPORLA' : 'TESTİ BAŞLAT (KAYIT + ÖLÇÜM)'}
          </Text>
        </TouchableOpacity>

        {/* Önceki Mühürlü Raporlar (Ö4.4) */}
        {history.length > 0 ? (
          <View style={styles.historyBox}>
            <Text style={styles.sectionHeader}>
              Kaydedilen Değiştirilemez Raporlar ({history.length})
            </Text>
            {history.map((item) => (
              <TouchableOpacity
                key={item.payload.reportId}
                style={styles.historyRow}
                onPress={() => setLatestReport(item)}
              >
                <Text style={styles.historyTitle}>
                  {item.payload.taskTitle} ({item.payload.stats.durationSec.toFixed(1)} sn)
                </Text>
                <Text
                  style={[
                    styles.historyStatus,
                    { color: item.payload.passed ? '#4ADE80' : '#F87171' },
                  ]}
                >
                  {item.payload.passed ? 'GEÇTİ' : 'KALDI'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
      </ScrollView>

      <ReportModal report={latestReport} onClose={() => setLatestReport(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: '#020617',
  },
  scroll: {
    padding: 14,
    gap: 12,
  },
  header: {
    marginTop: 4,
  },
  appTitle: {
    color: '#F8FAFC',
    fontSize: 19,
    fontWeight: '900',
  },
  appSub: {
    color: '#94A3B8',
    fontSize: 12,
  },
  connectRow: {
    flexDirection: 'row',
    gap: 8,
  },
  input: {
    flex: 1,
    backgroundColor: '#1E293B',
    color: '#F8FAFC',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    borderWidth: 1,
    borderColor: '#334155',
  },
  connectBtn: {
    paddingHorizontal: 18,
    borderRadius: 10,
    justifyContent: 'center',
  },
  connectBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  cameraContainer: {
    height: 230,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
  },
  camera: {
    flex: 1,
  },
  cameraPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    gap: 10,
  },
  placeholderText: {
    color: '#94A3B8',
    textAlign: 'center',
    fontSize: 13,
  },
  permBtn: {
    backgroundColor: '#0284C7',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
  },
  hudOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: 'space-between',
    padding: 10,
    pointerEvents: 'none',
  },
  hudTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  hudBottom: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  hudChip: {
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    color: '#F8FAFC',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    fontSize: 11,
    fontWeight: '700',
    overflow: 'hidden',
  },
  sectionHeader: {
    color: '#CBD5E1',
    fontSize: 13,
    fontWeight: '800',
  },
  primaryBtn: {
    paddingVertical: 15,
    borderRadius: 12,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#020617',
    fontWeight: '900',
    fontSize: 14,
  },
  historyBox: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  historyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#0F172A',
    padding: 10,
    borderRadius: 8,
  },
  historyTitle: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '600',
  },
  historyStatus: {
    fontSize: 12,
    fontWeight: '800',
  },
});
