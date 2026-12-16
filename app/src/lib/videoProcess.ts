import { File, Paths } from 'expo-file-system';
import { copyAsync } from 'expo-file-system/legacy';
import { compress, trim } from 'react-native-video-trim';
import { logError } from '../services/errorLog';

/**
 * قص + ضغط فيديو على الجهاز قبل الرفع (ريلز/ستوري).
 * المكتبة: react-native-video-trim (MIT، Expo-compatible، New Architecture)
 * — قص وضغط headless في مكتبة واحدة، وFFmpegKit الأصلي متقاعد وباينرياته
 * اتشالت فمش خيار. Native module: يحتاج بناء جديد (prebuild) ومبيشتغلش
 * في Expo Go.
 *
 * حدود Alex النهائية: المصدر لحد ٣٠ دقيقة، ريلز ١٥–٣٠ ثانية،
 * ستوري ١٠–٦٠ ثانية (الستوري بتتمسح بعد ٢٤ ساعة).
 */
export const MAX_SOURCE_SEC = 30 * 60;
export const MAX_REEL_SEC = 30;
export const MAX_STORY_SEC = 60;
export const MIN_REEL_SEC = 15;
export const MIN_STORY_SEC = 10;
/** سقف حجم الرفع — ستوري ٦٠ ثانية عند ~١٫٤ Mbps ≈ ١١ ميجا، والسقف ١٢ ميجا */
export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const TARGET_BITRATE = 1_400_000;
const MAX_LONG_SIDE = 1280; // 720p عمودي = 720×1280

export type VideoDestination = 'reel' | 'story' | 'chat';
/** فيديو الشات: قص لحد ٦٠ ثانية (سقف الرفع ١٢ ميجا) */
export const MAX_CHAT_SEC = 60;
export const MIN_CHAT_SEC = 1;

export function minClipSec(dest: VideoDestination): number {
  return dest === 'reel' ? MIN_REEL_SEC : dest === 'chat' ? MIN_CHAT_SEC : MIN_STORY_SEC;
}

export function maxClipSec(dest: VideoDestination): number {
  return dest === 'reel' ? MAX_REEL_SEC : dest === 'chat' ? MAX_CHAT_SEC : MAX_STORY_SEC;
}

/** تقييد نافذة القص داخل [min,max] وداخل مدة المصدر. */
export function clampTrim(
  start: number,
  end: number,
  duration: number,
  dest: VideoDestination,
): { start: number; end: number } {
  const min = minClipSec(dest);
  const max = Math.min(maxClipSec(dest), duration);
  let s = Math.max(0, Math.min(start, Math.max(0, duration - min)));
  let e = Math.min(duration, Math.max(end, s + min));
  if (e - s > max) e = s + max;
  if (e - s < min) {
    e = Math.min(duration, s + min);
    s = Math.max(0, e - min);
  }
  return { start: s, end: e };
}

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function fileSize(uri: string): number {
  try {
    return new File(uri.startsWith('file://') || uri.includes('://') ? uri : `file://${uri}`).size ?? 0;
  } catch {
    return 0;
  }
}

export type ProcessStage = 'copy' | 'trim' | 'compress' | 'done';

/** أبعاد ضغط تحفظ نسبة العرض/الارتفاع، بلا تكبير، وأرقام زوجية للترميز. */
function scaledDims(width: number, height: number, maxLongSide: number): { width: number; height: number } {
  const w = Math.max(2, width || 720);
  const h = Math.max(2, height || 1280);
  const scale = Math.min(1, maxLongSide / Math.max(w, h));
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(w * scale), height: even(h * scale) };
}

function sourceExt(uri: string): string {
  const m = uri.split('?')[0].match(/\.(mp4|mov|mkv|webm|3gp|avi)$/i);
  return m ? m[1].toLowerCase() : 'mp4';
}

function deleteQuiet(uri: string | null): void {
  if (!uri) return;
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // ملف كاش مؤقت — فشل حذفه مش مشكلة
  }
}

/**
 * ينسخ المصدر لملف كاش file:// أولاً (روابط المعرض content:// وph://
 * مكتبة القص الأصلية ما بتفتحهاش بثبات على أندرويد)، ثم يقص
 * [start,end] ويضغط بنسبة أبعاد محفوظة. لو الناتج عدى السقف يعيد
 * الضغط بمعدل أقل مرة واحدة، ولو لسه عالي يرمي خطأ (مفيش رفع خام).
 * كل مرحلة بتسجّل خطأها بـ logError مع اسم المرحلة قبل ما ترميه.
 */
export async function processVideo(
  uri: string,
  startSec: number,
  endSec: number,
  width: number,
  height: number,
  onStage?: (s: ProcessStage) => void,
): Promise<{ uri: string; durationSec: number; bytes: number }> {
  let stage: ProcessStage = 'copy';
  let copiedUri: string | null = null;
  let trimmedUri: string | null = null;
  try {
    onStage?.('copy');
    copiedUri = `${Paths.cache.uri}video-src-${Date.now()}.${sourceExt(uri)}`;
    await copyAsync({ from: uri, to: copiedUri });
    stage = 'trim';
    onStage?.('trim');
    const trimmed = await trim(copiedUri, {
      startTime: Math.round(startSec * 1000),
      endTime: Math.round(endSec * 1000),
    });
    trimmedUri = trimmed.outputPath.startsWith('file://')
      ? trimmed.outputPath
      : `file://${trimmed.outputPath}`;
    stage = 'compress';
    onStage?.('compress');
    let out = await compress(trimmedUri, {
      bitrate: TARGET_BITRATE,
      ...scaledDims(width, height, MAX_LONG_SIDE),
      frameRate: 30,
      outputExt: 'mp4',
    });
    let outUri = out.outputPath.startsWith('file://') ? out.outputPath : `file://${out.outputPath}`;
    let bytes = fileSize(outUri);
    if (bytes > MAX_UPLOAD_BYTES) {
      deleteQuiet(outUri);
      out = await compress(trimmedUri, {
        bitrate: 800_000,
        ...scaledDims(width, height, 960),
        frameRate: 30,
        outputExt: 'mp4',
      });
      outUri = out.outputPath.startsWith('file://') ? out.outputPath : `file://${out.outputPath}`;
      bytes = fileSize(outUri);
    }
    if (bytes > MAX_UPLOAD_BYTES) throw new Error('video_too_large');
    onStage?.('done');
    return { uri: outUri, durationSec: Math.round(endSec - startSec), bytes };
  } catch (e) {
    void logError(e, `videoProcess/${stage}`);
    throw e instanceof Error ? e : new Error(`video_${stage}_failed`);
  } finally {
    deleteQuiet(copiedUri);
    deleteQuiet(trimmedUri);
  }
}
