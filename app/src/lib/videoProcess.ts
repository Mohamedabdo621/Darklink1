import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, Paths } from 'expo-file-system';
import { copyAsync } from 'expo-file-system/legacy';
import type { MediaToolkit as MediaToolkitType } from 'react-native-media-toolkit';
import { logError } from '../services/errorLog';

/**
 * قص + ضغط فيديو على الجهاز قبل الرفع (ريلز/ستوري/شات).
 * المحرك: react-native-media-toolkit (MIT، مجاني) — Media3 Transformer
 * على أندرويد وAVFoundation على iOS، أي ترميز عتاد الجهاز نفسه،
 * بلا FFmpeg. القص والضغط في مرور ترميز واحد: compressVideo بتاخد
 * startTime/endTime مع bitrate/width فبتقص وتضغط في نفس التمريرة.
 * (react-native-compressor اتستبعد: مفيهوش قص، فكان هيحتاج مكتبة
 * قص تانية ومرورين.) Native module (Nitro): يحتاج بناء جديد
 * (prebuild/dev build) ومبيشتغلش في Expo Go ولا الويب — عشان كده
 * التحميل كسول جوه الدالة، فاستيراد الشاشات مبيوقعش التطبيق،
 * والفشل بيتسجّل وبيترمي كخطأ عادي.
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
const LOW_BITRATE = 800_000;
const MAX_LONG_SIDE = 1280; // 720p عمودي = 720×1280
const LOW_LONG_SIDE = 960;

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

export type ProcessStage = 'copy' | 'trim' | 'compress' | 'upload' | 'done';

/** آخر خطأ فيديو على الجهاز — للتشخيص من غير ما نفتح سجل الخادم. */
const LAST_ERROR_KEY = 'darklink.video.lastError';
export interface LastVideoError {
  stage: ProcessStage;
  message: string;
  at: string;
}

export async function getLastVideoError(): Promise<LastVideoError | null> {
  try {
    const raw = await AsyncStorage.getItem(LAST_ERROR_KEY);
    return raw ? (JSON.parse(raw) as LastVideoError) : null;
  } catch {
    return null;
  }
}

/** يسجّل آخر خطأ محليًا + في error_logs — عمره ما يرمي. */
export function recordLastVideoError(error: unknown, stage: ProcessStage): void {
  const message =
    error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  void AsyncStorage.setItem(
    LAST_ERROR_KEY,
    JSON.stringify({ stage, message: message.slice(0, 500), at: new Date().toISOString() }),
  ).catch(() => {});
  void logError(error, `videoProcess/${stage}`);
}

