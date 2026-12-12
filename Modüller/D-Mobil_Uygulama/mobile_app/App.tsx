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
  OFFICIAL_TASKS,
  RobotCommand,
  SealedTestReport,
  TaskId,
  TestReportPayload,
  TestSessionStats,
  TimelineSample,
} from './src/types/telemetry';
import {
  DemoScenario,
  TelemetryClient,
  TelemetrySnapshot,
} from './src/services/telemetryClient';
import {
  evaluateTestSession,
  FALL_PITCH_THRESHOLD_DEG,
  inferMotionFromTelemetry,
  MAX_CONNECTION_GAP_MS,
} from './src/services/taskEvaluator';
import { loadSavedReports, sealAndSaveReport } from './src/services/reportService';
import { TelemetryBar } from './src/components/TelemetryBar';
import { TaskSelector } from './src/components/TaskSelector';
import { ReportModal } from './src/components/ReportModal';
import { CameraHudOverlay } from './src/components/CameraHudOverlay';
import { analyzeBase64JpegFrame } from './src/vision/frameDecoder';
import {
  VisualMotionTracker,
  VisualTrackingState,
} from './src/vision/motionTracker';

interface ActiveSessionAcc {
  startedAtMs: number;
  startedAtIso: string;
  maxAbsPitchDeg: number;
  fallDetected: boolean;
  chargingDetectedAtSec: number | null;
  dockEnteredAtSec: number | null;
  holdSteadySec: number;
  lastSteadyCheckMs: number;
  lastTimelineSec: number;
  sampleCount: number;
  dominantDirection: MotionDirection;
  lastCommand: RobotCommand;
  distanceMeters: number;
  medicineBoxIntact: boolean;
  timeline: TimelineSample[];
}

const INITIAL_VISUAL_STATE: VisualTrackingState = {
  robotVisible: false,
  dockVisible: false,
  boxVisible: false,
  calibrated: false,
  pxPerCm: 0,
  distanceMeters: 0,
  dockDistanceCm: null,
  dockAligned: false,
  motionState: 'STATIK_DENGE',
  direction: 'SABIT',
  medicineBoxIntact: true,
  originNormalized: null,
  markers: [],
  processingMs: 0,
};

const MARKER_SIZES_CM = [8, 10, 12];

