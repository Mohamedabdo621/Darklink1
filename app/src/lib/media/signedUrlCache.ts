/** مسجّلات كاش روابط موقّعة — كل خدمة بتسجّل مسحّها هنا عشان
 *  أي مسح عام للكاش يفضّيها من غير استيراد دائري. */
const signedUrlClearers = new Set<() => void>();

export function registerSignedUrlClearer(fn: () => void): () => void {
  signedUrlClearers.add(fn);
  return () => {
    signedUrlClearers.delete(fn);
  };
}

export function clearSignedUrlCaches(): void {
  for (const fn of signedUrlClearers) {
    try {
      fn();
    } catch {
      // مسح كاش فشل — مش حاجب.
    }
  }
}

/** سقف افتراضي لخرائط الروابط الموقّعة في الذاكرة — من غيره كل
 *  صورة اتشافت في الجلسة بتفضل مدخلًا للأبد والخريطة بتنمو بلا حد. */
export const SIGNED_URL_CACHE_CAP = 300;

/**
 * كتابة بسقف وإخلاء الأقدم (LRU بترتيب الإدخال): إعادة كتابة مفتاح
 * موجود بتجدّد مكانه، وتجاوز السقف بيطرد أقدم مدخل. الروابط الموقّعة
 * صلاحيتها ساعة أصلًا، فإخلاء الأقدم مبيخسرش حاجة صالحة غالبًا.
 */
export function setCapped<K, V>(
  map: Map<K, V>,
  key: K,
  value: V,
  cap: number = SIGNED_URL_CACHE_CAP,
): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > cap) {
    const oldest = map.keys().next().value as K;
    map.delete(oldest);
  }
}
