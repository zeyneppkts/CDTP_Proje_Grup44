import React, { useEffect, useRef, useState } from 'react';
import {
  Platform,
  SafeAreaView,
  ScrollView,
  StatusBar as RNStatusBar,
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

type AppTab = 'LIVE' | 'TASKS' | 'REPORTS';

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
  const demoTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [micPermission, requestMicPermission] = useMicrophonePermissions();

  const [activeTab, setActiveTab] = useState<AppTab>('LIVE');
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
  const [pictureSize, setPictureSize] = useState<string | undefined>(undefined);
  const [visionDebug, setVisionDebug] = useState<string | null>(null);
  const [visualState, setVisualState] = useState<VisualTrackingState>(INITIAL_VISUAL_STATE);

  const [latestReport, setLatestReport] = useState<SealedTestReport | null>(null);
  const [history, setHistory] = useState<SealedTestReport[]>([]);

  useEffect(() => {
    loadSavedReports().then((saved) => {
      if (saved.length > 0) {
        setHistory(saved);
      }
    });
  }, []);

  useEffect(() => {
    const client = clientRef.current;
    const unsub = client.subscribe((snap) => {
      setSnapshot(snap);
      latestPitchRef.current = snap.latest ? snap.latest.pitch_deg : null;

      const inferred = inferMotionFromTelemetry(snap.latest);
      if (!visualRef.current.robotVisible) {
        visualRef.current = {
          ...visualRef.current,
          motionState: inferred.state,
          direction: inferred.direction,
        };
        setVisualState(visualRef.current);
      }

      const acc = sessionAccRef.current;
      if (acc && snap.latest) {
        const nowMs = Date.now();
        const elapsed = (nowMs - acc.startedAtMs) / 1000;
        const absPitch = Math.abs(snap.latest.pitch_deg);
        acc.sampleCount += 1;
        if (snap.latest.last_cmd !== 'STOP' && snap.latest.last_cmd !== 'NONE') {
          acc.lastCommand = snap.latest.last_cmd;
        } else if (acc.lastCommand === 'NONE') {
          acc.lastCommand = snap.latest.last_cmd;
        }
        if (absPitch > acc.maxAbsPitchDeg) {
          acc.maxAbsPitchDeg = absPitch;
        }
        if (absPitch >= FALL_PITCH_THRESHOLD_DEG) {
          acc.fallDetected = true;
        }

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

        if (snap.demoMode && !visualRef.current.robotVisible) {
          if (inferred.direction !== 'SABIT') {
            acc.dominantDirection = inferred.direction;
          }
          if (
            (snap.latest.last_cmd === 'FORWARD' || snap.latest.last_cmd === 'BACKWARD') &&
            acc.distanceMeters < 1.0
          ) {
            acc.distanceMeters = Number(Math.min(1.0, acc.distanceMeters + 0.125).toFixed(2));
            visualRef.current = {
              ...visualRef.current,
              distanceMeters: acc.distanceMeters,
            };
            setVisualState(visualRef.current);
          }
        }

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

  useEffect(() => {
    if (!visionEnabled || !cameraPermission?.granted || Platform.OS === 'web') return;
    if (activeTab !== 'LIVE' && !isTesting) return;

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
        setVisionDebug(
          `${photo.width}x${photo.height} · ${detected.markers.length} işaretçi · ${detected.processingMs} ms`
        );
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
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setVisionDebug(`Kare hatası: ${msg.slice(0, 48)}`);
      } finally {
        visionBusyRef.current = false;
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [visionEnabled, cameraPermission?.granted, isTesting, recordVideo, activeTab]);

  useEffect(() => {
    if (!isTesting) return;
    const timer = setInterval(() => {
      const acc = sessionAccRef.current;
      if (!acc) return;
      const secs = (Date.now() - acc.startedAtMs) / 1000;
      setElapsedSec(secs);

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

  const handleCameraReady = async () => {
    if (!cameraRef.current || Platform.OS === 'web') return;
    try {
      const sizes = await cameraRef.current.getAvailablePictureSizesAsync();
      // Hızlı JPEG çözümleme ve sıfır WebSocket gecikmesi için 640x480 (~0.3 MP) hedefle
      const parsed = sizes
        .map((s) => {
          const [w, h] = s.split('x').map(Number);
          return { raw: s, w: w || 0, h: h || 0, area: (w || 0) * (h || 0) };
        })
        .filter((x) => Math.min(x.w, x.h) >= 320)
        .sort((a, b) => a.area - b.area);

      if (parsed.length > 0) {
        setPictureSize(parsed[0].raw);
      }
    } catch {
      // Desteklemeyen cihazlarda varsayılan çözünürlük kullanılır
    }
  };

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
    setActiveTab('LIVE');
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

    // Yalnızca Demo Modu açıkken seçilen görevin sanal robot akışını başlat
    demoTimersRef.current.forEach(clearTimeout);
    demoTimersRef.current = [];
    if (clientRef.current.getSnapshot().demoMode) {
      if (selectedTask === 'STATIC_BALANCE') {
        clientRef.current.setDemoScenario('STATIC');
      } else if (selectedTask === 'ROBOT_NAVIGATION') {
        clientRef.current.setDemoScenario('FORWARD');
        demoTimersRef.current.push(
          setTimeout(() => clientRef.current.setDemoScenario('STATIC'), 4200)
        );
      } else if (selectedTask === 'CHARGING') {
        clientRef.current.setDemoScenario('STATIC');
        demoTimersRef.current.push(
          setTimeout(() => clientRef.current.setDemoScenario('CHARGING'), 2000)
        );
      } else if (selectedTask === 'INTEGRATED_MISSION') {
        clientRef.current.setDemoScenario('STATIC');
        demoTimersRef.current.push(
          setTimeout(() => clientRef.current.setDemoScenario('FORWARD'), 6000),
          setTimeout(() => clientRef.current.setDemoScenario('CHARGING'), 10500)
        );
      }
    }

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
    demoTimersRef.current.forEach(clearTimeout);
    demoTimersRef.current = [];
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

  const currentTaskDef = OFFICIAL_TASKS.find((t) => t.id === selectedTask)!;
  const integratedRuns = history
    .filter((r) => r.payload.stats.taskId === 'INTEGRATED_MISSION')
    .slice(0, 4)
    .reverse();
  const integratedScore = integratedRuns.filter((r) => r.payload.passed).length * 5;

  const connDotColor =
    snapshot.status === 'CONNECTED'
      ? '#10B981'
      : snapshot.status === 'CONNECTING'
      ? '#F59E0B'
      : snapshot.status === 'TIMEOUT'
      ? '#DC2626'
      : '#94A3B8';

  const connLabel =
    snapshot.status === 'CONNECTED'
      ? `${snapshot.demoMode ? 'Demo' : 'ESP32'} · ${snapshot.hz.toFixed(1)} Hz`
      : snapshot.status === 'CONNECTING'
      ? 'Bağlanıyor...'
      : snapshot.status === 'TIMEOUT'
      ? 'Kopma > 2sn'
      : 'Bağlı Değil';

  const demoButtons: { label: string; scenario: DemoScenario }[] = [
    { label: 'Statik', scenario: 'STATIC' },
    { label: 'İleri', scenario: 'FORWARD' },
    { label: 'Şarj', scenario: 'CHARGING' },
    { label: 'Devrilme', scenario: 'FALL' },
    { label: 'Kopma >2s', scenario: 'DROP_LINK' },
  ];

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" />

      {/* Klinik Modern Üst Bar */}
      <View style={styles.topBar}>
        <View style={styles.brandRow}>
          <View style={styles.crest}>
            <Text style={styles.crestText}>✚</Text>
          </View>
          <View>
            <Text style={styles.appTitle}>Hasta Destek İzleyici</Text>
            <Text style={styles.appSub}>YTÜ ÇDTP Grup 44 · Modül D</Text>
          </View>
        </View>

        <TouchableOpacity
          style={styles.statusPill}
          onPress={() => setActiveTab('REPORTS')}
        >
          <View style={[styles.statusDot, { backgroundColor: connDotColor }]} />
          <Text style={styles.statusPillText}>{connLabel}</Text>
        </TouchableOpacity>
      </View>

      {/* SEKME 1: CANLI İZLEME (BENTO) */}
      {activeTab === 'LIVE' ? (
        <ScrollView contentContainerStyle={styles.scroll}>
          {/* Kamera Kartı */}
          <View style={styles.cameraContainer}>
            {cameraPermission?.granted ? (
              <CameraView
                ref={cameraRef}
                style={styles.camera}
                facing="back"
                flash="off"
                animateShutter={false}
                videoQuality="720p"
                pictureSize={pictureSize}
                onCameraReady={handleCameraReady}
                mode={recordVideo ? 'video' : 'picture'}
              />
            ) : (
              <View style={styles.cameraPlaceholder}>
                <Text style={styles.placeholderText}>
                  Sabit kamera ArUco takibi için kamera izni gereklidir.
                </Text>
                <TouchableOpacity
                  style={styles.tealBtn}
                  onPress={requestCameraPermission}
                >
                  <Text style={styles.tealBtnText}>Kamera İznini Ver</Text>
                </TouchableOpacity>
              </View>
            )}

            <CameraHudOverlay
              visual={visualState}
              isTesting={isTesting}
              elapsedSec={elapsedSec}
              visionActive={visionEnabled && Boolean(cameraPermission?.granted)}
              visionDebug={visionDebug}
            />
          </View>

          {/* Demo Senaryo Şeridi (Yalnızca Demo Modu açıkken) */}
          {snapshot.demoMode ? (
            <View style={styles.demoBar}>
              {demoButtons.map((btn) => (
                <TouchableOpacity
                  key={btn.scenario}
                  style={styles.demoBtn}
                  onPress={() => {
                    demoTimersRef.current.forEach(clearTimeout);
                    demoTimersRef.current = [];
                    clientRef.current.setDemoScenario(btn.scenario);
                  }}
                >
                  <Text style={styles.demoBtnText}>{btn.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}

          {/* 2x2 Bento Telemetri Kartları */}
          <TelemetryBar snapshot={snapshot} visual={visualState} />

          {/* Aktif Görev Özet Kartı */}
          <TouchableOpacity
            style={styles.activeTaskCard}
            disabled={isTesting}
            onPress={() => setActiveTab('TASKS')}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.activeTaskEyebrow}>
                SEÇİLİ GÖREV · {currentTaskDef.moduleCode.toUpperCase()}
              </Text>
              <Text style={styles.activeTaskTitle}>{currentTaskDef.title}</Text>
              <Text style={styles.activeTaskSub}>{currentTaskDef.metricSummary}</Text>
            </View>
            <View style={styles.changePill}>
              <Text style={styles.changePillText}>Değiştir</Text>
            </View>
          </TouchableOpacity>

          {/* Ana Başlat / Bitir Butonu */}
          <TouchableOpacity
            style={[
              styles.primaryBtn,
              { backgroundColor: isTesting ? '#DC2626' : '#0D9488' },
            ]}
            onPress={isTesting ? stopTest : startTest}
          >
            <Text style={styles.primaryBtnText}>
              {isTesting
                ? `TESTİ BİTİR VE MÜHÜRLE (${elapsedSec.toFixed(1)} sn)`
                : 'TESTİ BAŞLAT (ÖLÇÜM + RAPOR)'}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      ) : null}

      {/* SEKME 2: GÖREVLER, Ö5 SERİ & KALİBRASYON */}
      {activeTab === 'TASKS' ? (
        <ScrollView contentContainerStyle={styles.scroll}>
          <Text style={styles.sectionHeader}>Değerlendirme Görevi Seçimi</Text>
          <TaskSelector
            selectedTask={selectedTask}
            disabled={isTesting}
            onSelect={setSelectedTask}
          />

          {/* Ö5 Seri Takip Kartı */}
          <View style={styles.bentoCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>Ö5 Bütünleşik Görev Serisi</Text>
              <Text style={styles.scoreBadge}>{integratedScore} / 20 Puan</Text>
            </View>
            <Text style={styles.cardDesc}>
              Aynı bütünleşik görev 4 bağımsız kez uygulanır; her eksiksiz tekrar 5 puandır.
            </Text>
            <View style={styles.seriesRow}>
              {[0, 1, 2, 3].map((slot) => {
                const run = integratedRuns[slot];
                const slotStyle = !run
                  ? styles.slotPending
                  : run.payload.passed
                  ? styles.slotPass
                  : styles.slotFail;
                return (
                  <TouchableOpacity
                    key={slot}
                    disabled={!run}
                    onPress={() => run && setLatestReport(run)}
                    style={[styles.seriesSlot, slotStyle]}
                  >
                    <Text style={styles.seriesSlotTitle}>Deneme #{slot + 1}</Text>
                    <Text
                      style={[
                        styles.seriesSlotStatus,
                        {
                          color: !run
                            ? '#64748B'
                            : run.payload.passed
                            ? '#047857'
                            : '#B91C1C',
                        },
                      ]}
                    >
                      {!run ? 'Bekliyor' : run.payload.passed ? 'GEÇTİ (5)' : 'KALDI (0)'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Kamera & ArUco Kalibrasyon Kartı */}
          <View style={styles.bentoCard}>
            <Text style={styles.cardTitle}>Kamera & ArUco Kalibrasyonu</Text>
            <View style={styles.visionToolbar}>
              <TouchableOpacity
                style={[styles.toolChip, visionEnabled && styles.toolChipActive]}
                onPress={() => setVisionEnabled((v) => !v)}
                disabled={isTesting}
              >
                <Text
                  style={[
                    styles.toolChipText,
                    visionEnabled && styles.toolChipTextActive,
                  ]}
                >
                  ArUco: {visionEnabled ? 'AÇIK' : 'KAPALI'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.toolChip, recordVideo && styles.toolChipActive]}
                onPress={() => setRecordVideo((r) => !r)}
                disabled={isTesting}
              >
                <Text
                  style={[
                    styles.toolChipText,
                    recordVideo && styles.toolChipTextActive,
                  ]}
                >
                  MP4: {recordVideo ? 'AÇIK' : 'KAPALI'}
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.visionToolbar}>
              <TouchableOpacity
                style={styles.toolChip}
                onPress={() => {
                  const idx = MARKER_SIZES_CM.indexOf(markerSizeCm);
                  handleSelectMarkerSize(
                    MARKER_SIZES_CM[(idx + 1) % MARKER_SIZES_CM.length]
                  );
                }}
                disabled={isTesting}
              >
                <Text style={styles.toolChipText}>Robot ID 0 Boyutu: {markerSizeCm} cm</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.toolChip}
                onPress={handleResetCalibration}
                disabled={isTesting}
              >
                <Text style={styles.toolChipText}>Referansı Sıfırla (0 m)</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      ) : null}

      {/* SEKME 3: BAĞLANTI & DEĞİŞTİRİLEMEZ RAPORLAR */}
      {activeTab === 'REPORTS' ? (
        <ScrollView contentContainerStyle={styles.scroll}>
          {/* Bağlantı Kartı */}
          <View style={styles.bentoCard}>
            <Text style={styles.cardTitle}>Kablosuz Robot Bağlantısı (Salt Okunur)</Text>
            <View style={styles.connectRow}>
              <TextInput
                style={styles.input}
                value={wsUrl}
                onChangeText={setWsUrl}
                placeholder="ws://192.168.4.1:8765"
                placeholderTextColor="#94A3B8"
                autoCapitalize="none"
                autoCorrect={false}
                editable={!isConnectedOrActive}
              />
              <TouchableOpacity
                style={[
                  styles.connectBtn,
                  { backgroundColor: isConnectedOrActive ? '#DC2626' : '#0D9488' },
                ]}
                onPress={handleToggleConnection}
              >
                <Text style={styles.connectBtnText}>
                  {isConnectedOrActive ? 'Kes' : 'Bağlan'}
                </Text>
              </TouchableOpacity>
            </View>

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
                onPress={() => setWsUrl('ws://192.168.1.159:8765')}
              >
                <Text style={styles.presetText}>PC Simülatör</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.presetChip, snapshot.demoMode && styles.presetChipDemo]}
                onPress={handleToggleDemo}
              >
                <Text
                  style={[
                    styles.presetText,
                    snapshot.demoMode && { color: '#92400E' },
                  ]}
                >
                  {snapshot.demoMode ? 'Demo: AÇIK' : 'Demo Modu'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Kalıcı SHA-256 Rapor Geçmişi */}
          <View style={styles.bentoCard}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>Değiştirilemez Raporlar (SHA-256)</Text>
              <Text style={styles.countText}>{history.length} kayıt</Text>
            </View>

            {history.length === 0 ? (
              <Text style={styles.emptyText}>
                Henüz kaydedilmiş test raporu yok. Canlı İzleme sekmesinden bir test başlatın.
              </Text>
            ) : (
              history.slice(0, 15).map((item) => (
                <TouchableOpacity
                  key={item.payload.reportId}
                  style={styles.historyRow}
                  onPress={() => setLatestReport(item)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.historyTitle}>
                      {item.payload.taskTitle} ({item.payload.moduleCode})
                    </Text>
                    <Text style={styles.historySub}>
                      {item.payload.stats.durationSec.toFixed(1)} sn ·{' '}
                      {item.payload.stats.distanceMeters.toFixed(2)} m · SHA-256
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.resultPill,
                      {
                        backgroundColor: item.payload.passed ? '#ECFDF5' : '#FEF2F2',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.resultPillText,
                        { color: item.payload.passed ? '#059669' : '#DC2626' },
                      ]}
                    >
                      {item.payload.passed ? 'GEÇTİ' : 'KALDI'}
                    </Text>
                  </View>
                </TouchableOpacity>
              ))
            )}
          </View>
        </ScrollView>
      ) : null}

      {/* Alt 3'lü Modern Sekme Çubuğu */}
      <View style={styles.bottomNav}>
        <TouchableOpacity
          style={styles.navItem}
          onPress={() => setActiveTab('LIVE')}
        >
          <Text
            style={[
              styles.navLabel,
              activeTab === 'LIVE' && styles.navLabelActive,
            ]}
          >
            {activeTab === 'LIVE' ? '● Canlı İzleme' : 'Canlı İzleme'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.navItem}
          onPress={() => setActiveTab('TASKS')}
        >
          <Text
            style={[
              styles.navLabel,
              activeTab === 'TASKS' && styles.navLabelActive,
            ]}
          >
            {activeTab === 'TASKS' ? '● Görev & Ö5' : 'Görev & Ö5'}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.navItem}
          onPress={() => setActiveTab('REPORTS')}
        >
          <Text
            style={[
              styles.navLabel,
              activeTab === 'REPORTS' && styles.navLabelActive,
            ]}
          >
            {activeTab === 'REPORTS'
              ? `● Rapor & Ağ (${history.length})`
              : `Rapor & Ağ (${history.length})`}
          </Text>
        </TouchableOpacity>
      </View>

      <ReportModal report={latestReport} onClose={() => setLatestReport(null)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: '#F4F7FA',
  },
  topBar: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'android' ? (RNStatusBar.currentHeight ?? 32) + 10 : 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  crest: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  crestText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
  },
  appTitle: {
    color: '#0F172A',
    fontSize: 16,
    fontWeight: '900',
  },
  appSub: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '600',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusPillText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
  },
  scroll: {
    padding: 14,
    gap: 12,
    paddingBottom: 24,
  },
  cameraContainer: {
    height: 255,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#CBD5E1',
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
    color: '#CBD5E1',
    textAlign: 'center',
    fontSize: 13,
  },
  tealBtn: {
    backgroundColor: '#0D9488',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  tealBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  demoBar: {
    flexDirection: 'row',
    gap: 6,
  },
  demoBtn: {
    flex: 1,
    backgroundColor: '#FFFBEB',
    borderColor: '#F59E0B',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 7,
    alignItems: 'center',
  },
  demoBtnText: {
    color: '#92400E',
    fontSize: 10,
    fontWeight: '800',
  },
  activeTaskCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  activeTaskEyebrow: {
    color: '#DC2626',
    fontSize: 10,
    fontWeight: '800',
  },
  activeTaskTitle: {
    color: '#0F172A',
    fontSize: 15,
    fontWeight: '800',
    marginTop: 2,
  },
  activeTaskSub: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 1,
  },
  changePill: {
    backgroundColor: '#F0FDFA',
    borderColor: '#99F6E4',
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  changePillText: {
    color: '#0D9488',
    fontSize: 11,
    fontWeight: '800',
  },
  primaryBtn: {
    paddingVertical: 16,
    borderRadius: 16,
    alignItems: 'center',
    shadowColor: '#0F172A',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontWeight: '900',
    fontSize: 14,
    letterSpacing: 0.3,
  },
  sectionHeader: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  bentoCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 14,
    gap: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardTitle: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '800',
  },
  cardDesc: {
    color: '#64748B',
    fontSize: 12,
  },
  scoreBadge: {
    color: '#0D9488',
    fontSize: 13,
    fontWeight: '900',
  },
  seriesRow: {
    flexDirection: 'row',
    gap: 6,
  },
  seriesSlot: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    borderWidth: 1,
  },
  slotPending: {
    backgroundColor: '#F8FAFC',
    borderColor: '#E2E8F0',
  },
  slotPass: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  slotFail: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  seriesSlotTitle: {
    color: '#64748B',
    fontSize: 10,
    fontWeight: '700',
  },
  seriesSlotStatus: {
    fontSize: 10,
    fontWeight: '900',
    marginTop: 2,
  },
  visionToolbar: {
    flexDirection: 'row',
    gap: 8,
  },
  toolChip: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  toolChipActive: {
    borderColor: '#0D9488',
    backgroundColor: '#F0FDFA',
  },
  toolChipText: {
    color: '#334155',
    fontSize: 11,
    fontWeight: '700',
  },
  toolChipTextActive: {
    color: '#0F766E',
  },
  connectRow: {
    flexDirection: 'row',
    gap: 8,
  },
  input: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    color: '#0F172A',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  connectBtn: {
    paddingHorizontal: 18,
    borderRadius: 12,
    justifyContent: 'center',
  },
  connectBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 6,
  },
  presetChip: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: 'center',
  },
  presetChipDemo: {
    borderColor: '#F59E0B',
    backgroundColor: '#FFFBEB',
  },
  presetText: {
    color: '#334155',
    fontSize: 11,
    fontWeight: '700',
  },
  countText: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '700',
  },
  emptyText: {
    color: '#64748B',
    fontSize: 12,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 12,
    borderRadius: 12,
    gap: 8,
  },
  historyTitle: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  historySub: {
    color: '#64748B',
    fontSize: 11,
    marginTop: 2,
  },
  resultPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  resultPillText: {
    fontSize: 11,
    fontWeight: '900',
  },
  bottomNav: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 12,
    paddingBottom: Platform.OS === 'android' ? 18 : 12,
    paddingHorizontal: 8,
  },
  navItem: {
    flex: 1,
    alignItems: 'center',
  },
  navLabel: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '700',
  },
  navLabelActive: {
    color: '#DC2626',
    fontWeight: '900',
  },
});
