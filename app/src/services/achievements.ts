import { supabase } from '../lib/supabase';

// ---------------- الإنجازات ----------------
// بعد الإزالة (2026-12-06): المفتاح الوحيد الباقي هو social_5 —
// الـ RPC المعاد كتابته check_achievements مبقاش يرجّع غيره.

export const ACHIEVEMENT_KEYS = ['social_5'] as const;

export async function fetchMyAchievements(myId: string): Promise<string[]> {
  const { data } = await supabase
    .from('achievements')
    .select('key')
    .eq('user_id', myId);
  return (data ?? []).map((r) => (r as { key: string }).key);
}

/** يفحص الإنجازات ويرجع الجديدة التي فُتحت الآن فقط */
export async function checkAchievements(): Promise<string[]> {
  const { data, error } = await supabase.rpc('check_achievements');
  if (error || !data) return [];
  return (data as { key: string }[]).map((r) => r.key);
}
