-- DARKLINK — item 23 (batch 2026-12-09): follow button on profile pages
-- 2026-12-10 — get_public_profile gains 'i_follow' (whether auth.uid()
-- follows the profile user). Everything else is byte-identical to the live
-- function; only the new key is added.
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
      'is_shadow', false,
      'shown_name', case when p.identity_mode = 'public' and p.share_info
                         then coalesce(p.display_name, p.anonymous_alias)
                         else p.anonymous_alias end,
      'display_name', case when p.identity_mode = 'public' and p.share_info
                           then p.display_name else null end,
      'anonymous_alias', p.anonymous_alias,
      'username', case when p.identity_mode = 'public' and p.share_info
                       then p.username else null end,
      'avatar_url', case when p.identity_mode = 'public' and p.share_photo
                         then p.avatar_url else null end,
      'bio', case when p.identity_mode = 'public' and p.share_info
                  then p.bio else null end,
      'identity_mode', p.identity_mode,
      'interests', case when p.identity_mode = 'public' and p.share_info
                        then p.interests else '{}'::text[] end,
      'last_seen_at', case when p.identity_mode = 'public' and p.show_last_seen
                           then p.last_seen_at else null end,
      'public_id', p.public_id,
      'public_code', p.public_code,
      'created_at', p.created_at,
      'followers_count', (select count(*) from public.follows where following_id = target),
      'following_count', (select count(*) from public.follows where follower_id = target),
      'follows_me', exists (select 1 from public.follows
                             where follower_id = target and following_id = auth.uid()),
      'i_follow', exists (select 1 from public.follows
                           where follower_id = auth.uid() and following_id = target),
      'is_team', (p.email like '%+team%'));
end
$$;
