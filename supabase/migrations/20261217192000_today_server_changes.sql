-- DARKLINK 2026-12-17 — كل تغييرات الخادم المتفق عليها اليوم في migration واحد.
-- LOCAL ONLY: لم يُطبق على الإنتاج. يُجرَّب على Supabase تجريبي أولاً.
-- 1) مشاركة بوست في الشات كبطاقة (shared_post_id + type='post') بدل رابط موقع.
-- 2) تغيير تاريخ الميلاد مرة واحدة فقط إجمالاً (بدل مرتين/شهر)؛ أول تعيين حر.
-- 3) خوارزمية Feed: جلسات ثابتة، مزيج 8/8/4 تبادلي، حد كاتب على القائمة
--    كلها، seen بعد ثانية (عميل)، cooldown 24 ساعة، last_visit_at مستقل
--    يُقرأ ثم يُحدَّث، هوية auth.uid() فقط، RLS على الجداول الجديدة.
-- (الثيمات وحركات الواجهة تنفيذ تطبيق، بلا تغيير خادم هنا.)
-- ملحوظة توافق: النسخ القديمة لا تعرف type='post'؛ ستظهر الرسالة فارغة
-- الشكل عندها حتى التحديث (قرار Alex: بلا رابط احتياطي).

begin;

-- ===========================================================================
-- 1) مشاركة بوست في الشات
-- ===========================================================================
alter table public.messages
  add column if not exists shared_post_id uuid
    references public.posts(id) on delete set null;

alter table public.messages drop constraint if exists messages_type_check;
alter table public.messages add constraint messages_type_check
  check (type in ('text','image','video','file','voice','gift','post'));

alter table public.messages drop constraint if exists messages_shared_post_type_check;
alter table public.messages add constraint messages_shared_post_type_check
  check (shared_post_id is null or type = 'post');

create index if not exists messages_shared_post_id
  on public.messages (shared_post_id) where shared_post_id is not null;

-- سياسة الإدخال: نفس الحالية (طلب معلّق = نص فقط، max 3) + المرسل لازم
-- يقدر يشوف البوست المشترك أصلاً. بلا استعلام على messages نفسها (42P17).
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert with check (
  public.owns_identity(sender_id)
  and exists (select 1 from public.conversations c
    where c.id = messages.conversation_id
      and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))
      and not public.is_blocked_pair(c.user_a, c.user_b)
      and (c.request_state = 'accepted'
           or (c.request_state = 'pending' and c.requested_by = auth.uid()
               and messages.type = 'text'
               and public.pending_request_message_count(c.id, auth.uid()) < 3)))
  and (messages.type <> 'post' or messages.shared_post_id is not null)
  and (messages.shared_post_id is null
       or exists (select 1 from public.posts p
                   where p.id = messages.shared_post_id
                     and not p.is_hidden
                     and public.can_view_account(
                           auth.uid(), public.owner_of(p.author_id))
                     and not public.is_blocked_pair(
                           auth.uid(), public.owner_of(p.author_id))))
);

-- بطاقة البوست المشترك للمستلم: تُعاد فقط لو يقدر يشوفه الآن (حساب خاص
-- غير متابَع / محظور / مخفي / محذوف => null فتظهر «المنشور ده مش متاح»).
create or replace function public.get_shared_post(p_post_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  result jsonb;
begin
  if me is null or p_post_id is null then return null; end if;
  select jsonb_build_object(
           'id', p.id,
           'author_id', p.author_id,
           'shown_name', coalesce(p.shown_name,
             case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                  then pr.display_name else pr.anonymous_alias end),
           'username', case when pr.identity_mode = 'public'
                            then pr.username end,
           'avatar_url', coalesce(p.author_avatar_url,
             case when pr.share_photo then pr.avatar_url end),
           'body', p.body,
           'media_path', coalesce(p.media_path,
             (select pm.media_path from public.post_media pm
               where pm.post_id = p.id order by pm.position limit 1)),
           'media_type', coalesce(p.media_type,
             (select pm.media_type from public.post_media pm
               where pm.post_id = p.id order by pm.position limit 1)),
           'voice_duration', p.voice_duration,
           'media', coalesce((select jsonb_agg(jsonb_build_object(
                                'media_path', pm.media_path,
                                'media_type', pm.media_type,
                                'position', pm.position)
                              order by pm.position)
                               from public.post_media pm
                              where pm.post_id = p.id), '[]'::jsonb),
           'created_at', p.created_at)
    into result
    from public.posts p
    join public.profiles pr on pr.id = p.author_id
   where p.id = p_post_id
     and not p.is_hidden
     and public.can_view_account(me, public.owner_of(p.author_id))
     and not public.is_blocked_pair(me, public.owner_of(p.author_id));
  return result;
end $$;
revoke all on function public.get_shared_post(uuid) from public, anon;
grant execute on function public.get_shared_post(uuid) to authenticated;

-- ===========================================================================
-- 2) تاريخ الميلاد: تغيير واحد فقط إجمالاً
-- ===========================================================================
alter table public.profiles
  add column if not exists birthdate_change_count int not null default 0,
  add column if not exists birthdate_change_month date;

