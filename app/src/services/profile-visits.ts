import { supabase } from '../lib/supabase';
import type { PublicProfile } from '../lib/types';
import { fetchGhostVisitorDisplay } from './profile';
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
  const { data } = await supabase
    .from('profile_visits')
    .select('visitor_id, visited_at')
    .eq('profile_id', myId)
    .order('visited_at', { ascending: false })
    .limit(50);
  const out: VisitRow[] = [];
  for (const r of (data ?? []) as { visitor_id: string; visited_at: string }[]) {
    const p = await fetchPublicProfile(r.visitor_id);
    if (p) {
      out.push({ visitor: p, visited_at: r.visited_at });
      continue;
    }
    // زائر شبح: الـ id ده ghost_id مش ملف — الاسم من ghost_visitor_display.
    const g = await fetchGhostVisitorDisplay(r.visitor_id);
    if (g) {
      out.push({
        visitor: {
          id: r.visitor_id,
          shown_name: g.ghost_alias,
          username: null,
          avatar_url: null,
          bio: null,
          identity_mode: 'ghost',
          is_vip: false,
          created_at: '',
        },
        visited_at: r.visited_at,
      });
    }
  }
  return out;
}
