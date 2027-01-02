import { supabase } from '../lib/supabase';
import { compressImage } from '../lib/media/compressImage';
import { IMAGE_SIZES } from '../lib/media/imageSizes';
import {
  imageContentTypeFromUri,
  imageExtensionFromUri,
} from '../lib/media/imageFormat';

import { readLocalFileBytes } from '../lib/media/localFile';
import { resolveMediaUrl, uploadMediaWithProgress } from '../lib/media/mediaStorage';
import { registerSignedUrlClearer, setCapped } from '../lib/media/signedUrlCache';
import type { Profile } from '../lib/types';
import { PUBLIC_CODE_RE } from './social';

export async function fetchMyProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();
  if (error) {
    // PGRST116 = مفيش صف (مش فشل شبكة) — غيره بيرمي عشان
    // المستدعي ما يمسحش ملف معروض بقيمة null صالحة.
    if ((error as { code?: string }).code === 'PGRST116') return null;
    throw error;
  }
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
      // «مأخوذ» بس لو القيد معروف بالاسم — أي تعارض تاني خطأ عام،
      // وفشل الشبكة عمره ما بيبقى 23505 أصلًا.
      if (msg.includes('display_name')) {
        return { ok: false, taken: true, takenField: 'display_name' };
      }
      if (msg.includes('username')) {
        return { ok: false, taken: true, takenField: 'username' };
      }
      return { ok: false };
    }
    const msg = (error as { message?: string }).message ?? '';
    if (msg.includes('birthdate_change_limit')) {
      return { ok: false, reason: 'birthdate_change_limit' };
    }
    return { ok: false };
  }
  return { ok: true };
}

/** مرات تغيير تاريخ الميلاد الباقية (الخادم، migration 20261217192000):
 *  أول ضبط حر ولا يستهلك، الحفظ من غير تغيير لا يستهلك، وبعد تغيير
 *  واحد إجمالًا بيقفل. بيرجع ١ أو ٠؛ فشل الجلب بيرمي الخطأ
 *  والمستدعي يسيب القيمة القديمة (الخادم هو الحكم عند الحفظ). */
export async function fetchBirthdateChangesLeft(): Promise<number | null> {
  const { data, error } = await supabase.rpc('birthdate_changes_left');
  if (error) throw error;
  if (typeof data !== 'number') return null;
  return data;
}

/** هل الاسم المعروض متاح؟ (غير اسم المستخدم نفسه — الـ RPC بيستثنيه) */
export async function isDisplayNameAvailable(name: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('is_display_name_available', {
    p_name: name.trim(),
  });
  // فشل الجلب مش «الاسم متاخد» — بيرمي والمستدعي يعرض خطأ شبكة
  if (error) throw error;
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

export async function uploadAvatar(
  userId: string,
  localUri: string,
  onProgress?: (ratio: number) => void,
): Promise<string | null> {
  // الصورة الرمزية: أطول ضلع 768 @ 90% WebP — والضغط بيرجع الأصلي لو فشل.
  const uri = await compressImage(localUri, IMAGE_SIZES.avatar);
  const path = `${userId}/avatar.${imageExtensionFromUri(uri)}`;
  // بايتات حقيقية — fetch().blob() بيرجع الملف المحلي كنص (نفس مشكلة
  // صور البوستات) فالرفع كان ممكن يحفظ نص بدل JPEG.
  const bytes = await readLocalFileBytes(uri);
  // رفع جديد → B2 (بيرجع المسار ببادئة b2/) — الـ PUT بيكتب فوق
  // الأفاتار القديم زي upsert.
  const stored = await uploadMediaWithProgress('avatars', path, bytes, imageContentTypeFromUri(uri), { onProgress });
  if (!stored) return null;
  // رفع صورة جديدة لا يغيّر share_photo — اختيار المشاركة بتاع
  // المستخدم يفضل زي ما هو (مبيتفرضش عليه المشاركة).
  const upd = await updateMyProfile(userId, { avatar_url: stored });
  return upd.ok ? stored : null;
}

const signedCache = new Map<string, { url: string; at: number }>();
registerSignedUrlClearer(() => signedCache.clear());

/** رابط موقّع لعرض صورة من bucket خاص — يُخزّن مؤقتًا 50 دقيقة */
export async function avatarSignedUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('http')) return path;
  const hit = signedCache.get(path);
  if (hit && Date.now() - hit.at < 50 * 60 * 1000) return hit.url;
  // B2 للجديد (بادئة b2/) وSupabase للقديم — نفس الكاش.
  const url = await resolveMediaUrl('avatars', path);
  if (!url) return null;
  setCapped(signedCache, path, { url, at: Date.now() });
  return url;
}
