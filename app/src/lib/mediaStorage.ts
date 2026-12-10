import { createUploadTask, FileSystemUploadType } from 'expo-file-system/legacy';
import { supabase } from './supabase';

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

/** طلب رابط موقّع من media-sign — بيرجع null لو مفيش صلاحية أو فشل الطلب. */
async function signMedia(
  op: 'put' | 'get' | 'delete',
  bucket: MediaBucket,
  path: string,
  contentType?: string,
): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke('media-sign', {
    body: { op, bucket, path, contentType: contentType ?? undefined },
  });
  if (error || !data?.url) return null;
  return data.url as string;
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
  const url = await signMedia('put', bucket, path, contentType);
  if (!url) return null;
  try {
    const res = await fetch(url, {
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
    return `${B2_PREFIX}${path}`;
  } catch {
    return null;
  }
}

/**
 * رفع ملف محلي (file:// URI) إلى B2 مع تقدّم — بند 10.
 * ملحوظة SDK 58: دوال expo-file-system من المسار الرئيسي بترمي
 * خطأ في التشغيل (deprecated/thrown)؛ الرفع هنا من
 * `expo-file-system/legacy` (createUploadTask مع كولباك تقدّم).
 * بيرجع المسار المخزّن (`b2/...`) أو null لو فشل.
 */
export async function uploadMediaFile(
  bucket: MediaBucket,
  path: string,
  localUri: string,
  contentType: string,
  onProgress?: (fraction: number) => void,
): Promise<string | null> {
  const url = await signMedia('put', bucket, path, contentType);
  if (!url) return null;
  try {
    const task = createUploadTask(
      url,
      localUri,
      {
        httpMethod: 'PUT',
        uploadType: FileSystemUploadType.BINARY_CONTENT, // الملف نفسه هو جسم الطلب
        headers: {
          'Content-Type': contentType,
          'x-amz-content-sha256': 'UNSIGNED-PAYLOAD',
        },
      },
      (progress) => {
        if (onProgress && progress.totalBytesExpectedToSend > 0) {
          onProgress(
            Math.min(
              1,
              progress.totalBytesSent / progress.totalBytesExpectedToSend,
            ),
          );
        }
      },
    );
    const res = await task.uploadAsync();
    if (!res || res.status < 200 || res.status >= 300) return null;
    return `${B2_PREFIX}${path}`;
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
    const url = await signMedia('delete', bucket, path.slice(B2_PREFIX.length));
    if (url) {
      try {
        await fetch(url, { method: 'DELETE' });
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
 * Supabase الموقّع زي قبل كده. الروابط المطلقة (http) بتتعدّى زي ما هي.
 */
export async function resolveMediaUrl(
  bucket: MediaBucket,
  path: string | null | undefined,
): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('http')) return path;
  if (isB2Path(path)) {
    return await signMedia('get', bucket, path.slice(B2_PREFIX.length));
  }
  const { data } = await supabase.storage.from(bucket).createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}
