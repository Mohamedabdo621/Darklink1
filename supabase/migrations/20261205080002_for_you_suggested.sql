-- ============================================================
-- DARKLINK — Phase 2 backend: For You feed + Suggested People (2026-12-05)
--
-- 1) get_timeline gains p_filter = 'following' (posts from followed
--    users only) — a one-branch extension of the existing function,
--    chosen over a new RPC so the Following tab keeps the exact
--    get_timeline row shape, pagination and filters the client
--    already renders.
-- 2) get_timeline_for_you(p_before, p_limit): same row shape as
--    get_timeline (no score field is ever returned — the trending
--    score stays internal, per the existing rule). Ranking:
--      score = (reposts*3 + comments*2 + likes*1 + saves*1)
--              * power(0.5, age_hours / half_life_hours)
--              * 1.5 if the caller follows the author, else 1.0
--    with weights + half-life read from app_config (defaults 3/2/1/1
--    and 12h, same as get_timeline/get_trending). Window: last 7
--    days; the caller's own posts are excluded (discovery feed).
--    Pagination is the same created_at cursor as get_timeline:
--    best-effort on a ranked feed — later pages may skip an older
--    high-score post; the client refreshes from the top.
-- 3) get_suggested_people(p_limit): candidates from three sources,
--    best reason kept per user, ordered by signal strength:
--      a) followers-of-followers (reason 'mutual', mutual_count =
--         how many people the caller follows also follow them),
--      b) shared interests (reason 'interests', mutual_count =
--         number of shared interest tags),
--      c) authors of top-trending posts in the last 24h
--         (reason 'trending').
--    Excludes: self, already-followed, blocked pairs, suspended
--    users, non-discoverable profiles. Identity follows
--    get_public_profile (anonymous → alias only, no photo/username).
--
-- Prerequisite (verified 2026-12-05): fresh backup at
--   ~/workspace/goals/darklink-social-app/hidden_files/weekly-backups/2026-12-05/
--   (44 tables, 1,257 rows, 38 storage objects).
-- Rollback: drop get_timeline_for_you + get_suggested_people, and
--   restore the previous get_timeline body (20261128160000).
-- ============================================================

