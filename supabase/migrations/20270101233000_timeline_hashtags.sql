-- Timeline algorithm hashtag step (2027-01-01): understand #hashtags.
-- Extract + normalize Arabic/English hashtags into post_hashtags (trigger
-- keeps it current on insert/edit, backfill below), then boost Home posts
-- whose hashtags match topics from the viewer's own interactions
-- (comments>saves=reposts>likes, last 90 days, capped, diluted by tag
-- count against stuffing). No dwell/view tracking, no new client data.
begin;

create or replace function public.normalize_hashtag(p_tag text)
returns text
language sql immutable parallel safe set search_path = public as $$
  select nullif(
    translate(
      regexp_replace(lower(coalesce(p_tag, '')), '[\u064b-\u065f\u0670\u0640]', '', 'g'),
      'إأآٱىةؤئ',
      'اااايهوي'),
    '')
$$;

create table if not exists public.post_hashtags (
  post_id uuid not null references public.posts(id) on delete cascade,
  tag text not null,
  primary key (post_id, tag)
);
create index if not exists post_hashtags_tag_post_idx
  on public.post_hashtags(tag, post_id);

alter table public.post_hashtags enable row level security;
revoke all on public.post_hashtags from public, anon, authenticated;
-- No client access: only security-definer feed functions read it.

create or replace function public.sync_post_hashtags()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.post_hashtags where post_id = new.id;
  insert into public.post_hashtags(post_id, tag)
  select new.id, t.tag
    from (
      select distinct public.normalize_hashtag(m[1]) as tag
        from regexp_matches(coalesce(new.body, ''), '#([[:alnum:]_]+)', 'g') m
       where char_length(m[1]) between 2 and 50
         and m[1] ~ '[[:alpha:]]'
       limit 10
    ) t
   where t.tag is not null and char_length(t.tag) >= 2
  on conflict do nothing;
  return new;
end $$;

revoke all on function public.sync_post_hashtags() from public, anon, authenticated;
revoke all on function public.normalize_hashtag(text) from public, anon;
grant execute on function public.normalize_hashtag(text) to authenticated;

drop trigger if exists posts_sync_hashtags on public.posts;
create trigger posts_sync_hashtags
  after insert or update of body on public.posts
  for each row execute function public.sync_post_hashtags();

-- Backfill existing posts.
delete from public.post_hashtags;
insert into public.post_hashtags(post_id, tag)
select p.id, t.tag
  from public.posts p
  cross join lateral (
    select distinct public.normalize_hashtag(m[1]) as tag
      from regexp_matches(coalesce(p.body, ''), '#([[:alnum:]_]+)', 'g') m
     where char_length(m[1]) between 2 and 50
       and m[1] ~ '[[:alpha:]]'
     limit 10
  ) t
 where t.tag is not null and char_length(t.tag) >= 2
on conflict do nothing;

create or replace function public.start_feed_session(
  p_just_published_post_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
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
begin
  if me is null then raise exception 'not_authenticated'; end if;
  actor := public.effective_actor();

  -- last_visit_at lives in its own durable row, never derived from sessions.
  insert into public.user_feed_state(user_id, last_visit_at)
  values (me, now() - interval '12 hours')
  on conflict (user_id) do nothing;
  select last_visit_at into prev_visit
    from public.user_feed_state where user_id = me for update;

  delete from public.feed_sessions
   where user_id = me and expires_at < now();

  drop table if exists pg_temp._feed_candidates;
  create temporary table _feed_candidates on commit drop as
  with counts as (
    select p.id,
           (select count(*) from public.post_likes l where l.post_id = p.id) as likes,
           (select count(*) from public.post_comments c where c.post_id = p.id) as comments,
           (select count(*) from public.post_reposts r where r.post_id = p.id) as reposts,
           (select count(*) from public.saved_posts s where s.post_id = p.id) as saves
      from public.posts p
     where not p.is_hidden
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
           exists (select 1 from public.follows f
                    where f.follower_id = me
                      and f.following_id = public.owner_of(p.author_id)) as followed,
           (ln(1 + c.likes + 3*c.comments + 5*c.reposts + 2*c.saves)
            + 2.2 * power(0.5,
                extract(epoch from (now() - p.created_at)) / 3600 / 24))
           * (1
              + case when exists (select 1 from public.follows f
                                   where f.follower_id = me
                                     and f.following_id = public.owner_of(p.author_id))
                     then 0.8 else 0 end
              + case when public.is_friend(me, public.owner_of(p.author_id))
                     then 0.4 else 0 end)
           * (1 + 0.12 * least(coalesce(aff.weighted, 0), 5))
           * (1 + 0.08 * least(coalesce(pts.matched, 0), 5))
           * (0.90 + 0.20 * (abs(hashtextextended(p.id::text, seed)) % 1000) / 1000.0)
             as score
      from public.posts p
      join counts c on c.id = p.id
      left join affinity aff on aff.owner_id = public.owner_of(p.author_id)
      left join post_tag_score pts on pts.post_id = p.id
      left join public.post_views pv
        on pv.user_id = me and pv.post_id = p.id
     where not p.is_hidden
       and public.can_view_account(me, public.owner_of(p.author_id))
       and not public.is_blocked_pair(me, public.owner_of(p.author_id))
       and not exists (select 1 from public.post_reports r
                        where r.post_id = p.id and r.reporter_id = actor)
       and (public.owner_of(p.author_id) <> me
            or p.id = p_just_published_post_id)
  ), pool as (
    (select id from scored order by score desc limit 250)
    union
    (select id from scored order by created_at desc limit 150)
    union
    (select id from scored order by hashtextextended(id::text, seed + 9) limit 100)
  )
  select s.*, row_number() over (order by s.created_at desc) as new_rank,
            row_number() over (order by s.score desc) as top_rank,
            row_number() over (order by hashtextextended(s.id::text, seed + 9)) as explore_rank
    from scored s
    join pool on pool.id = s.id;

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
end $$;



revoke all on function public.start_feed_session(uuid) from public, anon;
grant execute on function public.start_feed_session(uuid) to authenticated;

-- Tag filter: exact normalized hashtag match instead of substring search
-- (so #كرة does not match #كرة_القدم, and إسكندرية = اسكندريه).
do $$
declare
  def text;
  new_def text;
begin
  select pg_get_functiondef(oid) into def
    from pg_proc
   where pronamespace = 'public'::regnamespace
     and proname = 'get_timeline'
     and pg_get_function_identity_arguments(oid) like '%p_filter%';
  if def is null then raise exception 'get_timeline_4arg_not_found'; end if;
  if def like '%post_hashtags ph where ph.post_id = p.id%' then
    return; -- already patched (idempotent rerun)
  end if;
  new_def := replace(def,
    'strpos(lower(p.body), lower(''#'' || p_tag)) > 0',
    'exists (select 1 from public.post_hashtags ph where ph.post_id = p.id and ph.tag = public.normalize_hashtag(p_tag))');
  if new_def = def then raise exception 'tag_filter_pattern_not_found'; end if;
  execute new_def;
end $$;

commit;