create or replace function public.guard_privileged_profile_columns()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_count int;
begin
  if current_user = 'postgres' then return new; end if;

  if tg_op = 'INSERT' then
    if new.email ilike '%+team%' then
      raise exception 'privileged_profile_column';
    end if;
    if new.birthdate is not null
       and new.birthdate > (current_date - interval '16 years') then
      raise exception 'underage';
    end if;
    new.is_admin := false;
    new.is_suspended := false;
    new.suspension_reason := null;
    new.suspension_expires_at := null;
    new.public_id := public.generate_public_id();
    new.birthdate_change_count := 0;
    new.birthdate_change_month := null;
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;

  if old.is_admin is distinct from new.is_admin
     or old.is_suspended is distinct from new.is_suspended
     or old.suspension_reason is distinct from new.suspension_reason
     or old.suspension_expires_at is distinct from new.suspension_expires_at
     or old.email is distinct from new.email
     or old.public_id is distinct from new.public_id
     or old.public_code is distinct from new.public_code
     or old.anonymous_alias is distinct from new.anonymous_alias
     or old.created_at is distinct from new.created_at
  then
    raise exception 'privileged_profile_column';
  end if;

  if old.birthdate is null then
    -- أول تعيين (إكمال الملف): حر، ولا يستهلك مرة التغيير.
    if new.birthdate is not null
       and new.birthdate > (current_date - interval '16 years') then
      raise exception 'underage';
    end if;
    new.birthdate_change_count := old.birthdate_change_count;
    new.birthdate_change_month := old.birthdate_change_month;
  elsif new.birthdate is distinct from old.birthdate then
    if new.birthdate is null then
      raise exception 'privileged_profile_column';
    end if;
    if new.birthdate > (current_date - interval '16 years') then
      raise exception 'underage';
    end if;
    -- مرة واحدة فقط إجمالاً، بلا تصفير شهري. من غيّر قبلاً (count>=1)
    -- يُقفل فوراً بالقاعدة الجديدة.
    v_count := coalesce(old.birthdate_change_count, 0);
    if v_count >= 1 then
      raise exception 'birthdate_change_limit';
    end if;
    new.birthdate_change_month := date_trunc('month', current_date)::date;
    new.birthdate_change_count := v_count + 1;
  else
    new.birthdate_change_count := old.birthdate_change_count;
    new.birthdate_change_month := old.birthdate_change_month;
  end if;

  return new;
end
$function$;

create or replace function public.birthdate_changes_left()
returns int
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
    when p.id is null then 1
    else greatest(0, 1 - coalesce(p.birthdate_change_count, 0))
  end
  from (select 1) s
  left join public.profiles p on p.id = auth.uid()
$$;
revoke all on function public.birthdate_changes_left() from public, anon;
grant execute on function public.birthdate_changes_left() to authenticated;

-- ===========================================================================
-- 3) خوارزمية Feed (+ indexes عدّادات التفاعل اللي بتخدمها)
-- ===========================================================================
create index if not exists saved_posts_post
  on public.saved_posts (post_id);
create index if not exists post_reports_post_reporter
  on public.post_reports (post_id, reporter_id);

create table if not exists public.user_feed_state (
  user_id       uuid primary key references public.profiles(id) on delete cascade,
  last_visit_at timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.post_views (
  user_id       uuid not null references public.profiles(id) on delete cascade,
  post_id       uuid not null references public.posts(id) on delete cascade,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  view_count    integer not null default 1 check (view_count > 0),
  primary key (user_id, post_id)
);
create index if not exists post_views_user_last_seen
  on public.post_views (user_id, last_seen_at desc);

create table if not exists public.feed_sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  seed       bigint not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);
create index if not exists feed_sessions_user_created
  on public.feed_sessions (user_id, created_at desc);

