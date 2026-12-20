import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import { mediaSignedUrl } from '../services/chat';

/** اسم ملف الكاش لرسالة صوتية — مفتاحه الـ bucket + مسار التخزين
 *  (مش الرابط الموقّع، لأنه بينتهي). مثال:
 *  voice-notes/conv/u1/123.m4a ← voice-voice-notes-conv-u1-123.m4a */
function cacheFileFor(bucket: string, mediaPath: string): File {
  const safe = `${bucket}/${mediaPath}`
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 120);
  return new File(Paths.cache, `voice-${safe}`);
}

/** مصدر صوت جاهز للتشغيل: ملف محلي في كاش التطبيق لو موجود، وإلا
 *  نزّل الرابط الموقّع مرة واحدة لـ Paths.cache وأعد استخدامه بعدها.
 *  الرابط نفسه بينتهي (ساعة) فمش بيتخزن — اللي بيتخزن بايتات الملف
 *  بس. لو التنزيل فشل بنرجع للبث من الرابط مباشرة، ولو مفيش رابط
 *  أصلًا بنرجع null. بيستخدمه VoiceBubble والمشغّل المشترك (عشان
 *  الفويس اللي بعده في السلسلة يتحمّل حتى لو فقاعته مش معروضة). */
export async function resolveVoiceUri(
  bucket: 'voice-notes' | 'post-media',
  mediaPath: string | null,
): Promise<string | null> {
  if (!mediaPath) return null;
  try {
    if (Platform.OS !== 'web') {
      const cached = cacheFileFor(bucket, mediaPath);
      if (cached.exists && cached.size > 0) return cached.uri;
    }
    const signed = await mediaSignedUrl(bucket, mediaPath);
    if (!signed) return null;
    if (Platform.OS === 'web') return signed;
    try {
      const dest = cacheFileFor(bucket, mediaPath);
      const downloaded = await File.downloadFileAsync(signed, dest, {
        idempotent: true,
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
