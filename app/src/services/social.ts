import { supabase } from '../lib/supabase';
import type { FollowUser, PublicProfile } from '../lib/types';

const PAGE = 20;

/** الكود العام للحساب: حروف-أرقام (A-1، B-27، AB-3…) — غير حساس لحالة الأحرف */
export const PUBLIC_CODE_RE = /^[A-Za-z]+-\d+$/;

export function isPublicCode(v: string): boolean {
  return PUBLIC_CODE_RE.test(v.trim());
}

/** صفحة من نتائج الاكتشاف — تأتي من View آمنة لا تعرض بيانات حقيقية */
export async function fetchDiscover(
  page: number,
  search: string,
  interest?: string | null,
): Promise<PublicProfile[]> {
  let q = supabase
    .from('discover_profiles')
    .select('*')
    .order('created_at', { ascending: false })
    .range(page * PAGE, page * PAGE + PAGE - 1);
  const s = search.trim();
  if (s) {
    // نص البحث ما يتحقنش خام في فلتر PostgREST: فاصلة/قوس في الاسم
    // كانوا بيكسروا الفلتر ويرجعوا «لا نتائج» بصمت. القيمة بتتقتبس
    // وبتتهرب علامات الاقتباس والشرطة المائلة و% و_ بتاعة ilike.
    const esc = s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[%_]/g, '\\$&');
    q = q.or(`shown_name.ilike."%${esc}%",username.ilike."%${esc}%"`);
  }
  if (interest) q = q.contains('interests', [interest]);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as PublicProfile[];
}

/** ملف آمن لمستخدم واحد عبر RPC — يعمل بالمعرف حتى لو غير قابل للاكتشاف.
 *  يقبل الـ UUID أو الكود العام (A-1…) — الكود بيتطبيع لحروف كبيرة. */
export async function fetchPublicProfile(userId: string): Promise<PublicProfile | null> {
  const key = userId.trim();
  if (isPublicCode(key)) {
    const { data, error } = await supabase.rpc('get_public_profile_by_code', {
      p_code: key.toUpperCase(),
    });
    if (error) throw error;
    if (!data) return null;
    return data as PublicProfile;
  }
  const { data, error } = await supabase.rpc('get_public_profile', { target: key });
  if (error) throw error;
  if (!data) return null;
  return data as PublicProfile;
}

/** تعيين قائمة الأصدقاء المقربين كاملة (ستوري close_friends).
 *  القائمة الحالية بتيجي في profile.close_friends. */
export async function setCloseFriends(ids: string[]): Promise<boolean> {
  const { data, error } = await supabase.rpc('set_close_friends', {
    p_ids: [...new Set(ids)],
  });
  if (error) return false;
  // غياب تأكيد صريح من الخادم = فشل، مش نجاح وهمي
  return (data as { ok?: boolean } | null)?.ok === true;
}

export async function blockUser(myId: string, otherId: string): Promise<boolean> {
  const { error } = await supabase
    .from('blocks')
    .insert({ blocker_id: myId, blocked_id: otherId });
  return !error;
}

export async function unblockUser(myId: string, otherId: string): Promise<boolean> {
  const { error } = await supabase
    .from('blocks')
    .delete()
    .eq('blocker_id', myId)
    .eq('blocked_id', otherId);
  return !error;
}

export async function isBlockedByMe(myId: string, otherId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('blocks')
    .select('blocker_id')
    .eq('blocker_id', myId)
    .eq('blocked_id', otherId)
    .maybeSingle();
  if (error) throw error;
  return !!data;
}

export async function fetchBlockedUsers(myId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('blocks')
    .select('blocked_id')
    .eq('blocker_id', myId)
    .limit(1000);
  if (error) throw error;
  return (data ?? []).map((r) => r.blocked_id as string);
}

export async function reportUser(
  reporterId: string,
  reportedUserId: string,
  reason: string,
  messageId?: string,
  /** النص المفكوك للرسالة المُبلَّغ عنها — بيتبعت بس بموافقة صريحة
   *  من المستخدم في واجهة الإبلاغ (من غيره الإدارة مش هتقدر
   *  تراجع رسالة مشفرة). */
  content?: string | null,
): Promise<boolean> {
  const { error } = await supabase.from('reports').insert({
    reporter_id: reporterId,
    reported_user_id: reportedUserId,
    reason,
    message_id: messageId ?? null,
    content: content ?? null,
  });
  return !error;
}

/** أصدقاء مشتركون لقائمة أشخاص في طلب واحد على الخادم بدل طلب
 *  لكل شخص. فشل الجلب بيرجع خريطة فاضية والقائمة بتفضل شغالة. */
export async function fetchMutuals(
  ids: string[],
): Promise<Record<string, { mutuals: FollowUser[]; total: number; iFollow: boolean }>> {
  if (!ids.length) return {};
  const { data, error } = await supabase.rpc('get_mutuals', { p_ids: ids.slice(0, 50) });
  if (error || !Array.isArray(data)) return {};
  const out: Record<string, { mutuals: FollowUser[]; total: number; iFollow: boolean }> = {};
  for (const row of data as {
    user_id: string;
    i_follow: boolean;
    total: number;
    mutuals: FollowUser[];
  }[]) {
    out[row.user_id] = {
      mutuals: row.mutuals ?? [],
      total: row.total ?? 0,
      iFollow: !!row.i_follow,
    };
  }
  return out;
}
