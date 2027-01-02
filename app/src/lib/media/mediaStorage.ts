import { supabase } from '../supabase';
import {
  registerSignedUrlClearer,
  setCapped,
} from './signedUrlCache';

/**
 * تخزين الوسائط — Supabase Storage للملفات القديمة، وBackblaze B2 للجديدة.
 *
 * السبب: مساحة Supabase المجانية 1GB بس؛ B2 بيدّي 10GB مجانًا من غير كارت.
 * المسارات الجديدة بتتخزن في قاعدة البيانات ببادئة `b2/` (مثلًا
 * `b2/<uid>/123.jpg`)، والـ bucket المنطقي (post-media, avatars, ...)
 * بيتعرف من مكان الاستدعاء زي قبل كده — مفيش أي تغيير في الـ schema.
 * الملفات القديمة (من غير البادئة) بتفضل في Supabase وبتشتغل زي ما هي.
 *
 * الرفع/العرض بيعدّي على Edge Function `media-sign` اللي بتوقّع روابط
 * S3 (SigV4) — مفاتيح B2 عمرها ما بتدخل التطبيق.
 */
export const B2_PREFIX = 'b2/';

export function isB2Path(path: string | null | undefined): boolean {
  return !!path && path.startsWith(B2_PREFIX);
}

type MediaBucket =
  | 'avatars'
  | 'post-media'
  | 'stories'
  | 'chat-media'
  | 'voice-notes';

/** طلب رابط موقّع من media-sign — بيرجع null لو مفيش صلاحية أو فشل الطلب.
 *  الرفع (put) لازم يعلن sizeBytes: الدالة المنشورة بترفض الرفع من غيره
 *  (400 size required) وبتوقّع content-length بنفس الرقم، وبترجع مسارًا
 *  عشوائيًا من الخادم في `path` — هو ده اللي يتخزن، مش المسار المطلوب. */
async function signMedia(
  op: 'put' | 'get' | 'delete',
  bucket: MediaBucket,
  path: string,
  contentType?: string,
  sizeBytes?: number,
): Promise<{ url: string; path: string } | null> {
  const { data, error } = await supabase.functions.invoke('media-sign', {
    body: {
      op,
      bucket,
      path,
      contentType: contentType ?? undefined,
      sizeBytes: sizeBytes ?? undefined,
    },
  });
  if (error || !data?.url) return null;
  return {
    url: data.url as string,
    // دالة قديمة من غير مسار مرجع: المسار المطلوب هو الفعلي.
    path: typeof data.path === 'string' && data.path ? data.path : path,
  };
}

/**
 * رفع ملف جديد إلى B2 — بيرجع المسار المخزّن (`b2/...`) أو null لو فشل.
 * الـ PUT في B2 بيكتب فوق المفتاح الموجود أصلًا، فإعادة الرفع (الأفاتار)
 * بتشتغل زي upsert من غير أي شغل إضافي.
 */
export async function uploadMedia(
  bucket: MediaBucket,
  path: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<string | null> {
  const signed = await signMedia('put', bucket, path, contentType, bytes.length);
  if (!signed) return null;
  try {
    const res = await fetch(signed.url, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
      },
      // الـ fetch في React Native بيقبل Uint8Array كجسم — مكتبة supabase-js
      // نفسها بتبعتها كده في الرفع؛ أنواع DOM هنا مش بتسردها فالـ cast لازم.
      body: bytes as unknown as BodyInit,
    });
    if (!res.ok) return null;
    return `${B2_PREFIX}${signed.path}`;
  } catch {
    return null;
  }
}

/** مسح ملف — B2 لو ببادئة `b2/`، وإلا Supabase Storage زي قبل كده. */
export async function deleteMedia(
  bucket: MediaBucket,
  path: string | null | undefined,
): Promise<void> {
  if (!path) return;
  if (isB2Path(path)) {
    const signed = await signMedia('delete', bucket, path.slice(B2_PREFIX.length));
    if (signed) {
      try {
        await fetch(signed.url, { method: 'DELETE' });
      } catch {
        // المسح best-effort — ملف يتيم أحسن من فشل العملية كلها
      }
    }
    return;
  }
  try {
    await supabase.storage.from(bucket).remove([path]);
  } catch {
    // نفس المبدأ: فشل المسح مبيفشلش العملية
  }
}

/**
 * رابط عرض لملف — B2 (رابط موقّع ساعة) لو ببادئة `b2/`، وإلا رابط
 * Supabase الموقّع. الطلبات المتزامنة لنفس المسار بتتشارك،
 * وطلبات نفس الـ bucket في نافذة قصيرة بتتجمع دفعة واحدة:
 * B2 عبر media-sign {op:'get_batch', bucket, paths} المتوقع يرجع
 * {urls:{path:url}} أو {results:[{path,url}]}، وSupabase عبر
 * createSignedUrls. لو الدفعة مش مدعومة بنقع على الفردي مرة
 * ونعلّمها غير مدعومة للجلسة بدل تكرار الفشل.
 */
const resolveCache = new Map<string, { url: string; at: number }>();
const resolveInflight = new Map<string, Promise<string | null>>();
registerSignedUrlClearer(() => {
  resolveCache.clear();
  resolveInflight.clear();
});
let batchUnsupported = false;

interface PendingGet {
  bucket: MediaBucket;
  path: string;
  resolvers: ((url: string | null) => void)[];
}
const pendingGets = new Map<string, PendingGet>();
let pendingTimer: ReturnType<typeof setTimeout> | null = null;

