import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import { mediaSignedUrl, resolveEncryptedMediaUri } from '../../services/chat';
import {
  VOICE_CACHE_PREFIX,
  isCacheFileExpired,
  pruneCacheFiles,
} from '../media/cacheFiles';

/** سقف كاش الفويس المنزّل وانتهاؤه: بايتات محادثات حساب بعينه،
 *  فما تتراكمش بلا حد ولا تفضل على الجهاز أسابيع. التقليم بيحصل
 *  عند إنشاء ملف جديد، والمنتهي ما يتشغّلش من الكاش أصلًا. */
const VOICE_CACHE_MAX_FILES = 80;
const VOICE_CACHE_MAX_BYTES = 64 * 1024 * 1024;
const VOICE_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/** اسم ملف الكاش لرسالة صوتية — مفتاحه الـ bucket + مسار التخزين
 *  (مش الرابط الموقّع، لأنه بينتهي). مثال:
 *  voice-notes/conv/u1/123.m4a ← voice-voice-notes-conv-u1-123.m4a */
function cacheFileFor(bucket: string, mediaPath: string): File {
  const safe = `${bucket}/${mediaPath}`
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 120);
  return new File(Paths.cache, `${VOICE_CACHE_PREFIX}${safe}`);
}

/** مصدر صوت جاهز للتشغيل: ملف محلي في كاش التطبيق لو موجود ومش
 *  منتهي، وإلا نزّل الرابط الموقّع مرة واحدة لـ Paths.cache وأعد
 *  استخدامه بعدها. الرابط نفسه بينتهي (ساعة) فمش بيتخزن — اللي
 *  بيتخزن بايتات الملف بس، بسقف/انتهاء (أعلاه) ومسح كامل عند
 *  خروج/انتهاء/تبديل الحساب. لو التنزيل فشل بنرجع للبث من الرابط
 *  مباشرة، ولو مفيش رابط أصلًا بنرجع null. بيستخدمه VoiceBubble
 *  والمشغّل المشترك (عشان الفويس اللي بعده في السلسلة يتحمّل حتى
 *  لو فقاعته مش معروضة). */
export async function resolveVoiceUri(
  bucket: 'voice-notes' | 'post-media',
  mediaPath: string | null,
  encrypted?: { accountId: string; clientId: string } | null,
): Promise<string | null> {
  if (!mediaPath) return null;
  // فويس مشفر: الفك محليًا بمفتاح الظرف، عمر المقفول ما يشتغل
  if (encrypted) {
    return resolveEncryptedMediaUri(encrypted.accountId, {
      client_id: encrypted.clientId,
      media_path: mediaPath,
      type: 'voice',
      enc_version: 3,
    });
  }
  try {
    if (Platform.OS !== 'web') {
      const cached = cacheFileFor(bucket, mediaPath);
      if (cached.exists && cached.size > 0) {
        if (!isCacheFileExpired(cached, VOICE_CACHE_MAX_AGE_MS)) {
          return cached.uri;
        }
        // منتهي: امسحه ونزّل من جديد بدل تشغيل بايتات قديمة
        try {
          cached.delete();
        } catch {
          // كمّل — التنزيل idempotent بيكتب فوقه
        }
      }
    }
    const signed = await mediaSignedUrl(bucket, mediaPath);
    if (!signed) return null;
    if (Platform.OS === 'web') return signed;
    try {
      const dest = cacheFileFor(bucket, mediaPath);
      const downloaded = await File.downloadFileAsync(signed, dest, {
        idempotent: true,
      });
      // إنشاء ملف جديد = وقت التقليم لسقف العدد/الحجم/العمر
      pruneCacheFiles(VOICE_CACHE_PREFIX, {
        maxFiles: VOICE_CACHE_MAX_FILES,
        maxBytes: VOICE_CACHE_MAX_BYTES,
        maxAgeMs: VOICE_CACHE_MAX_AGE_MS,
        keepUri: downloaded.uri,
      });
      return downloaded.uri;
    } catch {
      // تنزيل جزئي/تالف على أندرويد ممكن يفضل في مكانه — امسحه عشان
      // المحاولة الجاية تنزّل من جديد بدل ما تشغّل ملف بايظ
      try {
        cacheFileFor(bucket, mediaPath).delete();
      } catch {
        // التجاهل آمن — البث من الرابط هو البديل
      }
      return signed;
    }
  } catch {
    return null;
  }
}
