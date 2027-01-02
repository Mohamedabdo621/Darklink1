-- Feed algorithms, one by one (2027-01-02), reversible:
-- 1 author diversity decay, 2 dedup, 3 cold start,
-- 4 recency half-life, 5 not-interested. Bounded candidate pool,
-- indexed per-user signal; no dwell tracking, no client data beyond tap.
begin;

create table if not exists public.post_not_interested (
  user_id uuid not null,
  post_id uuid not null references public.posts(id) on delete cascade,
  author_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index if not exists post_not_interested_user_author_idx
  on public.post_not_interested(user_id, author_id, created_at desc);
create index if not exists post_not_interested_user_created_idx
  on public.post_not_interested(user_id, created_at desc);
alter table public.post_not_interested enable row level security;
revoke all on public.post_not_interested from public, anon, authenticated;

create or replace function public.mark_post_not_interested(p_post uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); author uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select public.owner_of(author_id) into author from public.posts where id = p_post;
  if author is null then raise exception 'post_not_found'; end if;
  insert into public.post_not_interested(user_id, post_id, author_id)
  values (me, p_post, author)
  on conflict (user_id, post_id) do update set created_at = now();
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.mark_post_not_interested(uuid) from public, anon;
grant execute on function public.mark_post_not_interested(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.start_feed_session(p_just_published_post_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  actor uuid;
  prev_visit timestamptz;
  sid uuid;
  seed bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint
                 + (random() * 1000000)::bigint;
  cand record;
  chosen_ids uuid[] := '{}';
  chosen_authors uuid[] := '{}';
  chosen_buckets text[] := '{}';
  pattern text[] := array['new','top','new','top','explore'];
  bucket_name text;
  round_no int;
  picked boolean;
  cold_start boolean := false;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  actor := public.effective_actor();

  -- last_visit_at lives in its own durable row, never derived from sessions.
  insert into public.user_feed_state(user_id, last_visit_at)
  values (me, now() - interval '12 hours')
  on conflict (user_id) do nothing;
  select last_visit_at into prev_visit
    from public.user_feed_state where user_id = me for update;

  -- Step 3 cold start: bounded checks only (stop at 5 interactions / 3 follows).
  cold_start := (
    (select count(*) from (
       select 1 from public.post_likes where user_id = me
       union all select 1 from public.post_comments where user_id = me
       union all select 1 from public.saved_posts where user_id = me
       limit 5) x) < 5
    and (select count(*) from (
       select 1 from public.follows where follower_id = me limit 3) y) < 3);
  if cold_start then
    pattern := array['top','new','top','explore','new'];
  end if;

  delete from public.feed_sessions
   where user_id = me and expires_at < now();

  if p_just_published_post_id is null then
    select id into sid from public.feed_sessions
     where user_id = me and expires_at > now()
       and created_at > now() - interval '60 seconds'
     order by created_at desc limit 1;
    if sid is not null then
      return jsonb_build_object('session_id', sid,
        'total', (select count(*) from public.feed_session_items where session_id = sid),
        'previous_last_visit_at', prev_visit, 'reused', true);
    end if;
  end if;

  drop table if exists pg_temp._feed_candidates;
  create temporary table _feed_candidates on commit drop as
  with counts as (
    select p.id,
           (select count(*) from public.post_likes l where l.post_id = p.id) as likes,
           (select count(*) from public.post_comments c where c.post_id = p.id) as comments,
           (select count(*) from public.post_reposts r where r.post_id = p.id) as reposts,
           (select count(*) from public.saved_posts s where s.post_id = p.id) as saves
      from public.posts p
     where not p.is_hidden /*feed-window-90d*/ and (p.created_at > now() - interval '90 days' or p.id = p_just_published_post_id or (select count(*) from public.posts wp where not wp.is_hidden and wp.created_at > now() - interval '90 days') < 200)
  ), affinity as (
    -- Step 1 (2027-01-01): author affinity from my own interactions,
    -- last 90 days, weighted comments>saves=reposts>likes.
    select public.owner_of(p2.author_id) as owner_id,
           sum(w) as weighted
      from (
        select post_id, 1 as w from public.post_likes
         where user_id = me and created_at > now() - interval '90 days'
        union all
        select post_id, 3 from public.post_comments
         where user_id = me and created_at > now() - interval '90 days'
        union all
        select post_id, 2 from public.post_reposts
         where user_id = me and created_at > now() - interval '90 days'
        union all
        select post_id, 2 from public.saved_posts
         where user_id = me and created_at > now() - interval '90 days'
      ) i
      join public.posts p2 on p2.id = i.post_id
     group by public.owner_of(p2.author_id)
  ), tag_affinity as (
    -- Hashtag step: topics from my own interactions only (no dwell/view
    -- tracking), last 90 days, same weights as author affinity.
    select ph.tag, sum(i.w) as weighted
      from (
        select post_id, 1 as w from public.post_likes
         where user_id = me and created_at > now() - interval '90 days'
        union all
        select post_id, 3 from public.post_comments
         where user_id = me and created_at > now() - interval '90 days'
        union all
        select post_id, 2 from public.post_reposts
         where user_id = me and created_at > now() - interval '90 days'
        union all
        select post_id, 2 from public.saved_posts
         where user_id = me and created_at > now() - interval '90 days'
      ) i
      join public.post_hashtags ph on ph.post_id = i.post_id
     group by ph.tag
  ), post_tag_score as (
    -- Matched affinity per candidate, diluted by hashtag count so
    -- hashtag stuffing cannot buy ranking.
    select ph.post_id,
           sum(least(coalesce(ta.weighted, 0), 5))
             / sqrt(greatest(count(*), 1)) as matched
      from public.post_hashtags ph
      left join tag_affinity ta on ta.tag = ph.tag
     group by ph.post_id
  ), scored as (
    select p.id, p.author_id, public.owner_of(p.author_id) as owner_id,
           p.created_at,
           (p.created_at > prev_visit) as is_new,
           (pv.last_seen_at is not null
            and pv.last_seen_at > now() - interval '24 hours') as in_cooldown,
           pv.last_seen_at,
           case
             when p.repost_of is not null then 'repost:' || p.repost_of::text
             when p.media_path is not null then 'media:' || p.media_path
             when char_length(regexp_replace(lower(coalesce(p.body,'')), '\s+', ' ', 'g')) >= 20
               then 'body:' || md5(regexp_replace(lower(coalesce(p.body,'')), '\s+', ' ', 'g'))
             else 'post:' || p.id::text end as dedup_key,
           exists (select 1 from public.follows f
                    where f.follower_id = me
                      and f.following_id = public.owner_of(p.author_id)) as followed,
           -- Step 4 recency half-life: engagement decays over 36h,
           -- fresh posts get a separate 12h half-life lift, never a cliff.
           ((ln(1 + c.likes + 3*c.comments + 5*c.reposts + 2*c.saves) + 1)
             * (0.35 + 0.65 * power(0.5,
                 greatest(0, extract(epoch from (now() - p.created_at))) / 3600 / 36))
            + 1.4 * power(0.5,
                 greatest(0, extract(epoch from (now() - p.created_at))) / 3600 / 12))
           * (1
              + case when exists (select 1 from public.follows f
                                   where f.follower_id = me
                                     and f.following_id = public.owner_of(p.author_id))
                     then 0.8 else 0 end
              + case when public.is_friend(me, public.owner_of(p.author_id))
                     then 0.4 else 0 end)
           * (1 + 0.12 * least(coalesce(aff.weighted, 0), 5))
           * (1 + 0.08 * least(coalesce(pts.matched, 0), 5))
           * (1
              + case when cold_start and exists (select 1 from public.follows f
                                   where f.follower_id = me
                                     and f.following_id = public.owner_of(p.author_id))
                     then 0.35 else 0 end
              + case when cold_start and p.created_at > now() - interval '72 hours'
                          and (c.likes + c.comments + c.reposts) > 0
                     then 0.20 else 0 end)
           -- Step 5 not-interested: similar author/hashtags sink, capped.
           * power(0.72, least(coalesce(ni.author_hits, 0), 3))
           * power(0.85, least(coalesce(ni.tag_hits, 0), 3))
           * (0.90 + 0.20 * (abs(hashtextextended(p.id::text, seed)) % 1000) / 1000.0)
             as score
      from public.posts p
      join counts c on c.id = p.id
      left join affinity aff on aff.owner_id = public.owner_of(p.author_id)
      left join post_tag_score pts on pts.post_id = p.id
      left join lateral (
        select
          (select count(*) from public.post_not_interested x
            where x.user_id = me and x.author_id = public.owner_of(p.author_id)
              and x.created_at > now() - interval '90 days') as author_hits,
          (select count(distinct x.post_id) from public.post_not_interested x
            join public.post_hashtags h1 on h1.post_id = x.post_id
            join public.post_hashtags h2 on h2.post_id = p.id and h2.tag = h1.tag
            where x.user_id = me and x.created_at > now() - interval '90 days') as tag_hits
      ) ni on true
      left join public.post_views pv
        on pv.user_id = me and pv.post_id = p.id
     where not p.is_hidden /*feed-window-90d*/ and (p.created_at > now() - interval '90 days' or p.id = p_just_published_post_id or (select count(*) from public.posts wp where not wp.is_hidden and wp.created_at > now() - interval '90 days') < 200)
       and public.can_view_account(me, public.owner_of(p.author_id))
       and not public.is_blocked_pair(me, public.owner_of(p.author_id))
       and not exists (select 1 from public.post_reports r
                        where r.post_id = p.id and r.reporter_id = actor)
       and not exists (select 1 from public.post_not_interested x
                        where x.user_id = me and x.post_id = p.id)
       and (public.owner_of(p.author_id) <> me
            or p.id = p_just_published_post_id)
  ), ranked as (
    -- Step 1 author diversity decay + Step 2 dedup (best copy only).
    select *,
           row_number() over (partition by dedup_key order by score desc, created_at desc) as dedup_rank,
           score * power(0.72,
             row_number() over (partition by owner_id order by score desc) - 1) as final_score
      from scored
  ), pool as (
    (select id from ranked where dedup_rank = 1 order by final_score desc limit 250)
    union
    (select id from ranked where dedup_rank = 1 order by created_at desc limit 150)
    union
    (select id from ranked where dedup_rank = 1 order by hashtextextended(id::text, seed + 9) limit 100)
  )
  select s.*, row_number() over (order by s.created_at desc) as new_rank,
            row_number() over (order by s.final_score desc) as top_rank,
            row_number() over (order by hashtextextended(s.id::text, seed + 9)) as explore_rank
    from ranked s
    join pool on pool.id = s.id
   where s.dedup_rank = 1;

  -- Greedy pick helper logic inlined per bucket: highest-ranked unused
  -- candidate that does not create 3 consecutive posts by one author;
  -- only if none exists do we accept the best remaining (few-content case).
  for round_no in 1..4 loop
    foreach bucket_name in array pattern loop
      exit when cardinality(chosen_ids) >= 20;
      picked := false;
      for cand in
        select * from _feed_candidates c
         where (not c.in_cooldown or c.id = p_just_published_post_id)
           and not (c.id = any(chosen_ids))
           and (bucket_name <> 'new' or c.is_new)
           and (bucket_name <> 'explore' or (not c.followed
                and c.owner_id <> me))
         order by case bucket_name
                    when 'new' then c.new_rank
                    when 'explore' then c.explore_rank
                    else c.top_rank end
      loop
        if cardinality(chosen_authors) < 2
           or not (chosen_authors[cardinality(chosen_authors)] = cand.owner_id
                   and chosen_authors[cardinality(chosen_authors)-1] = cand.owner_id)
        then
          chosen_ids := chosen_ids || cand.id;
          chosen_authors := chosen_authors || cand.owner_id;
          chosen_buckets := chosen_buckets || bucket_name;
          picked := true;
          exit;
        end if;
      end loop;
      if not picked then
        -- Fill from top, still respecting the author cap if possible.
        select * into cand from _feed_candidates c
         where (not c.in_cooldown or c.id = p_just_published_post_id) and not (c.id = any(chosen_ids))
           and (cardinality(chosen_authors) < 2
                or not (chosen_authors[cardinality(chosen_authors)] = c.owner_id
                        and chosen_authors[cardinality(chosen_authors)-1] = c.owner_id))
         order by c.top_rank limit 1;
        if found then
          chosen_ids := chosen_ids || cand.id;
          chosen_authors := chosen_authors || cand.owner_id;
          chosen_buckets := chosen_buckets || array['fill'];
        end if;
      end if;
    end loop;
  end loop;

  -- Rest of the snapshot by score, same whole-list author cap.
  loop
    exit when cardinality(chosen_ids) >= 200;
    select * into cand from _feed_candidates c
     where (not c.in_cooldown or c.id = p_just_published_post_id) and not (c.id = any(chosen_ids))
       and (cardinality(chosen_authors) < 2
            or not (chosen_authors[cardinality(chosen_authors)] = c.owner_id
                    and chosen_authors[cardinality(chosen_authors)-1] = c.owner_id))
     order by c.top_rank limit 1;
    exit when not found;
    chosen_ids := chosen_ids || cand.id;
    chosen_authors := chosen_authors || cand.owner_id;
    chosen_buckets := chosen_buckets || array['next'];
  end loop;

  -- Fallback: oldest seen first, only when fresh content ran out.
  loop
    exit when cardinality(chosen_ids) >= 200;
    select * into cand from _feed_candidates c
     where c.in_cooldown and not (c.id = any(chosen_ids))
       and (cardinality(chosen_authors) < 2
            or not (chosen_authors[cardinality(chosen_authors)] = c.owner_id
                    and chosen_authors[cardinality(chosen_authors)-1] = c.owner_id))
     order by c.last_seen_at asc limit 1;
    exit when not found;
    chosen_ids := chosen_ids || cand.id;
    chosen_authors := chosen_authors || cand.owner_id;
    chosen_buckets := chosen_buckets || array['seen_old'];
  end loop;

  insert into public.feed_sessions(user_id, seed)
  values (me, seed) returning id into sid;

  insert into public.feed_session_items(session_id, position, post_id, bucket)
  select sid, (ord - 1)::int, pid, chosen_buckets[ord]
    from unnest(chosen_ids) with ordinality as u(pid, ord);

  update public.user_feed_state
     set last_visit_at = now(), updated_at = now()
   where user_id = me;

  return jsonb_build_object(
    'session_id', sid,
    'total', cardinality(chosen_ids),
    'previous_last_visit_at', prev_visit);
end $function$;

revoke all on function public.start_feed_session(uuid) from public, anon;
grant execute on function public.start_feed_session(uuid) to authenticated;
commit;
