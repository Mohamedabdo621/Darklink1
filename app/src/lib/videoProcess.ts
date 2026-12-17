import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, FileMode, Paths } from 'expo-file-system';
import { copyAsync } from 'expo-file-system/legacy';
import type { MediaToolkit as MediaToolkitType } from 'react-native-media-toolkit';
import { logError } from '../services/errorLog';
import { holdVideoPreviews, releaseVideoPreviews } from './videoPreviewHold';
import { isH264Codec, mp4VideoCodecFromMoov, trimMp4Bytes } from './mp4StreamTrim';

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
/** سقف البديل المستقل (نسخ عينات بلا ضغط) — جودة أصلية فحجم أكبر،
 *  بس النشر ينجح بدل ما يفشل خالص لو محرك العتاد وقع */
export const MAX_FALLBACK_BYTES = 25 * 1024 * 1024;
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

export type ProcessStage = 'copy' | 'trim' | 'compress' | 'upload' | 'done' | 'playback';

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * خطأ مفكك/ذاكرة عتادية — زي اللي وقع على موبايل Alex مع فيديو
 * HEVC من إنستجرام: ERROR_CODE_DECODER_INIT_FAILED وNO_MEMORY من
 * مفكك Qualcomm، لأن المعاينات كانت ماسكة المفككات. ده النوع
 * الوحيد اللي إعادة المحاولة بعد تحرير المعاينات والانتظار ممكن
 * تصلحه؛ باقي الأخطاء إعادة محاولتها تضييع وقت.
 */
function isDecoderMemoryError(error: unknown): boolean {
  const text =
    error instanceof Error
      ? `${error.name}: ${error.message} ${String((error as { cause?: unknown }).cause ?? '')}`
      : String(error);
  return /NO_MEMORY|DECODER_INIT|decoder|0xfffffff4|codec.{0,24}(init|fail)|init.{0,24}codec/i.test(
    text,
  );
}

/** سقف قراءة صندوق moov عند فحص الكودك — أكبر من كده بنية مش طبيعية. */
const MAX_MOOV_BYTES = 32 * 1024 * 1024;
/** قص نسخ العينات بيقرأ المصدر كله ذاكرة — ممنوع فوق الحد ده. */
export const MAX_STREAM_COPY_SOURCE_BYTES = 32 * 1024 * 1024;
/** كود الخطأ الواضح القابل لإعادة المحاولة لما التحويل لـ H.264 يفشل. */
export const VIDEO_TRANSCODE_FAILED = 'video_transcode_failed';

/**
 * كودك الفيديو في ملف MP4/MOV بقراءة جزئية: بيمشي على صناديق
 * المستوى الأعلى بالقفز (seek) من غير قراءة mdat، ويقرأ moov
 * بس. null لو ما اتعرفش — وده عند النشر معناه رفض، مش سماح.
 */
export async function probeVideoCodec(uri: string): Promise<string | null> {
  let handle: ReturnType<File['open']> | null = null;
  try {
    const file = new File(asFileUri(uri));
    const total = file.size ?? 0;
    if (total < 16) return null;
    handle = file.open(FileMode.ReadOnly);
    let offset = 0;
    for (let i = 0; i < 64 && offset + 8 <= total; i++) {
      handle.offset = offset;
      const head = await handle.readBytes(16);
      if (head.length < 8) return null;
      const size32 =
        ((head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3]) >>> 0;
      const type = String.fromCharCode(head[4], head[5], head[6], head[7]);
      let boxSize = size32;
      if (size32 === 1) {
        if (head.length < 16) return null;
        const hi = ((head[8] << 24) | (head[9] << 16) | (head[10] << 8) | head[11]) >>> 0;
        const lo =
          ((head[12] << 24) | (head[13] << 16) | (head[14] << 8) | head[15]) >>> 0;
        boxSize = hi * 0x100000000 + lo;
      } else if (size32 === 0) {
        boxSize = total - offset;
      }
      if (boxSize < 8 || offset + boxSize > total) return null;
      if (type === 'moov') {
        if (boxSize > MAX_MOOV_BYTES) return null;
        handle.offset = offset;
        const moov = await handle.readBytes(boxSize);
        return mp4VideoCodecFromMoov(moov);
      }
      offset += boxSize;
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      handle?.close();
    } catch {
      // إغلاق فاشل ما يوقعش التجهيز
    }
  }
}

/**
 * بوابة النشر: الناتج لازم يكون H.264 مؤكد من بنية الملف نفسه،
 * مش من وعد المحرك. أي كودك تاني (HEVC hvc1/hev1، AV1، أو
 * مجهول) بيرمي خطأ واضح — ممنوع نشر غير H.264 بصمت، لأن أجهزة
 * كتير ما بتشغلوش وبيظهر أسود 0:00 عند الناس.
 */