async function flushPendingGets(): Promise<void> {
  pendingTimer = null;
  const batch = [...pendingGets.values()];
  pendingGets.clear();
  const byBucket = new Map<MediaBucket, PendingGet[]>();
  for (const item of batch) {
    const arr = byBucket.get(item.bucket) ?? [];
    arr.push(item);
    byBucket.set(item.bucket, arr);
  }
  await Promise.all(
    [...byBucket.entries()].map(async ([bucket, items]) => {
      const finish = (item: PendingGet, url: string | null) => {
        if (url) {
          setCapped(
            resolveCache,
            `${bucket}:${item.path}`,
            { url, at: Date.now() },
            500,
          );
        }
        item.resolvers.forEach((resolve) => resolve(url));
      };
      const b2Items = items.filter((i) => isB2Path(i.path));
      const plainItems = items.filter((i) => !isB2Path(i.path));
      await Promise.all([
        (async () => {
          if (!b2Items.length) return;
          if (!batchUnsupported && b2Items.length > 1) {
            try {
              const paths = b2Items.map((i) => i.path.slice(B2_PREFIX.length));
              const { data, error } = await supabase.functions.invoke(
                'media-sign',
                { body: { op: 'get_batch', bucket, paths } },
              );
              const urls =
                data && typeof data === 'object'
                  ? ((data as { urls?: Record<string, string> }).urls ?? null)
                  : null;
              const results =
                data && typeof data === 'object'
                  ? ((data as { results?: { path: string; url: string }[] })
                      .results ?? null)
                  : null;
              if (!error && (urls || results)) {
                const byPath = new Map<string, string>();
                if (urls) {
                  for (const [path, url] of Object.entries(urls)) {
                    byPath.set(path, url);
                  }
                }
                if (results) {
                  for (const r of results) byPath.set(r.path, r.url);
                }
                for (const item of b2Items) {
                  finish(
                    item,
                    byPath.get(item.path.slice(B2_PREFIX.length)) ??
                      byPath.get(item.path) ??
                      null,
                  );
                }
                return;
              }
              batchUnsupported = true;
            } catch {
              batchUnsupported = true;
            }
          }
          await Promise.all(
            b2Items.map(async (item) => {
              try {
                const signed = await signMedia(
                  'get',
                  bucket,
                  item.path.slice(B2_PREFIX.length),
                );
                finish(item, signed?.url ?? null);
              } catch {
                finish(item, null);
              }
            }),
          );
        })(),
        (async () => {
          if (!plainItems.length) return;
          try {
            const { data, error } = await supabase.storage
              .from(bucket)
              .createSignedUrls(
                plainItems.map((i) => i.path),
                3600,
              );
            if (!error && Array.isArray(data)) {
              const byPath = new Map(
                data.map((r) => [r.path, r.signedUrl] as const),
              );
              for (const item of plainItems) {
                finish(item, byPath.get(item.path) ?? null);
              }
              return;
            }
          } catch {
            // نكمل فردي
          }
          await Promise.all(
            plainItems.map(async (item) => {
              try {
                const { data } = await supabase.storage
                  .from(bucket)
                  .createSignedUrl(item.path, 3600);
                finish(item, data?.signedUrl ?? null);
              } catch {
                finish(item, null);
              }
            }),
          );
        })(),
      ]);
    }),
  );
}

export function resolveMediaUrl(
  bucket: MediaBucket,
  path: string | null | undefined,
): Promise<string | null> {
  if (!path) return Promise.resolve(null);
  if (path.startsWith('http')) return Promise.resolve(path);
  const key = `${bucket}:${path}`;
  const hit = resolveCache.get(key);
  if (hit && Date.now() - hit.at < 50 * 60 * 1000) {
    return Promise.resolve(hit.url);
  }
  const inflight = resolveInflight.get(key);
  if (inflight) return inflight;
  const run = new Promise<string | null>((resolve) => {
    const existing = pendingGets.get(key);
    if (existing) {
      existing.resolvers.push(resolve);
    } else {
      pendingGets.set(key, { bucket, path, resolvers: [resolve] });
    }
    if (!pendingTimer) {
      pendingTimer = setTimeout(() => void flushPendingGets(), 16);
    }
  });
  resolveInflight.set(key, run);
  void run.finally(() => {
    if (resolveInflight.get(key) === run) resolveInflight.delete(key);
  });
  return run;
}

/**
 * رفع مع تقدم حي وإلغاء — XMLHttpRequest لأن fetch مفيهوش تقدم رفع.
 * onProgress نسبة 0..1، وregisterAbort بيستلم دالة إلغاء الرفع الحالي.
 * بيرجع المسار المخزّن أو null (فشل أو إلغاء).
 */
export async function uploadMediaWithProgress(
  bucket: MediaBucket,
  path: string,
  bytes: Uint8Array,
  contentType: string,
  opts?: {
    onProgress?: (ratio: number) => void;
    registerAbort?: (abort: () => void) => void;
  },
): Promise<string | null> {
  const signed = await signMedia('put', bucket, path, contentType, bytes.length);
  if (!signed) return null;
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    opts?.registerAbort?.(() => xhr.abort());
    xhr.open('PUT', signed.url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.setRequestHeader('x-amz-content-sha256', 'UNSIGNED-PAYLOAD');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) opts?.onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () =>
      resolve(xhr.status >= 200 && xhr.status < 300 ? `${B2_PREFIX}${signed.path}` : null);
    xhr.onerror = () => resolve(null);
    xhr.onabort = () => resolve(null);
    xhr.send(bytes as unknown as XMLHttpRequestBodyInit);
  });
}
