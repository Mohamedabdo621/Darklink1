// البند 106 — ملاحظات زي انستجرام: ملاحظة قصيرة (60 حرف) فوق الصورة
// في صف الستوري، بتختفي بعد 24 ساعة؛ ملاحظة نشطة واحدة لكل مستخدم؛
// الرؤية للمتابِعين بس (RLS) + صاحب الملاحظة نفسه.
import { supabase } from '../lib/supabase';

export interface ProfileNote {
  id: string;
  user_id: string;
  text: string;
  created_at: string;
  expires_at: string;
}

export const NOTE_MAX_CHARS = 60;
const NOTE_TTL_MS = 24 * 60 * 60 * 1000;

const COLS = 'id, user_id, text, created_at, expires_at';

/** ملاحظات نشطة لمجموعة مستخدمين — RLS بيفلتر لوحده للي مسموح
 *  أشوفهم (متابِعين + أنا)؛ والفلتر هنا للمنتهية بس. */
export async function fetchNotesForUsers(
  userIds: string[],
): Promise<ProfileNote[]> {
  if (!userIds.length) return [];
  const { data, error } = await supabase
    .from('profile_notes')
    .select(COLS)
    .in('user_id', userIds)
    .gt('expires_at', new Date().toISOString());
  if (error || !data) return [];
  return data as ProfileNote[];
}

/** إنشاء/تحديث ملاحظتي — صف واحد لكل مستخدم (unique على user_id)،
 *  والانتهاء بيتجدّد 24 ساعة من الكتابة. */
export async function upsertMyNote(
  userId: string,
  text: string,
): Promise<ProfileNote | null> {
  const trimmed = text.trim().slice(0, NOTE_MAX_CHARS);
  if (!trimmed) return null;
  const now = new Date();
  const { data, error } = await supabase
    .from('profile_notes')
    .upsert(
      {
        user_id: userId,
        text: trimmed,
        created_at: now.toISOString(),
        expires_at: new Date(now.getTime() + NOTE_TTL_MS).toISOString(),
      },
      { onConflict: 'user_id' },
    )
    .select(COLS)
    .single();
  if (error || !data) return null;
  return data as ProfileNote;
}

export async function deleteMyNote(userId: string): Promise<boolean> {
  const { error } = await supabase
    .from('profile_notes')
    .delete()
    .eq('user_id', userId);
  return !error;
}
