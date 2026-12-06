import { supabase } from '../lib/supabase';

// ---------------- المستوى ----------------
// (باقي الاقتصاد اتشال 2026-12-06 بموافقة أليكس؛ الجداول
// والـ RPCs بتاعتها اتحذفت من القاعدة.)

export interface MyLevel {
  xp: number;
  level: number;
  next_at: number | null;
}

export async function fetchMyLevel(): Promise<MyLevel | null> {
  const { data, error } = await supabase.rpc('my_level');
  if (error || !data) return null;
  return data as MyLevel;
}

export async function fetchUserLevel(userId: string): Promise<number | null> {
  const { data, error } = await supabase.rpc('user_level_public', {
    p_user: userId,
  });
  if (error || data == null) return null;
  return data as number;
}