/** عرض الإخراج بعد تصغير أطول ضلع — المكتبة بتاخد max width وبتحفظ النسبة. */
function scaledWidth(width: number, height: number, maxLongSide: number): number {
  const w = Math.max(2, width || 720);
  const h = Math.max(2, height || 1280);
  const scale = Math.min(1, maxLongSide / Math.max(w, h));
  return Math.max(2, Math.round((w * scale) / 2) * 2);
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

function asFileUri(uri: string): string {
  return uri.includes('://') ? uri : `file://${uri}`;
}

/** تحميل كسول: إنشاء الـ HybridObject بيحصل عند استيراد المكتبة،
 *  فلو اتستوردت فوق هتوقع الويب/Expo Go بمجرد فتح أي شاشة فيديو. */
function loadToolkit(): typeof MediaToolkitType {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('react-native-media-toolkit') as {
    MediaToolkit: typeof MediaToolkitType;
  };
  return mod.MediaToolkit;
}

interface Processed {
  uri: string;
  durationSec: number;
  bytes: number;
}

/**
 * ينسخ المصدر لملف كاش file:// أولاً (روابط المعرض content:// وph://
 * المحرك الأصلي ما بيفتحهاش بثبات على أندرويد)، ثم يقص ويضغط في
 * مرور واحد. لو الناتج عدى السقف يعيد بجودة أقل مرة واحدة. لو
 * المرور الواحد فشل أصلًا: بديل احتياطي — قص بس (passthrough سريع)،
 * لو المقصوص تحت ١٢ ميجا بيترفع زي ما هو، ولو أعلى بيتضغط بجودة
 * أقل. مفيش رفع خام فوق السقف أبدًا. كل فشل بيتسجّل كآخر خطأ.
 */
export async function processVideo(
  uri: string,
  startSec: number,
  endSec: number,
  width: number,
  height: number,
  onStage?: (s: ProcessStage) => void,
): Promise<Processed> {
  const startMs = Math.round(startSec * 1000);
  const endMs = Math.round(endSec * 1000);
  const clipSec = Math.round(endSec - startSec);
  let copiedUri: string | null = null;
  let stage: ProcessStage = 'copy';
  const intermediates: string[] = [];
  try {
    onStage?.('copy');
    copiedUri = `${Paths.cache.uri}video-src-${Date.now()}.${sourceExt(uri)}`;
    await copyAsync({ from: uri, to: copiedUri });
    const toolkit = loadToolkit();

    const finish = (outUri: string, bytes: number, durationMs: number): Processed => {
      onStage?.('done');
      return {
        uri: outUri,
        durationSec: durationMs > 0 ? Math.round(durationMs / 1000) : clipSec,
        bytes,
      };
    };

    // المرور الواحد: قص + ضغط مع بعض
    stage = 'compress';
    onStage?.('compress');
    try {
      let out = await toolkit.compressVideo(copiedUri, {
        startTime: startMs,
        endTime: endMs,
        bitrate: TARGET_BITRATE,
        width: scaledWidth(width, height, MAX_LONG_SIDE),
      });
      let outUri = asFileUri(out.uri);
      let bytes = out.size || fileSize(outUri);
      if (bytes > MAX_UPLOAD_BYTES) {
        intermediates.push(outUri);
        out = await toolkit.compressVideo(copiedUri, {
          startTime: startMs,
          endTime: endMs,
          bitrate: LOW_BITRATE,
          width: scaledWidth(width, height, LOW_LONG_SIDE),
        });
        outUri = asFileUri(out.uri);
        bytes = out.size || fileSize(outUri);
      }
      if (bytes <= 0 || bytes > MAX_UPLOAD_BYTES) throw new Error('video_too_large');
      return finish(outUri, bytes, out.duration);
    } catch (compressError) {
      recordLastVideoError(compressError, 'compress');
      // بديل احتياطي: قص بس — لو تحت السقف بيترفع، وإلا جودة أقل
      stage = 'trim';
      onStage?.('trim');
      const trimmed = await toolkit.trimVideo(copiedUri, {
        startTime: startMs,
        endTime: endMs,
      });
      const trimmedUri = asFileUri(trimmed.uri);
      const trimmedBytes = trimmed.size || fileSize(trimmedUri);
      if (
        trimmedBytes > 0 &&
        trimmedBytes <= MAX_UPLOAD_BYTES &&
        /\.mp4$/i.test(trimmedUri.split('?')[0])
      ) {
        return finish(trimmedUri, trimmedBytes, trimmed.duration);
      }
      intermediates.push(trimmedUri);
      stage = 'compress';
      onStage?.('compress');
      const low = await toolkit.compressVideo(trimmedUri, {
        bitrate: LOW_BITRATE,
        width: scaledWidth(width, height, LOW_LONG_SIDE),
      });
      const lowUri = asFileUri(low.uri);
      const lowBytes = low.size || fileSize(lowUri);
      if (lowBytes <= 0 || lowBytes > MAX_UPLOAD_BYTES) {
        intermediates.push(lowUri);
        throw new Error('video_too_large');
      }
      return finish(lowUri, lowBytes, low.duration);
    }
  } catch (e) {
    recordLastVideoError(e, stage);
    throw e instanceof Error ? e : new Error('video_process_failed');
  } finally {
    deleteQuiet(copiedUri);
    for (const u of intermediates) deleteQuiet(u);
  }
}