create table if not exists public.feed_session_items (
  session_id uuid not null references public.feed_sessions(id) on delete cascade,
  position   integer not null check (position >= 0),
  post_id    uuid not null references public.posts(id) on delete cascade,
  bucket     text not null check (bucket in
               ('new','top','explore','fill','next','seen_old')),
  primary key (session_id, position),
  unique (session_id, post_id)
);

create index if not exists posts_feed_candidates
  on public.posts (created_at desc) where not is_hidden;

alter table public.user_feed_state    enable row level security;
alter table public.post_views         enable row level security;
alter table public.feed_sessions      enable row level security;
alter table public.feed_session_items enable row level security;

drop policy if exists user_feed_state_own on public.user_feed_state;
create policy user_feed_state_own on public.user_feed_state
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists post_views_own on public.post_views;
create policy post_views_own on public.post_views
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists feed_sessions_own on public.feed_sessions;
create policy feed_sessions_own on public.feed_sessions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists feed_session_items_own on public.feed_session_items;
create policy feed_session_items_own on public.feed_session_items
  for all using (exists (
    select 1 from public.feed_sessions s
     where s.id = session_id and s.user_id = auth.uid()))
  with check (exists (
    select 1 from public.feed_sessions s
     where s.id = session_id and s.user_id = auth.uid()));

revoke all on public.user_feed_state, public.post_views,
              public.feed_sessions, public.feed_session_items
  from public, anon;
-- الكتابة عبر الـ RPCs (security definer) فقط؛ العميل يقرأ صفوفه بس.
grant select
  on public.user_feed_state, public.post_views,
     public.feed_sessions, public.feed_session_items
  to authenticated;

-- ---------------------------------------------------------------------------
-- 1) Start a session: build a stable snapshot (max 200 ids).
--    First 20 = interleaved (new, top, new, top, explore) x4 = 8/8/4.
--    Author cap (max 2 consecutive) applies to the WHOLE list.
-- ---------------------------------------------------------------------------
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
           * (0.90 + 0.20 * (abs(hashtextextended(p.id::text, seed)) % 1000) / 1000.0)
             as score
      from public.posts p
      join counts c on c.id = p.id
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

