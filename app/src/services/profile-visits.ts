import { supabase } from '../lib/supabase';
import type { PublicProfile } from '../lib/types';
import { fetchPublicProfile } from './social';

// ---------------- زوار البروفايل ----------------

export async function recordProfileVisit(profileId: string): Promise<void> {
  await supabase.rpc('record_profile_visit', { p_profile: profileId });
}

export interface VisitRow {
  visitor: PublicProfile;
  visited_at: string;
}

export async function fetchMyVisitors(myId: string): Promise<VisitRow[]> {
  const { data, error } = await supabase
    .from('profile_visits')
    .select('visitor_id, visited_at')
    .eq('profile_id', myId)
    .order('visited_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  // البروفايلات بالتوازي بدل صف صف — الترتيب محفوظ، وفشل أي
  // جلب بيرمي (مش قائمة ناقصة صامتة) فالمستدعي يعرض خطأ صادق.
  const rows = (data ?? []) as { visitor_id: string; visited_at: string }[];
  const profiles = await Promise.all(
    rows.map((r) => fetchPublicProfile(r.visitor_id)),
  );
  const out: VisitRow[] = [];
  rows.forEach((r, i) => {
    const p = profiles[i];
    if (p) out.push({ visitor: p, visited_at: r.visited_at });
  });
  return out;
}
