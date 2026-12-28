import { supabase } from '../lib/supabase';

// ---------------- المستوى ----------------

export interface MyLevel {
  xp: number;
  level: number;
  next_at: number | null;
}

export async function fetchMyLevel(): Promise<MyLevel | null> {
  const { data, error } = await supabase.rpc('my_level');
  if (error) throw error;
  if (!data) return null;
  return data as MyLevel;
}

export async function fetchUserLevel(userId: string): Promise<number | null> {
  const { data, error } = await supabase.rpc('user_level_public', {
    p_user: userId,
  });
  if (error) throw error;
  if (data == null) return null;
  return data as number;
}
