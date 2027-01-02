import { Image } from 'expo-image';
import { getFastString, setFastString } from '../fastStorage';
import { blurhashStorageKey, isValidBlurhash } from './blurhashCore';

export { blurhashStorageKey, isValidBlurhash } from './blurhashCore';

// BlurHash placeholder خفيف: بيتولّد من نسخة الصورة اللي في كاش
// expo-image على الجهاز بعد أول تحميل (getCachePathAsync)، فمفيش
// تحميل شبكة إضافي ولا ضغط على السيرفر. بيتخزن في MMKV بمفتاح
// مشتق من مسار الوسائط الثابت، فالمرة الجاية الصورة تفتح على
// نسخة ضبابية ملونة بدل فراغ. أي فشل = لا placeholder، بلا أخطاء.

const memory = new Map<string, string>();
const inflight = new Map<string, Promise<string | null>>();
const MAX_MEMORY = 300;

export function cachedBlurhash(mediaKey: string | undefined): string | undefined {
  if (!mediaKey) return undefined;
  const key = blurhashStorageKey(mediaKey);
  const hit = memory.get(key);
  if (hit) return hit;
  const stored = getFastString(key);
  if (isValidBlurhash(stored)) {
    memory.set(key, stored);
    return stored;
  }
  return undefined;
}

function remember(key: string, value: string) {
  if (memory.size >= MAX_MEMORY) {
    const first = memory.keys().next().value;
    if (first) memory.delete(first);
  }
  memory.set(key, value);
  setFastString(key, value);
}

/**
 * توليد BlurHash من كاش الصورة المحلي بعد تحميلها. بيتنده من
 * onLoad بس، وبيتشارك الطلب الواحد لو اتنده كذا مرة لنفس الصورة.
 */
export function ensureBlurhash(
  mediaKey: string | undefined,
): Promise<string | null> {
  if (!mediaKey) return Promise.resolve(null);
  const existing = cachedBlurhash(mediaKey);
  if (existing) return Promise.resolve(existing);
  const key = blurhashStorageKey(mediaKey);
  const pending = inflight.get(key);
  if (pending) return pending;
  const job = (async (): Promise<string | null> => {
    try {
      const cachePath = await Image.getCachePathAsync(mediaKey);
      if (!cachePath) return null;
      const hash = await Image.generateBlurhashAsync(cachePath, [4, 3]);
      if (!isValidBlurhash(hash)) return null;
      remember(key, hash);
      return hash;
    } catch {
      return null;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, job);
  return job;
}
