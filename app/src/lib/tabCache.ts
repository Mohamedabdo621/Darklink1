import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * كاش أولي لتبويبات التطبيق (cache-first):
 * كل تبويب بيحفظ آخر بيانات ناجحة على الجهاز، فأول فتحة بعد التشغيل
 * تعرض البيانات المحفوظة فورًا (من غير هياكل/صفحة فاضية)، وبعدها
 * التحديث بييجي في الخلفية بصمت. المفاتيح فيها معرّف المستخدم عشان
 * بيانات حساب متتسربش لحساب تاني بعد تبديل الحساب.
 *
 * ملحوظة صريحة: أول فتحة بعد التثبيت لسه بتحمّل مرة واحدة من الشبكة
 * (مفيش كاش أصلًا). الروابط الموقّعة صلاحيتها ساعة، فأي كاش أقدم من
 * 45 دقيقة بتتشال منه الروابط الموقّعة عند القراءة ولا تُعرض أبدًا؛
 * التحديث الخلفي بيجيب روابط جديدة، ومكوّن Avatar بيجدّد عند الفشل.
 */

/** أقل مدة بين تحديثين من الشبكة لنفس التبويب (إلا لو تحديث مقصود). */
export const TAB_CACHE_TTL_MS = 60_000;

export type TabCacheEntry<T> = { data: T; savedAt: number };

const SIGNED_URL_MAX_AGE_MS = 45 * 60 * 1000;
const SIGNED_RE = /[?&](token|X-Amz-Signature|Signature)=/i;

/** إزالة الروابط الموقّعة القديمة من بيانات الكاش قبل عرضها. */
function scrubSignedUrls(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.startsWith('http') && SIGNED_RE.test(value) ? null : value;
  }
  if (Array.isArray(value)) return value.map(scrubSignedUrls);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = scrubSignedUrls(v);
    }
    return out;
  }
  return value;
}

export async function readTabCache<T>(key: string): Promise<TabCacheEntry<T> | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TabCacheEntry<T>;
    if (!parsed || typeof parsed.savedAt !== 'number' || !('data' in parsed)) return null;
    if (Date.now() - parsed.savedAt > SIGNED_URL_MAX_AGE_MS) {
      parsed.data = scrubSignedUrls(parsed.data) as T;
    }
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