export default function App() {
  const clientRef = useRef<TelemetryClient>(new TelemetryClient());
  const trackerRef = useRef<VisualMotionTracker>(new VisualMotionTracker(10.0));
  const cameraRef = useRef<CameraView | null>(null);
  const sessionAccRef = useRef<ActiveSessionAcc | null>(null);
  const recordingPromiseRef = useRef<Promise<{ uri: string } | undefined> | null>(null);
  const latestPitchRef = useRef<number | null>(null);
  const visualRef = useRef<VisualTrackingState>(INITIAL_VISUAL_STATE);
  const visionBusyRef = useRef<boolean>(false);

  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();

  const [wsUrl, setWsUrl] = useState('ws://192.168.4.1:8765');
  const [snapshot, setSnapshot] = useState<TelemetrySnapshot>(() =>
    clientRef.current.getSnapshot()
  );
  const [selectedTask, setSelectedTask] = useState<TaskId>('STATIC_BALANCE');
  const [isTesting, setIsTesting] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const [visionEnabled, setVisionEnabled] = useState(true);
  const [recordVideo, setRecordVideo] = useState(false);
  const [markerSizeCm, setMarkerSizeCm] = useState(10);
  const [visualState, setVisualState] = useState<VisualTrackingState>(INITIAL_VISUAL_STATE);

  const [latestReport, setLatestReport] = useState<SealedTestReport | null>(null);
  const [history, setHistory] = useState<SealedTestReport[]>([]);

  // Uygulama açılışında cihazda saklı mühürlü raporları yükle (Ö4.4 kalıcılık)
  useEffect(() => {
    loadSavedReports().then((saved) => {
      if (saved.length > 0) {
        setHistory(saved);
      }
    });
  }, []);

  // Telemetri istemcisine abone ol
  useEffect(() => {
    const client = clientRef.current;
    const unsub = client.subscribe((snap) => {
      setSnapshot(snap);
      latestPitchRef.current = snap.latest ? snap.latest.pitch_deg : null;

      const inferred = inferMotionFromTelemetry(snap.latest);
      setVisualState((prev) => {
        const next = prev.robotVisible
          ? prev
          : { ...prev, motionState: inferred.state, direction: inferred.direction };
        visualRef.current = next;
        return next;
      });

      const acc = sessionAccRef.current;
      if (acc && snap.latest) {
        const nowMs = Date.now();
        const elapsed = (nowMs - acc.startedAtMs) / 1000;
        const absPitch = Math.abs(snap.latest.pitch_deg);
        acc.sampleCount += 1;
        acc.lastCommand = snap.latest.last_cmd;
        if (absPitch > acc.maxAbsPitchDeg) {
          acc.maxAbsPitchDeg = absPitch;
        }
        if (absPitch >= FALL_PITCH_THRESHOLD_DEG) {
          acc.fallDetected = true;
        }

        // Dengede bekleme süresini biriktir (Ö5 5 sn bekleme koşulu)
        const dtSec = Math.min(1.5, Math.max(0, (nowMs - acc.lastSteadyCheckMs) / 1000));
        acc.lastSteadyCheckMs = nowMs;
        if (absPitch < 10.0 && visualRef.current.motionState === 'STATIK_DENGE') {
          acc.holdSteadySec = Number((acc.holdSteadySec + dtSec).toFixed(2));
        }

        if (snap.latest.charging && acc.chargingDetectedAtSec === null) {
          acc.chargingDetectedAtSec =
            acc.dockEnteredAtSec !== null
              ? Math.max(0, Number((elapsed - acc.dockEnteredAtSec).toFixed(2)))
              : Number(elapsed.toFixed(2));
        }

        // Demo modunda kamera önünde işaretçi yoksa mesafe/yön simülasyonu sağla
        // (Gerçek ESP32/PC kabul testinde mesafe yalnızca kameradaki ArUco takibinden gelir)
        if (snap.demoMode && !visualRef.current.robotVisible) {
          if (inferred.direction !== 'SABIT') {
            acc.dominantDirection = inferred.direction;
          }
          if (snap.latest.last_cmd === 'FORWARD' || snap.latest.last_cmd === 'BACKWARD') {
            acc.distanceMeters = Number((acc.distanceMeters + 0.15).toFixed(2));
            setVisualState((prev) => ({
              ...prev,
              distanceMeters: acc.distanceMeters,
            }));
          }
        }

        // 1 Hz zaman damgalı kayıt (timeline)
        if (elapsed - acc.lastTimelineSec >= 0.95) {
          acc.lastTimelineSec = elapsed;
          acc.timeline.push({
            tSec: Number(elapsed.toFixed(1)),
            pitchDeg: snap.latest.pitch_deg,
            charging: snap.latest.charging,
            distanceMeters: acc.distanceMeters,
            motionState: visualRef.current.motionState,
            direction: visualRef.current.direction,
            lastCommand: snap.latest.last_cmd,
          });
        }
      }
    });
    return () => {
      unsub();
      client.disconnect();
    };
  }, []);

  // Kamera karelerinden periyodik ArUco (DICT_4X4_50) analizi (~2 FPS)
  useEffect(() => {
    if (!visionEnabled || !cameraPermission?.granted || Platform.OS === 'web') return;
    const interval = setInterval(async () => {
      if (visionBusyRef.current || !cameraRef.current) return;
      if (isTesting && recordVideo) return;

      visionBusyRef.current = true;
      try {
        const photo = await cameraRef.current.takePictureAsync({
          base64: true,
          quality: 0.25,
          shutterSound: false,
          skipProcessing: true,
        });
        if (!photo?.base64) return;

        const detected = analyzeBase64JpegFrame(photo.base64);
        const nextVisual = trackerRef.current.update(
          detected.markers,
          detected.processingMs,
          latestPitchRef.current
        );
        visualRef.current = nextVisual;
        setVisualState(nextVisual);

        const acc = sessionAccRef.current;
        if (acc) {
          const elapsed = (Date.now() - acc.startedAtMs) / 1000;
          if (nextVisual.robotVisible) {
            acc.distanceMeters = nextVisual.distanceMeters;
            if (nextVisual.direction !== 'SABIT') {
              acc.dominantDirection = nextVisual.direction;
            }
          }
          if (!nextVisual.medicineBoxIntact) {
            acc.medicineBoxIntact = false;
          }
          if (nextVisual.dockAligned && acc.dockEnteredAtSec === null) {
            acc.dockEnteredAtSec = elapsed;
          }
        }
      } catch {
        // Geçici kare hatasında sonraki döngüde devam et
      } finally {
        visionBusyRef.current = false;
      }
    }, 500);

    return () => clearInterval(interval);
  }, [visionEnabled, cameraPermission?.granted, isTesting, recordVideo]);

  // Test kronometresi + otomatik bitiş koşulları (Statik Denge 30s & Şarj Etme)
  useEffect(() => {
    if (!isTesting) return;
    const timer = setInterval(() => {
      const acc = sessionAccRef.current;
      if (!acc) return;
      const secs = (Date.now() - acc.startedAtMs) / 1000;
      setElapsedSec(secs);

      // Telemetri gelmese bile kamera/kronometre tabanlı 1 Hz zaman damgalı kayıt garantisi
      if (secs - acc.lastTimelineSec >= 1.0) {
        acc.lastTimelineSec = secs;
        acc.timeline.push({
          tSec: Number(secs.toFixed(1)),
          pitchDeg: latestPitchRef.current,
          charging: false,
          distanceMeters: acc.distanceMeters,
          motionState: visualRef.current.motionState,
          direction: visualRef.current.direction,
          lastCommand: acc.lastCommand,
        });
      }

      if (selectedTask === 'STATIC_BALANCE' && secs >= 30.0) {
        stopTest();
      } else if (selectedTask === 'CHARGING' && acc.chargingDetectedAtSec !== null && secs >= 1.0) {
        stopTest();
      }
    }, 100);
    return () => clearInterval(timer);
  }, [isTesting, selectedTask]);

  const handleToggleConnection = () => {
    if (
      snapshot.status === 'CONNECTED' ||
      snapshot.status === 'CONNECTING' ||
      snapshot.status === 'TIMEOUT'
    ) {
      clientRef.current.disconnect();
    } else {
      clientRef.current.connect(wsUrl);
    }
  };

  const handleToggleDemo = () => {
    if (snapshot.demoMode) {
      clientRef.current.disconnect();
    } else {
      clientRef.current.startDemoMode('STATIC');
    }
  };

  const handleSelectMarkerSize = (cm: number) => {
    setMarkerSizeCm(cm);
    trackerRef.current.setRobotMarkerSizeCm(cm);
  };

  const handleResetCalibration = () => {
    trackerRef.current.resetSession();
    setVisualState((prev) => ({
      ...prev,
      distanceMeters: 0,
      originNormalized: null,
      medicineBoxIntact: true,
    }));
  };

  const startTest = async () => {
    if (!cameraPermission?.granted) {
      await requestCameraPermission();
    }
    if (recordVideo && Platform.OS !== 'web' && !micPermission?.granted) {
      await requestMicPermission();
    }

    clientRef.current.resetSessionMetrics();
    trackerRef.current.resetSession();
    const now = Date.now();
    setElapsedSec(0);

    sessionAccRef.current = {
      startedAtMs: now,
      startedAtIso: new Date(now).toISOString(),
      maxAbsPitchDeg: 0,
      fallDetected: false,
      chargingDetectedAtSec: null,
      dockEnteredAtSec: null,
      holdSteadySec: 0,
      lastSteadyCheckMs: now,
      lastTimelineSec: -1,
      sampleCount: 0,
      dominantDirection: 'SABIT',
      lastCommand: snapshot.latest?.last_cmd ?? 'NONE',
      distanceMeters: 0,
      medicineBoxIntact: true,
      timeline: [],
    };

    setIsTesting(true);

    if (recordVideo && Platform.OS !== 'web' && cameraRef.current) {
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
    if (recordVideo && Platform.OS !== 'web' && cameraRef.current && recordingPromiseRef.current) {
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
      holdSteadySec: acc.holdSteadySec,
      maxAbsPitchDeg: Number(acc.maxAbsPitchDeg.toFixed(2)),
      fallDetected: acc.fallDetected,
      maxConnectionGapMs: currentSnap.maxGapMs,
      connectionViolated: currentSnap.maxGapMs > MAX_CONNECTION_GAP_MS,
      chargingDetectedAtSec: acc.chargingDetectedAtSec,
      distanceMeters: acc.distanceMeters,
      dominantDirection: acc.dominantDirection,
      lastCommand: acc.lastCommand,
      medicineBoxIntact: acc.medicineBoxIntact,
      finalBatteryPct: currentSnap.latest?.battery_pct ?? null,
      sampleCount: acc.sampleCount,
      videoUri,
      timeline: acc.timeline,
    };

    const evaluation = evaluateTestSession(stats);
    const payload: TestReportPayload = {
      schemaVersion: '1.1',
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

  // Ö5: Son 4 bağımsız Bütünleşik Görev tekrarı
  const integratedRuns = history
    .filter((r) => r.payload.stats.taskId === 'INTEGRATED_MISSION')
    .slice(0, 4)
    .reverse();
  const integratedScore = integratedRuns.filter((r) => r.payload.passed).length * 5;

  const demoButtons: { label: string; scenario: DemoScenario }[] = [
    { label: 'Statik', scenario: 'STATIC' },
    { label: 'İleri', scenario: 'FORWARD' },
    { label: 'Şarj', scenario: 'CHARGING' },
    { label: 'Devrilme', scenario: 'FALL' },
    { label: 'Kopma >2s', scenario: 'DROP_LINK' },
  ];

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.header}>
          <Text style={styles.appTitle}>CDTP Grup 44 — Modül D</Text>
          <Text style={styles.appSub}>
            ArUco Görsel Takip & Otomatik Değerlendirme (Salt Okunur)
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

        {/* Hızlı Profil & Demo Seçici */}
        <View style={styles.presetRow}>
          <TouchableOpacity
            style={styles.presetChip}
            disabled={isConnectedOrActive}
            onPress={() => setWsUrl('ws://192.168.4.1:8765')}
          >
            <Text style={styles.presetText}>ESP32 SoftAP</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.presetChip}
            disabled={isConnectedOrActive}
            onPress={() => setWsUrl('ws://10.115.12.46:8765')}
          >
            <Text style={styles.presetText}>PC Simülatör</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.presetChip, snapshot.demoMode && styles.presetChipDemo]}
            onPress={handleToggleDemo}
          >
            <Text style={styles.presetText}>
              {snapshot.demoMode ? 'Demo: AÇIK' : 'Demo Modu'}
            </Text>
          </TouchableOpacity>
        </View>

        {snapshot.demoMode ? (
          <View style={styles.demoBar}>
            {demoButtons.map((btn) => (
              <TouchableOpacity
                key={btn.scenario}
                style={styles.demoBtn}
                onPress={() => clientRef.current.setDemoScenario(btn.scenario)}
              >
                <Text style={styles.demoBtnText}>{btn.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}

        {/* Canlı Telemetri Paneli (Ö4.1) */}
        <TelemetryBar snapshot={snapshot} />

        {/* Kamera İzleme ve ArUco HUD Paneli (Ö4.2) */}
        <View style={styles.cameraContainer}>
          {cameraPermission?.granted ? (
            <CameraView
              ref={cameraRef}
              style={styles.camera}
              facing="back"
              mode={recordVideo ? 'video' : 'picture'}
            />
          ) : (
            <View style={styles.cameraPlaceholder}>
              <Text style={styles.placeholderText}>
                Sabit kamera ArUco takibi için kamera izni gereklidir.
              </Text>
              <TouchableOpacity
                style={styles.permBtn}
                onPress={requestCameraPermission}
              >
                <Text style={styles.connectBtnText}>Kamera İznini Ver</Text>
              </TouchableOpacity>
            </View>
          )}

          <CameraHudOverlay
            visual={visualState}
            isTesting={isTesting}
            elapsedSec={elapsedSec}
            visionActive={visionEnabled && Boolean(cameraPermission?.granted)}
          />
        </View>

        {/* Kamera & Kalibrasyon Araç Çubuğu */}
        <View style={styles.visionToolbar}>
          <TouchableOpacity
            style={[styles.toolChip, visionEnabled && styles.toolChipActive]}
            onPress={() => setVisionEnabled((v) => !v)}
            disabled={isTesting}
          >
            <Text style={styles.toolChipText}>
              ArUco: {visionEnabled ? 'AÇIK' : 'KAPALI'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.toolChip, recordVideo && styles.toolChipActive]}
            onPress={() => setRecordVideo((r) => !r)}
            disabled={isTesting}
          >
            <Text style={styles.toolChipText}>
              MP4: {recordVideo ? 'AÇIK' : 'KAPALI'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.toolChip}
            onPress={() => {
              const idx = MARKER_SIZES_CM.indexOf(markerSizeCm);
              handleSelectMarkerSize(MARKER_SIZES_CM[(idx + 1) % MARKER_SIZES_CM.length]);
            }}
            disabled={isTesting}
          >
            <Text style={styles.toolChipText}>ID0: {markerSizeCm} cm</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.toolChip}
            onPress={handleResetCalibration}
            disabled={isTesting}
          >
            <Text style={styles.toolChipText}>Sıfırla</Text>
          </TouchableOpacity>
        </View>

        {/* Görev Seçimi (Ö4.3) */}
        <Text style={styles.sectionHeader}>Test Görevi Seçimi</Text>
        <TaskSelector
          selectedTask={selectedTask}
          disabled={isTesting}
          onSelect={setSelectedTask}
        />

        {/* Ö5 Bütünleşik Görev 4x5 Puanlık Seri Takip Paneli */}
        {selectedTask === 'INTEGRATED_MISSION' ? (
          <View style={styles.seriesBox}>
            <View style={styles.seriesHeader}>
              <Text style={styles.sectionHeader}>Ö5 Seri Takibi (4 Bağımsız Tekrar)</Text>
              <Text style={styles.seriesScore}>{integratedScore} / 20 Puan</Text>
            </View>
            <View style={styles.seriesRow}>
              {[0, 1, 2, 3].map((slot) => {
                const run = integratedRuns[slot];
                const bg = !run
                  ? '#0F172A'
                  : run.payload.passed
                  ? '#14532D'
                  : '#7F1D1D';
                return (
                  <TouchableOpacity
                    key={slot}
                    disabled={!run}
                    onPress={() => run && setLatestReport(run)}
                    style={[styles.seriesSlot, { backgroundColor: bg }]}
                  >
                    <Text style={styles.seriesSlotTitle}>#{slot + 1}</Text>
                    <Text style={styles.seriesSlotStatus}>
                      {!run ? 'Bekliyor' : run.payload.passed ? 'GEÇTİ (5)' : 'KALDI (0)'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Test Başlat / Bitir Kontrolü */}
        <TouchableOpacity
          style={[
            styles.primaryBtn,
            { backgroundColor: isTesting ? '#EF4444' : '#22C55E' },
          ]}
          onPress={isTesting ? stopTest : startTest}
        >
          <Text style={styles.primaryBtnText}>
            {isTesting ? 'TESTİ BİTİR VE RAPORLA' : 'TESTİ BAŞLAT (ÖLÇÜM + RAPOR)'}
          </Text>
        </TouchableOpacity>

        {/* Kalıcı Mühürlü Rapor Geçmişi (Ö4.4) */}
        {history.length > 0 ? (
          <View style={styles.historyBox}>
            <Text style={styles.sectionHeader}>
              Kaydedilen Değiştirilemez Raporlar ({history.length})
            </Text>
            {history.slice(0, 10).map((item) => (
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
    gap: 10,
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
  presetRow: {
    flexDirection: 'row',
    gap: 6,
  },
  presetChip: {
    flex: 1,
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    paddingVertical: 6,
    alignItems: 'center',
  },
  presetChipDemo: {
    borderColor: '#F59E0B',
    backgroundColor: '#451A03',
  },
  presetText: {
    color: '#CBD5E1',
    fontSize: 11,
    fontWeight: '700',
  },
  demoBar: {
    flexDirection: 'row',
    gap: 5,
  },
  demoBtn: {
    flex: 1,
    backgroundColor: '#1E293B',
    borderColor: '#F59E0B',
    borderWidth: 1,
    borderRadius: 6,
    paddingVertical: 6,
    alignItems: 'center',
  },
  demoBtnText: {
    color: '#FDE68A',
    fontSize: 10,
    fontWeight: '700',
  },
  cameraContainer: {
    height: 240,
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
  visionToolbar: {
    flexDirection: 'row',
    gap: 6,
  },
  toolChip: {
    flex: 1,
    backgroundColor: '#1E293B',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#334155',
  },
  toolChipActive: {
    borderColor: '#22C55E',
    backgroundColor: '#052E16',
  },
  toolChipText: {
    color: '#E2E8F0',
    fontSize: 10,
    fontWeight: '700',
  },
  sectionHeader: {
    color: '#CBD5E1',
    fontSize: 13,
    fontWeight: '800',
  },
  seriesBox: {
    backgroundColor: '#1E293B',
    borderRadius: 10,
    padding: 10,
    gap: 8,
    borderWidth: 1,
    borderColor: '#334155',
  },
  seriesHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  seriesScore: {
    color: '#38BDF8',
    fontSize: 13,
    fontWeight: '900',
  },
  seriesRow: {
    flexDirection: 'row',
    gap: 6,
  },
  seriesSlot: {
    flex: 1,
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#334155',
  },
  seriesSlotTitle: {
    color: '#94A3B8',
    fontSize: 10,
    fontWeight: '700',
  },
  seriesSlotStatus: {
    color: '#F8FAFC',
    fontSize: 10,
    fontWeight: '800',
    marginTop: 2,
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
