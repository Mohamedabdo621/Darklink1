import { supabase } from '../lib/supabase';

// ---------------- الإنجازات ----------------
// ملاحظة: معظم مفاتيح الإنجازات مشتقة من الاقتصاد (هدايا/جواهر/VIP/يومي)؛
// المفتاح الوحيد الخالي من الجواهر هو social_5. هذا الملف ينقل الواجهة
// كما هي دون تغيير سلوك؛ قرار بقاء/إزالة الإنجازات يأتي في مرحلة لاحقة.

export const ACHIEVEMENT_KEYS = [
  'first_gift_sent',
  'first_gift_received',
  'gifts_10',
  'vip_member',
  'streak_7',
  'gems_1000',
  'social_5',
] as const;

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
