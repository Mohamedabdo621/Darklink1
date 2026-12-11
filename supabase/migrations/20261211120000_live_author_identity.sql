-- DARKLINK — item 19 (plan 2026-12-11): live author identity
-- Posts/comments showed the FROZEN snapshot (shown_name / author_avatar_url
-- from insert time), so a changed avatar or name stayed stale on old posts.
-- The read RPCs now resolve name + avatar LIVE from profiles at read time.
-- The snapshot stays only as a fallback for a missing profile row
-- (repost author via LEFT JOIN). NOTE: for the main author the live
-- expression is used directly (no coalesce): coalesce(live, snapshot)
-- would leak a hidden photo again when share_photo is turned off.
-- Non-destructive: only the SELECT expressions inside 4 read-only RPCs change.


CREATE OR REPLACE FUNCTION public.get_timeline(p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 20, p_filter text DEFAULT 'all'::text, p_tag text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  actor uuid;
  out jsonb;
  -- أوزان الترند الحالية (تُستخدم لسرعة التفاعل في For You)
  w_repost numeric;
  w_comment numeric;
  w_like numeric;
  w_save numeric;
  w_half_life numeric;
  -- أوزان For You
  fy_affinity numeric;
  fy_follow numeric;
  fy_recency numeric;
  fy_recency_half numeric;
  fy_explore_every int;
  fy_max_interactions int;
  lim int;
  pool int;
  cand_ids uuid[];
  cand_authors uuid[];
  cand_explore boolean[];
  consumed boolean[];
  chosen uuid[];
  chosen_authors uuid[];
  held_ids uuid[];
  held_authors uuid[];
  held_explore boolean[];
  held_used boolean[];
  i int;
  j int;
  k int;
  h int;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  actor := public.effective_actor();

  if p_filter = 'foryou' then
    select coalesce((select value::numeric from public.app_config where key = 'trending_repost_weight'), 3),
           coalesce((select value::numeric from public.app_config where key = 'trending_comment_weight'), 2),
           coalesce((select value::numeric from public.app_config where key = 'trending_like_weight'), 1),
           coalesce((select value::numeric from public.app_config where key = 'trending_save_weight'), 1),
           coalesce((select value::numeric from public.app_config where key = 'trending_half_life_hours'), 12),
           coalesce((select value::numeric from public.app_config where key = 'foryou_affinity_weight'), 1),
           coalesce((select value::numeric from public.app_config where key = 'foryou_follow_boost'), 5),
           coalesce((select value::numeric from public.app_config where key = 'foryou_recency_weight'), 2),
           coalesce((select value::numeric from public.app_config where key = 'foryou_recency_half_life_hours'), 24),
           coalesce((select value::numeric from public.app_config where key = 'foryou_explore_every'), 10)::int,
           coalesce((select value::numeric from public.app_config where key = 'foryou_max_interactions'), 5)::int
      into w_repost, w_comment, w_like, w_save, w_half_life,
           fy_affinity, fy_follow, fy_recency, fy_recency_half, fy_explore_every, fy_max_interactions;

    lim := greatest(1, least(50, p_limit));
    pool := least(60, lim * 3);
    if fy_explore_every < 1 then fy_explore_every := 0; end if;

    -- المرشحون مرتبون بالنقطة (تجميع الأعمدة الداخلية فقط؛
    -- صف البوست الكامل يُجلب في الخطوة الأخيرة)
    with aff as (
      select o.owner,
             exists (select 1 from public.follows f
                      where f.follower_id = me and f.following_id = o.owner) as is_followed,
             least((
               (select count(*) from public.post_likes l
                 join public.posts pp on pp.id = l.post_id
                where l.user_id = actor and public.owner_of(pp.author_id) = o.owner)
               + (select count(*) from public.post_comments c
                 join public.posts pp on pp.id = c.post_id
                where c.user_id = actor and public.owner_of(pp.author_id) = o.owner)
               + (select count(*) from public.post_reposts r
                 join public.posts pp on pp.id = r.post_id
                where r.user_id = actor and public.owner_of(pp.author_id) = o.owner)
             ), fy_max_interactions) as interactions
        from (select distinct public.owner_of(author_id) as owner
                from public.posts
               where not is_hidden
                 and (p_before is null or created_at < p_before)) o
    )
    select array_agg(s.id order by s.score desc),
           array_agg(s.author_id order by s.score desc),
           array_agg(s.is_explore order by s.score desc)
      into cand_ids, cand_authors, cand_explore
      from (
        select
            p.id, p.author_id,
            (
              (case when coalesce(a.is_followed, false) then fy_follow else 0 end)
              + fy_affinity * coalesce(a.interactions, 0)
              + (
                  (select count(*) from public.post_reposts r where r.post_id = p.id) * w_repost
                  + (select count(*) from public.post_comments c where c.post_id = p.id) * w_comment
                  + (select count(*) from public.post_likes l where l.post_id = p.id) * w_like
                  + (select count(*) from public.saved_posts s where s.post_id = p.id) * w_save
                ) * power(0.5, extract(epoch from (now() - p.created_at)) / 3600 / greatest(w_half_life, 0.1))
              + fy_recency * power(0.5, extract(epoch from (now() - p.created_at)) / 3600 / greatest(fy_recency_half, 0.1))
            ) as score,
            (
              public.owner_of(p.author_id) <> me
              and not coalesce(a.is_followed, false)
              and coalesce(a.interactions, 0) = 0
            ) as is_explore
          from public.posts p
          left join aff a on a.owner = public.owner_of(p.author_id)
         where not p.is_hidden
           and not public.is_blocked_pair(me, public.owner_of(p.author_id))
           and (p_before is null or p.created_at < p_before)
         order by score desc
         limit pool
      ) s;

    if cand_ids is null or cardinality(cand_ids) = 0 then
      return '[]'::jsonb;
    end if;

    consumed := array_fill(false, array[cardinality(cand_ids)]);
    chosen := '{}'::uuid[];
    chosen_authors := '{}'::uuid[];
    held_ids := '{}'::uuid[];
    held_authors := '{}'::uuid[];
    held_explore := '{}'::boolean[];
    held_used := '{}'::boolean[];

    -- تمريرة الترتيب: أعلى نقطة أولًا مع قاعدتين:
    -- (1) بحد أقصى بوستين متتاليين لنفس الكاتب — البوست التالت بيتأجّل
    --     ويرجع يتحط أول ما السلسلة تتكسر (مش بيضيع من الصفحة)؛
    -- (2) خانة استكشاف كل foryou_explore_every مواضع لبوست من كاتب غير مألوف.
    i := 1;
    while cardinality(chosen) < lim loop
      -- (أ) خانة الاستكشاف: المواضع 10، 20، ... (1-indexed)
      if fy_explore_every > 0 and (cardinality(chosen) + 1) % fy_explore_every = 0 then
        j := null;
        for h in 1 .. cardinality(held_ids) loop
          if not held_used[h] and held_explore[h]
             and not (cardinality(chosen_authors) >= 2
                      and chosen_authors[cardinality(chosen_authors)] = held_authors[h]
                      and chosen_authors[cardinality(chosen_authors) - 1] = held_authors[h]) then
            j := h;
            exit;
          end if;
        end loop;
        if j is not null then
          chosen := chosen || held_ids[j];
          chosen_authors := chosen_authors || held_authors[j];
          held_used[j] := true;
          continue;
        end if;
        j := null;
        for k in i .. cardinality(cand_ids) loop
          if not consumed[k] and cand_explore[k]
             and not (cardinality(chosen_authors) >= 2
                      and chosen_authors[cardinality(chosen_authors)] = cand_authors[k]
                      and chosen_authors[cardinality(chosen_authors) - 1] = cand_authors[k]) then
            j := k;
            exit;
          end if;
        end loop;
        if j is not null then
          chosen := chosen || cand_ids[j];
          chosen_authors := chosen_authors || cand_authors[j];
          consumed[j] := true;
          continue;
        end if;
        -- مفيش مرشح استكشاف متاح: نكمل بالاختيار العادي
      end if;

      -- (ب) مؤجَّل يناسب (أعلى نقطة أولًا)
      j := null;
      for h in 1 .. cardinality(held_ids) loop
        if not held_used[h]
           and not (cardinality(chosen_authors) >= 2
                    and chosen_authors[cardinality(chosen_authors)] = held_authors[h]
                    and chosen_authors[cardinality(chosen_authors) - 1] = held_authors[h]) then
          j := h;
          exit;
        end if;
      end loop;
      if j is not null then
        chosen := chosen || held_ids[j];
        chosen_authors := chosen_authors || held_authors[j];
        held_used[j] := true;
        continue;
      end if;

      -- (ج) المرشح الجديد التالي
      if i > cardinality(cand_ids) then
        exit; -- مفيش جديد ولا مؤجَّل يناسب
      end if;
      if consumed[i] then
        i := i + 1;
        continue;
      end if;
      if cardinality(chosen_authors) >= 2
         and chosen_authors[cardinality(chosen_authors)] = cand_authors[i]
         and chosen_authors[cardinality(chosen_authors) - 1] = cand_authors[i] then
        held_ids := held_ids || cand_ids[i];
        held_authors := held_authors || cand_authors[i];
        held_explore := held_explore || cand_explore[i];
        held_used := held_used || false;
        consumed[i] := true;
        i := i + 1;
        continue;
      end if;
      chosen := chosen || cand_ids[i];
      chosen_authors := chosen_authors || cand_authors[i];
      consumed[i] := true;
      i := i + 1;
    end loop;

    -- الإرجاع بنفس أعمدة get_timeline الحالية بالظبط (من غير النقطة)
    select coalesce(jsonb_agg((to_jsonb(x) - 'pos') order by x.pos), '[]'::jsonb)
      into out
      from (
        select b.*, u.pos
          from (
            select
                p.author_id,
                'public'::text as identity_scope,
                p.id, p.body, p.media_path, p.media_type,
                p.voice_duration, p.repost_of, p.is_pinned, p.poll,
                p.created_at,
                (p.edited_at is not null) as edited,
                case when pr.identity_mode = 'public' and pr.share_info and pr.display_name is not null then pr.display_name else pr.anonymous_alias end as shown_name,
                case when pr.identity_mode = 'public' then pr.username else null end as username,
                case when pr.share_photo then pr.avatar_url else null end as avatar_url,
                (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
                (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
                (select count(*) from public.post_reposts rp where rp.post_id = p.id) as reposts_count,
                exists (select 1 from public.post_likes l
                         where l.post_id = p.id and l.user_id = actor) as liked_by_me,
                exists (select 1 from public.post_reposts rp
                         where rp.post_id = p.id and rp.user_id = me) as reposted_by_me,
                exists (select 1 from public.saved_posts s
                         where s.post_id = p.id and s.user_id = me) as saved_by_me,
                exists (select 1 from public.follows f
                         where f.follower_id = me
                           and f.following_id = public.owner_of(p.author_id)) as following_author,
                exists (select 1 from public.follows f
                         where f.follower_id = public.owner_of(p.author_id)
                           and f.following_id = me) as follows_me,
                (p.author_id = me) as is_mine,
                (select coalesce(jsonb_agg(v.cnt order by v.idx), '[]'::jsonb)
                   from (select o.idx, count(pv.user_id) as cnt
                           from generate_series(0, jsonb_array_length(p.poll -> 'options') - 1) o(idx)
                           left join public.poll_votes pv
                             on pv.post_id = p.id and pv.option_index = o.idx
                          group by o.idx) v) as poll_votes,
                (select option_index from public.poll_votes
                  where post_id = p.id and user_id = actor) as my_vote,
                op.body as repost_body,
                op.media_path as repost_media_path,
                op.media_type as repost_media_type,
                op.created_at as repost_created_at,
                case when opr.id is null then op.shown_name when opr.identity_mode = 'public' and opr.share_info and opr.display_name is not null then opr.display_name else opr.anonymous_alias end as repost_author_name
              from public.posts p
              join public.profiles pr on pr.id = p.author_id
              left join public.posts op on op.id = p.repost_of
              left join public.profiles opr on opr.id = op.author_id
             where not p.is_hidden
               and not public.is_blocked_pair(me, public.owner_of(p.author_id))
               and (p_before is null or p.created_at < p_before)
          ) b
          join unnest(chosen) with ordinality as u(id, pos) on u.id = b.id
      ) x;
    return out;
  end if;

  -- الفلاتر الحالية — بدون أي تغيير في السلوك
  select coalesce(jsonb_agg(row_to_json(r)
    order by (case when p_filter = 'trending' then r.likes_count end) desc nulls last,
             (case when p_filter = 'mine' then r.is_pinned end) desc nulls last,
             r.created_at desc), '[]'::jsonb)
    into out
    from (
      select
          p.author_id,
          'public'::text as identity_scope,
          p.id, p.body, p.media_path, p.media_type,
          p.voice_duration, p.repost_of, p.is_pinned, p.poll,
          p.created_at,
          (p.edited_at is not null) as edited,
          case when pr.identity_mode = 'public' and pr.share_info and pr.display_name is not null then pr.display_name else pr.anonymous_alias end as shown_name,
          case when pr.identity_mode = 'public' then pr.username else null end as username,
          case when pr.share_photo then pr.avatar_url else null end as avatar_url,
          (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
          (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
          (select count(*) from public.post_reposts rp where rp.post_id = p.id) as reposts_count,
          exists (select 1 from public.post_likes l
                   where l.post_id = p.id and l.user_id = actor) as liked_by_me,
          exists (select 1 from public.post_reposts rp
                   where rp.post_id = p.id and rp.user_id = me) as reposted_by_me,
          exists (select 1 from public.saved_posts s
                   where s.post_id = p.id and s.user_id = me) as saved_by_me,
          exists (select 1 from public.follows f
                   where f.follower_id = me
                     and f.following_id = public.owner_of(p.author_id)) as following_author,
          exists (select 1 from public.follows f
                   where f.follower_id = public.owner_of(p.author_id)
                     and f.following_id = me) as follows_me,
          (p.author_id = me) as is_mine,
          (select coalesce(jsonb_agg(v.cnt order by v.idx), '[]'::jsonb)
             from (select o.idx, count(pv.user_id) as cnt
                     from generate_series(0, jsonb_array_length(p.poll -> 'options') - 1) o(idx)
                     left join public.poll_votes pv
                       on pv.post_id = p.id and pv.option_index = o.idx
                    group by o.idx) v) as poll_votes,
          (select option_index from public.poll_votes
            where post_id = p.id and user_id = actor) as my_vote,
          op.body as repost_body,
          op.media_path as repost_media_path,
          op.media_type as repost_media_type,
          op.created_at as repost_created_at,
          case when opr.id is null then op.shown_name when opr.identity_mode = 'public' and opr.share_info and opr.display_name is not null then opr.display_name else opr.anonymous_alias end as repost_author_name
        from public.posts p
        join public.profiles pr on pr.id = p.author_id
        left join public.posts op on op.id = p.repost_of
        left join public.profiles opr on opr.id = op.author_id
       where not p.is_hidden
         and not public.is_blocked_pair(me, public.owner_of(p.author_id))
         and (p_before is null or p.created_at < p_before)
         and (case
                when p_filter = 'friends' then public.owner_of(p.author_id) in (
                  select following_id from public.follows where follower_id = me)
                when p_filter = 'saved' then exists (
                  select 1 from public.saved_posts s
                   where s.post_id = p.id and s.user_id = me)
                when p_filter = 'mine' then
                  p.author_id = me or public.owner_of(p.author_id) = me
                when p_filter = 'tag' and p_tag is not null then
                  strpos(lower(p.body), lower('#' || p_tag)) > 0
                else true
              end)
       order by
         case when p_filter = 'trending' then
           (select count(*) from public.post_likes l where l.post_id = p.id)
         else null end desc nulls last,
         case when p_filter = 'mine' then p.is_pinned end desc nulls last,
         p.created_at desc
       limit greatest(1, least(50, p_limit))
    ) r;
  return out;
end
$function$;


CREATE OR REPLACE FUNCTION public.get_post(p_post uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); actor uuid; out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  actor := public.effective_actor();
  select row_to_json(r) into out
    from (
      select
          p.author_id,
          'public'::text as identity_scope,
          p.id, p.body, p.media_path, p.media_type,
          p.voice_duration, p.repost_of, p.is_pinned, p.poll,
          p.created_at,
          (p.edited_at is not null) as edited,
          case when pr.identity_mode = 'public' and pr.share_info and pr.display_name is not null then pr.display_name else pr.anonymous_alias end as shown_name,
          case when pr.identity_mode = 'public' then pr.username else null end as username,
          case when pr.share_photo then pr.avatar_url else null end as avatar_url,
          p.author_avatar_url,
          (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
          (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
          (select count(*) from public.post_reposts rp where rp.post_id = p.id) as reposts_count,
          exists (select 1 from public.post_likes l
                   where l.post_id = p.id and l.user_id = actor) as liked_by_me,
          exists (select 1 from public.post_reposts rp
                   where rp.post_id = p.id and rp.user_id = me) as reposted_by_me,
          exists (select 1 from public.saved_posts s
                   where s.post_id = p.id and s.user_id = me) as saved_by_me,
          exists (select 1 from public.follows f
                   where f.follower_id = me
                     and f.following_id = public.owner_of(p.author_id)) as following_author,
          exists (select 1 from public.follows f
                   where f.follower_id = public.owner_of(p.author_id)
                     and f.following_id = me) as follows_me,
          (p.author_id = me) as is_mine,
          (select coalesce(jsonb_agg(v.cnt order by v.idx), '[]'::jsonb)
             from (select o.idx, count(pv.user_id) as cnt
                     from generate_series(0, jsonb_array_length(p.poll -> 'options') - 1) o(idx)
                     left join public.poll_votes pv
                       on pv.post_id = p.id and pv.option_index = o.idx
                    group by o.idx) v) as poll_votes,
          (select option_index from public.poll_votes
            where post_id = p.id and user_id = actor) as my_vote,
          op.body as repost_body,
          op.media_path as repost_media_path,
          op.media_type as repost_media_type,
          op.created_at as repost_created_at,
          case when opr.id is null then op.shown_name when opr.identity_mode = 'public' and opr.share_info and opr.display_name is not null then opr.display_name else opr.anonymous_alias end as repost_author_name
        from public.posts p
        join public.profiles pr on pr.id = p.author_id
        left join public.posts op on op.id = p.repost_of
        left join public.profiles opr on opr.id = op.author_id
       where p.id = p_post
         and not p.is_hidden
         and not public.is_blocked_pair(me, public.owner_of(p.author_id))
    ) r;
  return out;
end $function$;


CREATE OR REPLACE FUNCTION public.get_post_comments(p_post uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.posts
                  where id = p_post and not is_hidden) then
    raise exception 'not_found';
  end if;
  select coalesce(jsonb_agg(row_to_json(r) order by r.created_at), '[]'::jsonb)
    into out
    from (
      select
          c.id, c.post_id,
          c.user_id,
          'public'::text as identity_scope,
          c.body, c.created_at,
          c.parent_comment_id, c.edited_at,
          (c.user_id = me) as is_mine,
          case when pr.identity_mode = 'public' and pr.share_info and pr.display_name is not null then pr.display_name else pr.anonymous_alias end as shown_name,
          case when pr.share_photo then pr.avatar_url else null end as avatar_url
        from public.post_comments c
        join public.profiles pr on pr.id = c.user_id
       where c.post_id = p_post
         and not public.is_blocked_pair(me, c.user_id)
       order by c.created_at
       limit 100
    ) r;
  return out;
end
$function$;


CREATE OR REPLACE FUNCTION public.get_story_comments(p_story uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); author uuid; out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select user_id into author from public.stories
   where id = p_story and expires_at > now();
  if author is null then raise exception 'not_found'; end if;
  if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
  select coalesce(jsonb_agg(row_to_json(r) order by r.created_at), '[]'::jsonb)
    into out
    from (
      select
          c.id, c.story_id,
          c.user_id,
          'public'::text as identity_scope,
          c.body, c.created_at,
          (c.user_id = me) as is_mine,
          case when pr.identity_mode = 'public' and pr.share_info and pr.display_name is not null then pr.display_name else pr.anonymous_alias end as shown_name,
          case when pr.share_photo then pr.avatar_url else null end as avatar_url
        from public.story_comments c
        join public.profiles pr on pr.id = c.user_id
       where c.story_id = p_story
    ) r;
  return out;
end
$function$;



insert into supabase_migrations.schema_migrations (version, name)
values ('20261211120000', 'live_author_identity')
  on conflict (version) do nothing;
