import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * كاش أولي لتبويبات التطبيق (cache-first):
 * كل تبويب بيحفظ آخر بيانات ناجحة على الجهاز، فأول فتحة بعد التشغيل
 * تعرض البيانات المحفوظة فورًا (من غير هياكل/صفحة فاضية)، وبعدها
 * التحديث بييجي في الخلفية بصمت. المفاتيح فيها معرّف المستخدم عشان
 * بيانات حساب متتسربش لحساب تاني بعد تبديل الحساب.
 *
 * ملحوظة صريحة: أول فتحة بعد التثبيت لسه بتحمّل مرة واحدة من الشبكة
 * (مفيش كاش أصلًا). والروابط الموقّعة المحفوظة صلاحيتها ساعة — لو
 * انتهت، الصورة بتقع على بديل الحرف الأول وبييجي رابط جديد مع
 * التحديث الخلفي.
 */

/** أقل مدة بين تحديثين من الشبكة لنفس التبويب (إلا لو تحديث مقصود). */
export const TAB_CACHE_TTL_MS = 60_000;

export type TabCacheEntry<T> = { data: T; savedAt: number };

export async function readTabCache<T>(key: string): Promise<TabCacheEntry<T> | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TabCacheEntry<T>;
    if (!parsed || typeof parsed.savedAt !== 'number' || !('data' in parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function writeTabCache(key: string, data: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify({ data, savedAt: Date.now() }));
  } catch {
    // الكاش تحسين سرعة بس — فشله مبيوقفش أي حاجة
  }
}

/** الكاش المحفوظ لسه طازج؟ (بيتستخدم لخنق إعادة الجلب من الشبكة) */
export function isCacheFresh(savedAt: number | null, ttlMs = TAB_CACHE_TTL_MS): boolean {
  return savedAt !== null && Date.now() - savedAt < ttlMs;
}

/** مسح كل مفاتيح كاش التبويبات اللي بتبدأ ببادئة معينة — لتبديل
 *  الهوية: كاش شاتات الهوية القديمة مينفعش يظهر للهوية الجديدة. */
export async function clearTabCachePrefix(prefix: string): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const hit = keys.filter((k) => k.startsWith(prefix));
    if (hit.length) await AsyncStorage.multiRemove(hit);
  } catch {
    // الكاش تحسين سرعة بس — فشله مبيوقفش أي حاجة
  }
}
