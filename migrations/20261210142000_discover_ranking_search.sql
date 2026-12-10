-- DARKLINK — item 16 (batch 2026-12-09): Discover redesign, server half
-- 2026-12-10 — discover_profiles gains followers_count, mutual_friends_count
-- (vs auth.uid()) and mutual_friend_avatars; ranking is followers-first with
-- 0-follower accounts shuffled server-side, seeded by user + date (stable
-- within the day, safe for pagination). Plus RPC search_posts_media for the
-- content tabs («منشورات» / «صور وفيديوهات»).
--
-- App contract: query discover_profiles WITHOUT your own .order() (the view
-- carries the ranking), or call get_discover_profiles(p_limit, p_offset)
-- which returns the same rows in ranked order as jsonb.

create or replace view public.discover_profiles as
select
    p.id,
    case
        when p.identity_mode = 'public' and p.share_info
        then coalesce(p.display_name, p.anonymous_alias)
        else p.anonymous_alias
    end as shown_name,
    case
        when p.identity_mode = 'public' and p.share_info then p.username
        else null
    end as username,
    case when p.share_photo then p.avatar_url else null end as avatar_url,
    case when p.share_info then p.bio else null end as bio,
    p.identity_mode,
    case when p.share_info then p.interests else '{}'::text[] end as interests,
    case when p.show_last_seen then p.last_seen_at else null end as last_seen_at,
    p.created_at,
    p.public_code,
    (select count(*) from public.follows f where f.following_id = p.id)
        as followers_count,
    -- mutual friends = users who are mutual follows with BOTH me and p.
    (select count(*) from public.profiles u
      where exists (select 1 from public.follows
                     where follower_id = auth.uid() and following_id = u.id)
        and exists (select 1 from public.follows
                     where follower_id = u.id and following_id = auth.uid())
        and exists (select 1 from public.follows
                     where follower_id = p.id and following_id = u.id)
        and exists (select 1 from public.follows
                     where follower_id = u.id and following_id = p.id))
        as mutual_friends_count,
    (select coalesce(array_agg(u.avatar_url), '{}'::text[])
       from (select u.avatar_url from public.profiles u
              where u.avatar_url is not null and u.share_photo
                and exists (select 1 from public.follows
                             where follower_id = auth.uid() and following_id = u.id)
                and exists (select 1 from public.follows
                             where follower_id = u.id and following_id = auth.uid())
                and exists (select 1 from public.follows
                             where follower_id = p.id and following_id = u.id)
                and exists (select 1 from public.follows
                             where follower_id = u.id and following_id = p.id)
              order by u.created_at
              limit 5) u)
        as mutual_friend_avatars
  from public.profiles p
 where p.discoverable
   and p.identity_mode = 'public'
   and p.id <> auth.uid()
   and not exists (
     select 1 from public.blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = p.id)
         or (b.blocker_id = p.id and b.blocked_id = auth.uid()))
 order by
   followers_count desc,
   -- seeded shuffle, stable within the day; decides the order inside the
   -- 0-follower group (all tied at 0) and breaks ties above it.
   md5(auth.uid()::text || current_date::text || p.id::text);

-- Ranked, paginated read of discover_profiles (same columns, ranked order).
create or replace function public.get_discover_profiles(
    p_limit int default 20,
    p_offset int default 0)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb)
      into out
      from (
        select *
          from public.discover_profiles
         order by
           followers_count desc,
           md5(auth.uid()::text || current_date::text || id::text)
         limit greatest(1, least(50, p_limit))
        offset greatest(0, p_offset)
      ) r;
    return out;
end $$;

grant execute on function public.get_discover_profiles(int, int) to authenticated;

-- Content search for the Discover content tabs: posts matching p_q in body.
-- p_media_only = true restricts to posts with media («صور وفيديوهات»).
-- Returns post rows (id, author id/name/avatar, body, media, created_at,
-- counts). Score is NOT returned. Empty/short query returns [].
create or replace function public.search_posts_media(
    p_q text,
    p_limit int default 20,
    p_media_only boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    actor uuid;
    out jsonb;
    q text;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    q := btrim(coalesce(p_q, ''));
    if q = '' then return '[]'::jsonb; end if;
    select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb)
      into out
      from (
        select
            p.id,
            p.author_id,
            coalesce(p.shown_name,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            coalesce(p.author_avatar_url,
              case when pr.share_photo then pr.avatar_url else null end) as avatar_url,
            p.body,
            p.media_path,
            p.media_type,
            p.created_at,
            (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
            (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
            (select count(*) from public.post_reposts rp where rp.post_id = p.id) as reposts_count,
            exists (select 1 from public.post_likes l
                     where l.post_id = p.id and l.user_id = actor) as liked_by_me
          from public.posts p
          join public.profiles pr on pr.id = p.author_id
         where not p.is_hidden
           and not public.is_blocked_pair(me, public.owner_of(p.author_id))
           and strpos(lower(p.body), lower(q)) > 0
           and (not p_media_only or p.media_path is not null)
         order by p.created_at desc
         limit greatest(1, least(50, p_limit))
      ) r;
    return out;
end $$;

grant execute on function public.search_posts_media(text, int, boolean) to authenticated;