async function assertH264Output(uri: string): Promise<void> {
  const codec = await probeVideoCodec(uri);
  if (!isH264Codec(codec)) {
    throw new Error(`video_codec_not_h264:${codec ?? 'unknown'}`);
  }
}

/**
 * ينسخ المصدر لملف كاش file:// أولاً (روابط المعرض content:// وph://
 * المحرك الأصلي ما بيفتحهاش بثبات على أندرويد)، ثم يقص ويضغط
 * (إعادة ترميز H.264) في مرور واحد، ويتحقق من كودك الناتج قبل
 * ما يرجعه. مفيش أي مسار بيرفع المصدر أو نسخة بنفس كودكه:
 * - trimVideo في المكتبة passthrough (نسخ بلا إعادة ترميز) فالمقصوص
 *   لوحده عمره ما بيترفع — لازم يعدي على ضغط يعيد ترميزه.
 * - قص نسخ العينات بـ TypeScript بديل أخير للمصدر H.264 بس
 *   وبسقف حجم ذاكرة، وبيبني moov جديد فميتاداتا الموقع بتقع.
 * - لو كله فشل: خطأ واضح video_transcode_failed والمستخدم يفضل
 *   في شاشة النشر يقدر يحاول تاني — بدل نشر HEVC أسود عند الناس.
 *
 * قبل أي ترميز: تحرير مفككات المعاينات كلها (مصدرها بيبقى null
 * وبتعرض صورة ثابتة) + انتظار لتفكيكها على الجهاز، لأن المعاينات
 * الماسكة مفكك HEVC كانت بتخلي المحرك يقع بـ NO_MEMORY. ولو وقع
 * بخطأ مفكك/ذاكرة رغم كده: انتظار أطول وإعادة محاولة بجودة أقل
 * (سطح فك أصغر = ذاكرة أقل)، لحد ٣ محاولات ضغط. المعاينات
 * بترجع تشتغل أول ما التجهيز يخلص (نجاح أو فشل).
 */
