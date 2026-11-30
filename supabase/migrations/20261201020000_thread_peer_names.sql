-- 20261201020000_thread_peer_names.sql
-- ITEM 1 (follow-up): let the client freeze a display name to a conversation's
-- scope. get_public_profile only returned shown_name, computed from the other
-- party's CURRENT identity_mode — so in an anonymous thread, if the other
-- party later switched to public, their public name would show (the exact
-- retroactive-rename bug the scope feature exists to fix).
-- This exposes the two name parts so shownNameOf(profile, scope) can compute
-- the frozen name. NO new exposure:
--  * anonymous_alias is the public anonymous handle (already shown everywhere).
--  * display_name uses the SAME gate as shown_name (public + share_info),
--    so an anonymous user's real name stays hidden.
-- get_public_profile_by_code delegates to get_public_profile, so it picks
-- the new fields up automatically. Body otherwise identical to the
-- 20261128170000 definition.

create or replace function public.get_public_profile(target uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.profiles%rowtype;
begin
    select * into p from public.profiles where id = target;
    if not found then return null; end if;
    if exists (select 1 from public.blocks b
               where (b.blocker_id = auth.uid() and b.blocked_id = target)
                  or (b.blocker_id = target and b.blocked_id = auth.uid())) then
        return null;
    end if;
    return jsonb_build_object(
        'id', p.id,
        'shown_name', case when p.identity_mode = 'public' and p.share_info
                           then coalesce(p.display_name, p.anonymous_alias)
                           else p.anonymous_alias end,
        'display_name', case when p.identity_mode = 'public' and p.share_info
                             then p.display_name else null end,
        'anonymous_alias', p.anonymous_alias,
        'username', case when p.identity_mode = 'public' and p.share_info
                         then p.username else null end,
        'avatar_url', case when p.share_photo then p.avatar_url else null end,
        'bio', case when p.share_info then p.bio else null end,
        'identity_mode', p.identity_mode,
        'is_vip', p.is_vip,
        'interests', case when p.share_info then p.interests else '{}'::text[] end,
        'last_seen_at', case when p.show_last_seen then p.last_seen_at else null end,
        'public_id', p.public_id,
        'public_code', p.public_code,
        'created_at', p.created_at,
        'followers_count', (select count(*) from public.follows where following_id = target),
        'following_count', (select count(*) from public.follows where follower_id = target),
        'follows_me', exists (select 1 from public.follows
                               where follower_id = target and following_id = auth.uid()));
end $$;
