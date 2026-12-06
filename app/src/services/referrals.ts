import { supabase } from '../lib/supabase';

// ---------------- الدعوات (الهوية — الكود والربط والعد) ----------------
// ملاحظة: مكافأة الجواهر للإحالة تُمنح من الخادم داخل bind_referral؛
// هذه الدوال هنا هي واجهة الهوية فقط، وتبقى بعد إزالة الاقتصاد.

export async function fetchMyReferralCode(): Promise<string> {
  const { data } = await supabase.rpc('my_referral_code');
  return (data as string) ?? '';
}

export async function bindReferral(
  code: string,
): Promise<{ ok: boolean; reason?: string }> {
  const { data, error } = await supabase.rpc('bind_referral', { p_code: code });
  if (error) return { ok: false, reason: 'error' };
  return data as { ok: boolean; reason?: string };
}

export async function fetchMyReferralCount(myId: string): Promise<number> {
  const { count } = await supabase
    .from('referrals')
    .select('referred_id', { count: 'exact', head: true })
    .eq('referrer_id', myId);
  return count ?? 0;
}
