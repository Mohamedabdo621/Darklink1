import { supabase } from '../lib/supabase';
import { compressImage } from '../lib/compressImage';
import { readLocalFileBytes } from '../lib/localFile';
import { resolveMediaUrl, uploadMedia } from '../lib/mediaStorage';
import { registerSignedUrlClearer } from '../lib/signedUrlCache';
import type { Profile } from '../lib/types';
import { PUBLIC_CODE_RE } from './social';

export async function fetchMyProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();
  if (error) return null;
  return data as Profile;
}

/** جلب الملف مع التمييز بين "مفيش صف" و"الجلب فشل" (شبكة/قاعدة).
 *  PGRST116 = مفيش صف مطابق — مش فشل، فـ error=false.
 *  أي خطأ تاني = فشل جلب، والمتصل لازم يعرض شاشة إعادة محاولة
 *  بدل ما يحوّل المستخدم لصفحة إكمال البيانات. */
export async function fetchMyProfileResult(
  userId: string,
): Promise<{ profile: Profile | null; error: boolean }> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();
  if (error) {
    if ((error as { code?: string }).code === 'PGRST116') {
      return { profile: null, error: false };
    }
    return { profile: null, error: true };
  }
  return { profile: data as Profile, error: false };
}

/** تحديث حقول محددة فقط — تغيير حقل لا يمس أي إعداد خصوصية آخر.
 *  لو فشل بسبب قيد تميّز (23505) بيرجع الحقل المتعارض: الاسم المعروض
 *  (profiles_display_name_lower_uidx) أو اليوزر (profiles_username_key). */
export async function updateMyProfile(
  userId: string,
  fields: Partial<Profile>,
): Promise<{ ok: boolean; taken?: boolean; takenField?: 'display_name' | 'username'; reason?: string }> {
  const { error } = await supabase
    .from('profiles')
    .update(fields)
    .eq('id', userId);
  if (error) {
    if (error.code === '23505') {
      const msg = (error as { message?: string }).message ?? '';
      return {
        ok: false,
        taken: true,
        takenField: msg.includes('display_name') ? 'display_name' : 'username',
      };
    }
    const msg = (error as { message?: string }).message ?? '';
    if (msg.includes('birthdate_change_limit')) {
      return { ok: false, reason: 'birthdate_change_limit' };
    }
    return { ok: false };
  }
  return { ok: true };
}

/** هل الاسم المعروض متاح؟ (غير اسم المستخدم نفسه — الـ RPC بيستثنيه) */
export async function isDisplayNameAvailable(name: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('is_display_name_available', {
    p_name: name.trim(),
  });
  if (error) return false;
  return data === true;
}

/** اقتراحات بديلة متاحة (الاسم + رقم) — بيتحقق من كل اقتراح قبل عرضه */
export async function suggestDisplayNames(name: string): Promise<string[]> {
  const base = name.trim().slice(0, 27);
  if (!base) return [];
  const out: string[] = [];
  for (let tries = 0; tries < 8 && out.length < 3; tries += 1) {
    const n = 100 + Math.floor(Math.random() * 900);
    const cand = tries % 2 === 0 ? `${base}${n}` : `${base}_${n}`;
    if (out.includes(cand)) continue;
    if (await isDisplayNameAvailable(cand)) out.push(cand);
  }
  return out;
}

export type DisplayNameCheck =
  | { ok: true }
  | { ok: false; reason: 'pattern' | 'taken'; suggestions?: string[] };

/** تحقق كامل من الاسم المعروض قبل الحفظ:
 *  - الاسم زي ما هو (من غير تغيير) مقبول دايمًا.
 *  - اسم على شكل كود (A-1…) مرفوض إلا لو هو كود المستخدم نفسه.
 *  - الاسم المتاخد مرفوض مع اقتراحات بديلة (اسم+رقم). */
export async function validateDisplayName(
  name: string,
  own: { displayName?: string | null; publicCode?: string | null },
): Promise<DisplayNameCheck> {
  const trimmed = name.trim();
  if (!trimmed) return { ok: true };
  if (own.displayName && trimmed.toLowerCase() === own.displayName.toLowerCase()) {
    return { ok: true };
  }
  if (
    PUBLIC_CODE_RE.test(trimmed) &&
    (!own.publicCode || trimmed.toLowerCase() !== own.publicCode.toLowerCase())
  ) {
    return { ok: false, reason: 'pattern' };
  }
  if (!(await isDisplayNameAvailable(trimmed))) {
    return {
      ok: false,
      reason: 'taken',
      suggestions: await suggestDisplayNames(trimmed),
    };
  }
  return { ok: true };
}

/** حقول الخصوصية القابلة للتحديث واحدًا واحدًا من الإعدادات.
 *  القيم: boolean للمفاتيح، ونص للجمهور/الاكتشاف
 *  (discoverability: all|direct|none، last_seen_audience: all|friends|none،
 *  online_audience: same|all). close_friends بتتحدث بـ setCloseFriends. */
