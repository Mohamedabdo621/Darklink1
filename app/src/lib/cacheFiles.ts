import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';

/**
 * ملفات منزّلة في مجلد كاش التطبيق (Paths.cache) ببادئة اسم معروفة:
 * فويس منزّل للتشغيل (voice-*) وملف مرة-واحدة المؤقت (viewonce-*).
 * دي بايتات محتوى حساب بعينه، فليها سقف/انتهاء عند الإنشاء وبتتمسح
 * كلها عند خروج/انتهاء/تبديل الحساب (lib/accountCleanup) — ما تفضلش
 * على الجهاز لحساب تاني. على الويب مفيش مجلد كاش ملفات أصلًا.
 */

/** بادئتا ملفات المحتوى المنزّل — مصدر واحد للي بينشئها
 *  (lib/voiceUri، شاشة الشات) ولمسح الخروج (lib/accountCleanup). */
export const VOICE_CACHE_PREFIX = 'voice-';
export const VIEW_ONCE_CACHE_PREFIX = 'viewonce-';
/** وسائط سيجنال المفكوكة محليًا (signal-media-*) */
export const SIGNAL_MEDIA_CACHE_PREFIX = 'signal-media-';

interface CacheFileEntry {
  file: File;
  name: string;
  size: number;
  /** آخر تعديل (ms) — null لو المنصة معرفتش تقراه */
  lastModified: number | null;
}

function baseName(uri: string): string {
  const raw = uri.split('/').pop() ?? '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function listCacheFiles(prefixes: string[]): CacheFileEntry[] {
  if (Platform.OS === 'web') return [];
  const out: CacheFileEntry[] = [];
  try {
    for (const entry of Paths.cache.list()) {
      if (!(entry instanceof File)) continue;
      const name = baseName(entry.uri);
      if (!prefixes.some((p) => name.startsWith(p))) continue;
      let lastModified: number | null = null;
      try {
        lastModified = entry.lastModified;
      } catch {
        // وقت غير مقروء — يتعامل كجديد في الانتهاء، والسقف بيحكمه
      }
      out.push({ file: entry, name, size: entry.size ?? 0, lastModified });
    }
  } catch {
    // مجلد الكاش مش متاح — المسح/التقليم تحسين، مش حاجب لأي حاجة
  }
  return out;
}

function deleteEntry(e: CacheFileEntry): void {
  try {
    e.file.delete();
  } catch {
    // ملف مشغول/متمسح — كمّل
  }
}

/** مسح كل ملفات الكاش بالبادئات دي — عند خروج/انتهاء/تبديل الحساب. */
export function deleteCacheFilesWithPrefixes(prefixes: string[]): void {
  for (const e of listCacheFiles(prefixes)) deleteEntry(e);
}

/**
 * تقليم ملفات بادئة واحدة لسقف عدد/حجم وانتهاء عمر — يُستدعى عند
 * إنشاء ملف جديد منها، فالكاش عمره ما ينمو بلا حد ولا يفضل محتوى
 * قديم على الجهاز. الأقدم يطرد الأول، وkeepUri (الملف اللي لسه
 * اتعمل/بيتعرض) ما يتمسش أبدًا في التقليم ده حتى لو لوحده فوق
 * سقف الحجم.
 */
export function pruneCacheFiles(
  prefix: string,
  opts: {
    maxFiles: number;
    maxBytes: number;
    maxAgeMs: number;
    keepUri?: string | null;
  },
): void {
  const now = Date.now();
  const entries = listCacheFiles([prefix]);
  // منتهي العمر يتمسح الأول (غير المحمي) — حتى لو تحت السقف
  const alive: CacheFileEntry[] = [];
  for (const e of entries) {
    const expired =
      e.lastModified !== null && now - e.lastModified > opts.maxAgeMs;
    if (expired && e.file.uri !== opts.keepUri) deleteEntry(e);
    else alive.push(e);
  }
  // الأحدث أولًا؛ اللي فوق سقف العدد/الحجم (الأقدم) يتمسح
  alive.sort((a, b) => (b.lastModified ?? now) - (a.lastModified ?? now));
  let total = 0;
  alive.forEach((e, i) => {
    total += e.size;
    const over = i >= opts.maxFiles || total > opts.maxBytes;
    if (over && e.file.uri !== opts.keepUri) deleteEntry(e);
  });
}

/** الملف ده عدّى عمر الانتهاء؟ وقت غير مقروء = مش منتهي (ما نكسرش
 *  تشغيل شغال عشان معلومة ناقصة — التقليم عند الإنشاء بيحكمه). */
export function isCacheFileExpired(file: File, maxAgeMs: number): boolean {
  try {
    const t = file.lastModified;
    return t !== null && Date.now() - t > maxAgeMs;
  } catch {
    return false;
  }
}