-- ---------------------------------------------------------------------------
-- 2) Page through the snapshot. Visibility is re-checked at read time, so a
--    post blocked/hidden/reported after the snapshot never renders.
-- ---------------------------------------------------------------------------
create or replace function public.get_feed_page(
  p_session_id uuid,
  p_cursor integer default 0,
  p_limit integer default 20)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  actor uuid;
  lim int := greatest(1, least(50, coalesce(p_limit, 20)));
  start_pos int := greatest(0, coalesce(p_cursor, 0));
  total int;
  items jsonb;
  next_cursor int;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  actor := public.effective_actor();

  select count(*) into total
    from public.feed_session_items i
    join public.feed_sessions s on s.id = i.session_id
   where i.session_id = p_session_id and s.user_id = me
     and s.expires_at > now();
  if total = 0 then
    return jsonb_build_object('items', '[]'::jsonb,
                              'next_cursor', null, 'total', 0);
  end if;

  with page as (
    select i.position, i.bucket, p.*
      from public.feed_session_items i
      join public.feed_sessions s on s.id = i.session_id
      join public.posts p on p.id = i.post_id
     where i.session_id = p_session_id and s.user_id = me
       and i.position >= start_pos
       and not p.is_hidden
       and public.can_view_account(me, public.owner_of(p.author_id))
       and not public.is_blocked_pair(me, public.owner_of(p.author_id))
       and not exists (select 1 from public.post_reports r
                        where r.post_id = p.id and r.reporter_id = actor)
     order by i.position
     limit lim
  )
  select coalesce(jsonb_agg(row_to_json(x) order by x.position), '[]'::jsonb),
         max(x.position) + 1
    into items, next_cursor
    from (
      select pg.position, pg.bucket,
             pg.author_id, 'public'::text as identity_scope,
             pg.id, pg.body, pg.media_path, pg.media_type,
             pg.voice_duration, pg.repost_of, pg.is_pinned, pg.poll,
             pg.created_at, (pg.edited_at is not null) as edited,
             coalesce(pg.shown_name,
               case when pr.identity_mode = 'public' and pr.share_info
                          and pr.display_name is not null
                    then pr.display_name else pr.anonymous_alias end) as shown_name,
             case when pr.identity_mode = 'public' then pr.username end as username,
             coalesce(pg.author_avatar_url,
               case when pr.share_photo then pr.avatar_url end) as avatar_url,
             (select count(*) from public.post_likes l where l.post_id = pg.id) as likes_count,
             (select count(*) from public.post_comments c where c.post_id = pg.id) as comments_count,
             exists (select 1 from public.post_likes l
                      where l.post_id = pg.id and l.user_id = actor) as liked_by_me,
             exists (select 1 from public.saved_posts sv
                      where sv.post_id = pg.id and sv.user_id = me) as saved_by_me,
             exists (select 1 from public.follows f
                      where f.follower_id = me
                        and f.following_id = public.owner_of(pg.author_id)) as following_author,
             (pg.author_id = me) as is_mine,
             (select coalesce(jsonb_agg(v.cnt order by v.idx), '[]'::jsonb)
                from (select o.idx, count(pv.user_id) as cnt
                        from generate_series(0, jsonb_array_length(pg.poll -> 'options') - 1) o(idx)
                        left join public.poll_votes pv
                          on pv.post_id = pg.id and pv.option_index = o.idx
                       group by o.idx) v) as poll_votes,
             (select option_index from public.poll_votes
               where post_id = pg.id and user_id = actor) as my_vote,
             case when op.author_id is null
                        or public.can_view_account(me, public.owner_of(op.author_id))
                  then op.body end as repost_body,
             case when op.author_id is null
                        or public.can_view_account(me, public.owner_of(op.author_id))
                  then op.media_path end as repost_media_path,
             case when op.author_id is null
                        or public.can_view_account(me, public.owner_of(op.author_id))
                  then op.media_type end as repost_media_type,
             op.created_at as repost_created_at,
             coalesce(op.shown_name,
               case when opr.identity_mode = 'public' and opr.share_info
                          and opr.display_name is not null
                    then opr.display_name else opr.anonymous_alias end) as repost_author_name
        from page pg
        join public.profiles pr on pr.id = pg.author_id
        left join public.posts op on op.id = pg.repost_of
        left join public.profiles opr on opr.id = op.author_id
    ) x;

  return jsonb_build_object(
    'items', items,
    'next_cursor', case when next_cursor is not null and next_cursor < total
                        then next_cursor end,
    'total', total);
end $$;

-- ---------------------------------------------------------------------------
-- 3) Record seen posts in one batch. Client sends only ids it actually
--    showed >=50% for >=1s; the server re-validates visibility.
--    Safe to repeat: last_seen_at/view_count just refresh.
-- ---------------------------------------------------------------------------
create or replace function public.mark_posts_seen(p_post_ids uuid[])
returns integer
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  actor uuid;
  n int;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  actor := public.effective_actor();
  if p_post_ids is null or cardinality(p_post_ids) = 0 then return 0; end if;

  with ids as (
    select distinct unnest(p_post_ids[1:100]) as post_id
  ), visible as (
    select i.post_id from ids i
      join public.posts p on p.id = i.post_id
     where not p.is_hidden
       and public.can_view_account(me, public.owner_of(p.author_id))
       and not public.is_blocked_pair(me, public.owner_of(p.author_id))
       and not exists (select 1 from public.post_reports r
                        where r.post_id = p.id and r.reporter_id = actor)
  )
  insert into public.post_views(user_id, post_id)
  select me, post_id from visible
  on conflict (user_id, post_id) do update
     set last_seen_at = now(),
         view_count = public.post_views.view_count + 1;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.start_feed_session(uuid) from public, anon;
revoke all on function public.get_feed_page(uuid, integer, integer) from public, anon;
revoke all on function public.mark_posts_seen(uuid[]) from public, anon;
grant execute on function public.start_feed_session(uuid) to authenticated;
grant execute on function public.get_feed_page(uuid, integer, integer) to authenticated;
grant execute on function public.mark_posts_seen(uuid[]) to authenticated;

commit;
