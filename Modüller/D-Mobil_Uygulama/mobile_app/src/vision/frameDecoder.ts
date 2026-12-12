import { Buffer } from 'buffer';
import jpeg from 'jpeg-js';
import { detectArucoMarkers, DetectionFrameResult } from './arucoDetector';

/**
 * CameraView.takePictureAsync({ base64: true }) çıktısını saf JS ile çözüp
 * DICT_4X4_50 ArUco tespitini çalıştırır (Expo Go ile tam uyumlu).
 */
export function analyzeBase64JpegFrame(base64Jpeg: string): DetectionFrameResult {
  const raw = Buffer.from(base64Jpeg, 'base64');
  const decoded = jpeg.decode(raw, {
    useTArray: true,
    maxMemoryUsageInMB: 64,
  });
  return detectArucoMarkers(decoded.data, decoded.width, decoded.height);
}