-- ---------- 1) get_timeline + 'following' filter ----------
-- (Whole body re-created, identical to 20261128160000 except the one
--  added WHEN branch for 'following'.)
create or replace function public.get_timeline(
    p_before timestamptz default null,
    p_limit int default 20,
    p_filter text default 'all',
    p_tag text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    out jsonb;
    w_repost numeric;
    w_comment numeric;
    w_like numeric;
    w_save numeric;
    w_half_life numeric;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select coalesce((select value::numeric from public.app_config where key = 'trending_repost_weight'), 3),
           coalesce((select value::numeric from public.app_config where key = 'trending_comment_weight'), 2),
           coalesce((select value::numeric from public.app_config where key = 'trending_like_weight'), 1),
           coalesce((select value::numeric from public.app_config where key = 'trending_save_weight'), 1),
           coalesce((select value::numeric from public.app_config where key = 'trending_half_life_hours'), 12)
      into w_repost, w_comment, w_like, w_save, w_half_life;
    select coalesce(jsonb_agg(row_to_json(r)
      order by (case when p_filter = 'trending' then
                   (r.reposts_count * w_repost + r.comments_count * w_comment
                    + r.likes_count * w_like
                    + (select count(*) from public.saved_posts s where s.post_id = r.id) * w_save)
                   * power(0.5, extract(epoch from (now() - r.created_at)) / 3600 / w_half_life)
                 end) desc nulls last,
               (case when p_filter = 'mine' then r.is_pinned end) desc nulls last,
               r.created_at desc), '[]'::jsonb)
      into out
      from (
        select
            p.id, p.author_id, p.body, p.media_path, p.media_type,
            p.voice_duration, p.repost_of, p.is_pinned, p.poll,
            p.created_at,
            (p.edited_at is not null) as edited,
            case when pr.identity_mode = 'public' and pr.share_info
                      and pr.display_name is not null
                 then pr.display_name else pr.anonymous_alias end as shown_name,
            case when pr.identity_mode = 'public' then pr.username else null end as username,
            case when pr.share_photo then pr.avatar_url else null end as avatar_url,
            pr.is_vip,
            (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
            (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
            (select count(*) from public.post_reposts rp where rp.post_id = p.id) as reposts_count,
            exists (select 1 from public.post_likes l
                     where l.post_id = p.id and l.user_id = me) as liked_by_me,
            exists (select 1 from public.post_reposts rp
                     where rp.post_id = p.id and rp.user_id = me) as reposted_by_me,
            exists (select 1 from public.saved_posts s
                     where s.post_id = p.id and s.user_id = me) as saved_by_me,
            exists (select 1 from public.follows f
                     where f.follower_id = me and f.following_id = p.author_id) as following_author,
            exists (select 1 from public.follows f
                     where f.follower_id = p.author_id and f.following_id = me) as follows_me,
            -- الاستطلاع: عدد الأصوات لكل خيار + صوتي
            (select coalesce(jsonb_agg(v.cnt order by v.idx), '[]'::jsonb)
               from (select o.idx, count(pv.user_id) as cnt
                       from generate_series(0, jsonb_array_length(p.poll -> 'options') - 1) o(idx)
                       left join public.poll_votes pv
                         on pv.post_id = p.id and pv.option_index = o.idx
                      group by o.idx) v) as poll_votes,
            (select option_index from public.poll_votes
              where post_id = p.id and user_id = me) as my_vote,
            -- البوست الأصلي في حالة إعادة النشر
            op.body as repost_body,
            op.media_path as repost_media_path,
            op.media_type as repost_media_type,
            op.created_at as repost_created_at,
            case when opr.identity_mode = 'public' and opr.share_info
                      and opr.display_name is not null
                 then opr.display_name else opr.anonymous_alias end as repost_author_name
          from public.posts p
          join public.profiles pr on pr.id = p.author_id
          left join public.posts op on op.id = p.repost_of
          left join public.profiles opr on opr.id = op.author_id
         where not p.is_hidden
           and not public.is_blocked_pair(me, p.author_id)
           and (p_before is null or p.created_at < p_before)
           and (case
                  when p_filter = 'friends' then p.author_id in (
                    select following_id from public.follows where follower_id = me)
                  when p_filter = 'following' then p.author_id in (
                    select following_id from public.follows where follower_id = me)
                  when p_filter = 'saved' then exists (
                    select 1 from public.saved_posts s
                     where s.post_id = p.id and s.user_id = me)
                  when p_filter = 'mine' then p.author_id = me
                  when p_filter = 'tag' and p_tag is not null then
                    strpos(lower(p.body), lower('#' || p_tag)) > 0
                  else true
                end)
         order by
           case when p_filter = 'trending' then
             ((select count(*) from public.post_reposts rp where rp.post_id = p.id) * w_repost
              + (select count(*) from public.post_comments c where c.post_id = p.id) * w_comment
              + (select count(*) from public.post_likes l where l.post_id = p.id) * w_like
              + (select count(*) from public.saved_posts s where s.post_id = p.id) * w_save)
             * power(0.5, extract(epoch from (now() - p.created_at)) / 3600 / w_half_life)
           else null end desc nulls last,
           case when p_filter = 'mine' then p.is_pinned end desc nulls last,
           p.created_at desc
         limit greatest(1, least(50, p_limit))
      ) r;
    return out;
end $$;

-- ---------- 2) For You feed ----------
-- Same row shape as get_timeline. The internal ranking score
-- (_score) and the saves count used to compute it are stripped from
-- the output with the `-` operator — they never reach the client.
create or replace function public.get_timeline_for_you(
    p_before timestamptz default null,
    p_limit int default 20)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    out jsonb;
    w_repost numeric;
    w_comment numeric;
    w_like numeric;
    w_save numeric;
    w_half_life numeric;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select coalesce((select value::numeric from public.app_config where key = 'trending_repost_weight'), 3),
           coalesce((select value::numeric from public.app_config where key = 'trending_comment_weight'), 2),
           coalesce((select value::numeric from public.app_config where key = 'trending_like_weight'), 1),
           coalesce((select value::numeric from public.app_config where key = 'trending_save_weight'), 1),
           coalesce((select value::numeric from public.app_config where key = 'trending_half_life_hours'), 12)
      into w_repost, w_comment, w_like, w_save, w_half_life;
    select coalesce(
        jsonb_agg(to_jsonb(r) - '_score' - 'saves_count'
                  order by r._score desc, r.created_at desc),
        '[]'::jsonb)
      into out
      from (
        select s.*,
               ((s.reposts_count * w_repost + s.comments_count * w_comment
                 + s.likes_count * w_like + s.saves_count * w_save)
                * power(0.5, extract(epoch from (now() - s.created_at)) / 3600 / w_half_life)
                * case when s.following_author then 1.5 else 1.0 end) as _score
          from (
            select
                p.id, p.author_id, p.body, p.media_path, p.media_type,
                p.voice_duration, p.repost_of, p.is_pinned, p.poll,
                p.created_at,
                (p.edited_at is not null) as edited,
                case when pr.identity_mode = 'public' and pr.share_info
                          and pr.display_name is not null
                     then pr.display_name else pr.anonymous_alias end as shown_name,
                case when pr.identity_mode = 'public' then pr.username else null end as username,
                case when pr.share_photo then pr.avatar_url else null end as avatar_url,
                pr.is_vip,
                (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
                (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
                (select count(*) from public.post_reposts rp where rp.post_id = p.id) as reposts_count,
                (select count(*) from public.saved_posts sv where sv.post_id = p.id) as saves_count,
                exists (select 1 from public.post_likes l
                         where l.post_id = p.id and l.user_id = me) as liked_by_me,
                exists (select 1 from public.post_reposts rp
                         where rp.post_id = p.id and rp.user_id = me) as reposted_by_me,
                exists (select 1 from public.saved_posts s
                         where s.post_id = p.id and s.user_id = me) as saved_by_me,
                exists (select 1 from public.follows f
                         where f.follower_id = me and f.following_id = p.author_id) as following_author,
                exists (select 1 from public.follows f
                         where f.follower_id = p.author_id and f.following_id = me) as follows_me,
                (select coalesce(jsonb_agg(v.cnt order by v.idx), '[]'::jsonb)
                   from (select o.idx, count(pv.user_id) as cnt
                           from generate_series(0, jsonb_array_length(p.poll -> 'options') - 1) o(idx)
                           left join public.poll_votes pv
                             on pv.post_id = p.id and pv.option_index = o.idx
                          group by o.idx) v) as poll_votes,
                (select option_index from public.poll_votes
                  where post_id = p.id and user_id = me) as my_vote,
                op.body as repost_body,
                op.media_path as repost_media_path,
                op.media_type as repost_media_type,
                op.created_at as repost_created_at,
                case when opr.identity_mode = 'public' and opr.share_info
                          and opr.display_name is not null
                     then opr.display_name else opr.anonymous_alias end as repost_author_name
              from public.posts p
              join public.profiles pr on pr.id = p.author_id
              left join public.posts op on op.id = p.repost_of
              left join public.profiles opr on opr.id = op.author_id
             where not p.is_hidden
               and not public.is_blocked_pair(me, p.author_id)
               and p.author_id <> me
               and p.created_at >= now() - interval '7 days'
               and (p_before is null or p.created_at < p_before)
          ) s
         order by _score desc, created_at desc
         limit greatest(1, least(50, p_limit))
      ) r;
    return out;
end $$;

-- ---------- 3) Suggested People ----------
create or replace function public.get_suggested_people(p_limit int default 10)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    out jsonb;
    my_ints text[];
    w_repost numeric;
    w_comment numeric;
    w_like numeric;
    w_save numeric;
    w_half_life numeric;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select interests into my_ints from public.profiles where id = me;
    select coalesce((select value::numeric from public.app_config where key = 'trending_repost_weight'), 3),
           coalesce((select value::numeric from public.app_config where key = 'trending_comment_weight'), 2),
           coalesce((select value::numeric from public.app_config where key = 'trending_like_weight'), 1),
           coalesce((select value::numeric from public.app_config where key = 'trending_save_weight'), 1),
           coalesce((select value::numeric from public.app_config where key = 'trending_half_life_hours'), 12)
      into w_repost, w_comment, w_like, w_save, w_half_life;
    select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb)
      into out
      from (
        select
            pr.id as user_id,
            case when pr.identity_mode = 'public' and pr.share_info
                      and pr.display_name is not null
                 then pr.display_name else pr.anonymous_alias end as shown_name,
            case when pr.identity_mode = 'public' then pr.username else null end as username,
            case when pr.share_photo then pr.avatar_url else null end as avatar_url,
            pr.is_vip,
            c.reason,
            c.mutual_count,
            (select count(*) from public.follows where following_id = pr.id) as followers_count
          from (
            select uid, reason, mutual_count,
                   row_number() over (partition by uid order by priority asc) as rn,
                   priority
              from (
                -- (a) followers-of-followers
                select f2.following_id as uid,
                       'mutual'::text as reason,
                       count(*)::int as mutual_count,
                       1 as priority
                  from public.follows f1
                  join public.follows f2 on f2.follower_id = f1.following_id
                 where f1.follower_id = me
                   and f2.following_id <> me
                 group by f2.following_id
                union all
                -- (b) shared interests (mutual_count = shared tag count)
                select pr.id as uid,
                       'interests'::text as reason,
                       (select count(*)::int from unnest(pr.interests) x
                         where x = any (my_ints)) as mutual_count,
                       2 as priority
                  from public.profiles pr
                 where pr.id <> me
                   and exists (select 1 from unnest(pr.interests) x
                                where x = any (my_ints))
                union all
                -- (c) authors of top-trending posts, last 24h
                --     (internal score only — never returned)
                select author_id as uid, 'trending'::text as reason, 0 as mutual_count, 3 as priority
                  from (
                    select p.author_id
                      from public.posts p
                     where p.created_at >= now() - interval '24 hours'
                       and not p.is_hidden
                       and p.author_id <> me
                     order by
                       ((select count(*) from public.post_reposts rp where rp.post_id = p.id) * w_repost
                        + (select count(*) from public.post_comments c where c.post_id = p.id) * w_comment
                        + (select count(*) from public.post_likes l where l.post_id = p.id) * w_like
                        + (select count(*) from public.saved_posts s where s.post_id = p.id) * w_save)
                       * power(0.5, extract(epoch from (now() - p.created_at)) / 3600 / w_half_life) desc
                     limit 20
                  ) t
              ) u
          ) c
          join public.profiles pr on pr.id = c.uid
         where c.rn = 1
           and pr.discoverable
           and not public.is_suspended_now(pr.id)
           and not exists (select 1 from public.follows f
                            where f.follower_id = me and f.following_id = pr.id)
           and not public.is_blocked_pair(me, pr.id)
         order by c.mutual_count desc, c.priority asc, followers_count desc
         limit greatest(1, least(30, coalesce(p_limit, 10)))
      ) r;
    return out;
end $$;
