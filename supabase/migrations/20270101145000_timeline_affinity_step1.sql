-- Timeline algorithm step 1 (2027-01-01): author affinity in Home feed.
-- Smallest safe improvement: posts by authors the viewer actually interacts
-- with (comments>saves=reposts>likes, last 90 days, capped) rank a bit
-- higher inside existing buckets. No schema/client change, reversible.
begin;

create index if not exists post_likes_user_created_idx
  on public.post_likes(user_id, created_at desc);
create index if not exists post_comments_user_created_idx
  on public.post_comments(user_id, created_at desc);
create index if not exists post_reposts_user_created_idx
  on public.post_reposts(user_id, created_at desc);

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
           * (0.90 + 0.20 * (abs(hashtextextended(p.id::text, seed)) % 1000) / 1000.0)
             as score
      from public.posts p
      join counts c on c.id = p.id
      left join affinity aff on aff.owner_id = public.owner_of(p.author_id)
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

commit;