export type PrivacySettingField =
  | 'discoverable'
  | 'share_photo'
  | 'share_info'
  | 'show_last_seen'
  | 'is_private'
  | 'discoverability'
  | 'last_seen_audience'
  | 'online_audience'
  | 'read_receipts'
  | 'show_visitors';

/** تحديث إعداد خصوصية واحد فقط في كل مرة */
export async function updatePrivacySetting(
  userId: string,
  field: PrivacySettingField,
  value: string | boolean,
): Promise<boolean> {
  const { error } = await supabase
    .from('profiles')
    .update({ [field]: value })
    .eq('id', userId);
  return !error;
}

export async function uploadAvatar(userId: string, localUri: string): Promise<string | null> {
  const path = `${userId}/avatar.jpg`;
  // الصورة الرمزية: أطول ضلع 512 @ 75% — والضغط بيرجع الأصلي لو فشل.
  const uri = await compressImage(localUri, { maxSide: 512, quality: 0.75 });
  // بايتات حقيقية — fetch().blob() بيرجع الملف المحلي كنص (نفس مشكلة
  // صور البوستات) فالرفع كان ممكن يحفظ نص بدل JPEG.
  const bytes = await readLocalFileBytes(uri);
  // رفع جديد → B2 (بيرجع المسار ببادئة b2/) — الـ PUT بيكتب فوق
  // الأفاتار القديم زي upsert.
  const stored = await uploadMedia('avatars', path, bytes, 'image/jpeg');
  if (!stored) return null;
  // نفس المسار بيُكتب فوقه: أي رابط/كاش قديم لازم يتنسي فورًا
  // وإلا الصورة الجديدة ما تظهرش لحد ما الكاش ينتهي.
  invalidateAvatarUrl(stored);
  invalidateAvatarUrl(path);
  // رفع صورة جديدة لا يغيّر share_photo — اختيار المشاركة بتاع
  // المستخدم يفضل زي ما هو (مبيتفرضش عليه المشاركة).
  const upd = await updateMyProfile(userId, { avatar_url: stored });
  return upd.ok ? stored : null;
}

const signedCache = new Map<string, { url: string; at: number }>();
/** رابط موقّع → مساره، عشان مكوّن Avatar يقدر يجدّد الرابط عند فشل
 *  التحميل (انتهاء صلاحية) بدل ما يفضل على دائرة الحرف. */
const pathBySignedUrl = new Map<string, string>();
const signInFlight = new Map<string, Promise<string | null>>();
registerSignedUrlClearer(() => {
  signedCache.clear();
  pathBySignedUrl.clear();
});

/** نسيان كاش مسار صورة (بعد رفع صورة جديدة فوق نفس المسار مثلًا). */
export function invalidateAvatarUrl(path: string | null | undefined): void {
  if (!path) return;
  const hit = signedCache.get(path);
  if (hit) pathBySignedUrl.delete(hit.url);
  signedCache.delete(path);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** رابط موقّع لعرض صورة من bucket خاص — يُخزّن مؤقتًا 45 دقيقة
 *  (أقل من صلاحية الرابط ساعة، فمفيش رابط منتهي بيطلع من الكاش)،
 *  مع إعادة محاولة تلقائية عند فشل التوقيع ودمج الطلبات المتزامنة. */
export async function avatarSignedUrl(
  path: string | null,
  opts?: { force?: boolean },
): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('http')) return path;
  if (!opts?.force) {
    const hit = signedCache.get(path);
    if (hit && Date.now() - hit.at < 45 * 60 * 1000) return hit.url;
    const pending = signInFlight.get(path);
    if (pending) return pending;
  }
  const task = (async (): Promise<string | null> => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const url = await resolveMediaUrl('avatars', path);
        if (url) {
          const old = signedCache.get(path);
          if (old && old.url !== url) pathBySignedUrl.delete(old.url);
          signedCache.set(path, { url, at: Date.now() });
          pathBySignedUrl.set(url, path);
          return url;
        }
      } catch {
        // إعادة محاولة تحت
      }
      if (attempt < 2) await sleep(350 * (attempt + 1));
    }
    return null;
  })();
  signInFlight.set(path, task);
  try {
    return await task;
  } finally {
    if (signInFlight.get(path) === task) signInFlight.delete(path);
  }
}

/** تجديد رابط صورة فشل تحميله: يمسح الكاش ويوقّع رابطًا جديدًا فورًا. */
export async function refreshAvatarSignedUrl(
  failedUrl: string | null | undefined,
): Promise<string | null> {
  if (!failedUrl) return null;
  const path = pathBySignedUrl.get(failedUrl);
  if (!path) return null;
  invalidateAvatarUrl(path);
  return avatarSignedUrl(path, { force: true });
}