export async function processVideo(
  uri: string,
  startSec: number,
  endSec: number,
  width: number,
  height: number,
  onStage?: (s: ProcessStage) => void,
  // كان بيستخدم لرفع الأصلي كآخر حل — اتشال المسار ده نهائيًا،
  // والباراميتر باقي لتوافق المتصلين بس
  sourceDurationSec?: number,
): Promise<Processed> {
  void sourceDurationSec;
  const startMs = Math.round(startSec * 1000);
  const endMs = Math.round(endSec * 1000);
  const clipSec = Math.round(endSec - startSec);
  let copiedUri: string | null = null;
  let stage: ProcessStage = 'copy';
  const intermediates: string[] = [];
  let lastError: unknown = null;
  // حرر مفككات المعاينات من أول لحظة — النسخ نفسه بيديها وقت تتفك
  holdVideoPreviews();
  try {
    onStage?.('copy');
    copiedUri = `${Paths.cache.uri}video-src-${Date.now()}.${sourceExt(uri)}`;
    await copyAsync({ from: uri, to: copiedUri });
    const toolkit = loadToolkit();
    // مهلة تفكيك المفككات على الجهاز قبل ما المحرك يطلب مفككه
    await sleep(450);

    const finish = (outUri: string, bytes: number, durationMs: number): Processed => {
      onStage?.('done');
      return {
        uri: outUri,
        durationSec: durationMs > 0 ? Math.round(durationMs / 1000) : clipSec,
        bytes,
      };
    };

    // ضغط (قص+إعادة ترميز) من مصدر معين بجودة معينة + تحقق كودك.
    // الناتج المرفوض (حجم/كودك) بيتحط في intermediates للتنضيف.
    const compressChecked = async (
      fromUri: string,
      range: { startTime: number; endTime: number } | null,
      bitrate: number,
      maxLongSide: number,
    ): Promise<Processed> => {
      stage = 'compress';
      onStage?.('compress');
      const out = await toolkit.compressVideo(fromUri, {
        ...(range ?? {}),
        bitrate,
        width: scaledWidth(width, height, maxLongSide),
      });
      const outUri = asFileUri(out.uri);
      const bytes = out.size || fileSize(outUri);
      try {
        if (bytes <= 0 || bytes > MAX_UPLOAD_BYTES) throw new Error('video_too_large');
        await assertH264Output(outUri);
      } catch (e) {
        intermediates.push(outUri);
        throw e;
      }
      return finish(outUri, bytes, out.duration);
    };

    // المرور الواحد: قص + ضغط؛ لو عدى السقف جودة أقل مرة
    const attemptCompress = async (lowOnly = false): Promise<Processed> => {
      try {
        return await compressChecked(
          copiedUri as string,
          { startTime: startMs, endTime: endMs },
          lowOnly ? LOW_BITRATE : TARGET_BITRATE,
          lowOnly ? LOW_LONG_SIDE : MAX_LONG_SIDE,
        );
      } catch (e) {
        if (lowOnly || !(e instanceof Error) || e.message !== 'video_too_large') throw e;
        return compressChecked(
          copiedUri as string,
          { startTime: startMs, endTime: endMs },
          LOW_BITRATE,
          LOW_LONG_SIDE,
        );
      }
    };

    // ١) ضغط مباشر، وإعادة محاولة عند خطأ مفكك/ذاكرة: انتظار
    // أطول + جودة أقل (فك أصغر)، لحد محاولتين زيادة
    const decoderWaits = [1200, 2000];
    for (let attempt = 0; attempt <= decoderWaits.length; attempt++) {
      try {
        return await attemptCompress(attempt > 0);
      } catch (e) {
        recordLastVideoError(e, 'compress');
        lastError = e;
        if (!isDecoderMemoryError(e) || attempt === decoderWaits.length) break;
        await sleep(decoderWaits[attempt]);
      }
    }

    // ٢) قص passthrough (بلا مفكك) ثم ضغط المقصوص — المقصوص
    // نفسه عمره ما بيترفع لأنه بنفس كودك المصدر وميتاداتاه
    try {
      stage = 'trim';
      onStage?.('trim');
      const trimmed = await toolkit.trimVideo(copiedUri as string, {
        startTime: startMs,
        endTime: endMs,
      });
      const trimmedUri = asFileUri(trimmed.uri);
      intermediates.push(trimmedUri);
      try {
        return await compressChecked(trimmedUri, null, LOW_BITRATE, LOW_LONG_SIDE);
      } catch (e) {
        recordLastVideoError(e, 'compress');
        lastError = e;
        if (isDecoderMemoryError(e)) {
          await sleep(1500);
          return await compressChecked(trimmedUri, null, LOW_BITRATE, LOW_LONG_SIDE);
        }
        throw e;
      }
    } catch (e) {
      recordLastVideoError(e, stage);
      lastError = e;
    }

    // ٣) بديل مستقل عن مفكك العتاد: قص نسخ عينات — للمصدر
    // H.264 المؤكد بس، وبسقف حجم عشان ما يقراش ملف ضخم ذاكرة.
    // الناتج moov جديد بلا ميتاداتا موقع، وبنتحقق من كودكه برضه.
    try {
      stage = 'trim';
      onStage?.('trim');
      const sourceSize = fileSize(copiedUri as string);
      if (sourceSize <= 0 || sourceSize > MAX_STREAM_COPY_SOURCE_BYTES) {
        throw new Error('video_stream_copy_source_too_large');
      }
      const sourceCodec = await probeVideoCodec(copiedUri as string);
      if (!isH264Codec(sourceCodec)) {
        throw new Error(`video_codec_not_h264:${sourceCodec ?? 'unknown'}`);
      }
      const sourceBytes = await new File(copiedUri as string).bytes();
      const outBytes = trimMp4Bytes(sourceBytes, startSec, endSec);
      if (outBytes.length > MAX_FALLBACK_BYTES) throw new Error('video_too_large');
      const outUri = `${Paths.cache.uri}video-stream-${Date.now()}.mp4`;
      const writer = new File(outUri).writableStream().getWriter();
      await writer.write(outBytes as unknown as Uint8Array<ArrayBufferLike>);
      await writer.close();
      try {
        await assertH264Output(outUri);
      } catch (e) {
        intermediates.push(outUri);
        throw e;
      }
      return finish(outUri, outBytes.length, clipSec * 1000);
    } catch (e) {
      recordLastVideoError(e, 'trim');
      lastError = e;
    }

    // كله فشل: فشل واضح قابل لإعادة المحاولة — مفيش رفع أصلي
    // ولا HEVC بصمت أبدًا. السبب الأصلي محفوظ في آخر خطأ مسجل.
    const cause =
      lastError instanceof Error ? lastError.message.slice(0, 200) : String(lastError);
    throw new Error(`${VIDEO_TRANSCODE_FAILED}:${cause}`);
  } catch (e) {
    recordLastVideoError(e, stage);
    throw e instanceof Error ? e : new Error(VIDEO_TRANSCODE_FAILED);
  } finally {
    deleteQuiet(copiedUri);
    for (const u of intermediates) deleteQuiet(u);
    // التجهيز خلص — المعاينات ترجع تشتغل زي ما كانت
    releaseVideoPreviews();
  }
}
