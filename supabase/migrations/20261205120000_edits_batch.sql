-- ============================================================
-- DARKLINK — edits batch (1.0.0)
-- 2026-12-05 — approved by Alex
--   1. Post limit 500 -> 5000 (table CHECK + create_post RPC)
--   2. Multi-photo posts: post_media table + RLS + index
--   3. Story caption column
--   4. Comment replies: parent_comment_id
--   5. Edit comments: edited_at
--   6. Story likes: SKIPPED — public.story_likes already exists
--      (migration 20261127130000_story_interactions.sql, with
--      toggle_story_like / get_story_like_state RPCs, live + used
--      by the app). Nothing to create.
--   7. Missing indexes from Phase 0 audit §8.2 (7 rows; the
--      gem_transfers row becomes 2 indexes, one per direction,
--      because the live columns are from_user / to_user, not
--      sender_id / receiver_id)
-- NOTE: plain CREATE INDEX (not CONCURRENTLY) — the Management
-- API runs the file as a batch, and CONCURRENTLY cannot run
-- inside a transaction block. Tables are small at this stage.
-- ============================================================

-- ---------- 1. Post limit 500 -> 5000 ----------
-- Live check also carries a repost exception (repost_of not null
-- allows empty body); preserved exactly, only the cap changes.
alter table public.posts drop constraint if exists posts_body_check;
alter table public.posts add constraint posts_body_check
    check ((char_length(body) between 1 and 5000)
        or (repost_of is not null and char_length(body) = 0));

-- create_post RPC: same body as 20261125100000, only 500 -> 5000.
-- add_post_comment intentionally untouched (comments stay 500).
create or replace function public.create_post(p_body text, p_media_path text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); pid uuid; today int;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    if p_body is null or char_length(trim(p_body)) < 1
       or char_length(p_body) > 5000 then raise exception 'bad_body'; end if;
    select count(*) into today from public.posts
     where author_id = me and created_at >= date_trunc('day', now());
    if today >= 10 then raise exception 'daily_limit'; end if;
    insert into public.posts (author_id, body, media_path)
    values (me, trim(p_body), nullif(p_media_path, ''))
    returning id into pid;
    return jsonb_build_object('ok', true, 'id', pid);
end $$;

-- Second overload (20261127210000_community_features.sql: video /
-- voice / poll / repost) — this is the one the app actually calls.
-- Same body, only the two 500 checks -> 5000.
create or replace function public.create_post(
    p_body text,
    p_media_path text default null,
    p_media_type text default null,
    p_voice_duration int default null,
    p_poll jsonb default null,
    p_repost_of uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); pid uuid; today int; opt_count int;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    -- إعادة النشر ممكن تكون من غير تعليق؛ غير كده النص إجباري 1-5000
    if p_repost_of is null and (p_body is null or char_length(trim(p_body)) < 1
       or char_length(p_body) > 5000) then raise exception 'bad_body'; end if;
    if p_body is not null and char_length(p_body) > 5000 then raise exception 'bad_body'; end if;
    if p_media_type is not null and p_media_type not in ('image', 'video', 'voice') then
        raise exception 'bad_media_type'; end if;
    if p_repost_of is not null and not exists (
        select 1 from public.posts where id = p_repost_of and not is_hidden) then
        raise exception 'not_found'; end if;
    if p_poll is not null then
        select jsonb_array_length(p_poll -> 'options') into opt_count;
        if opt_count is null or opt_count < 2 or opt_count > 4 then
            raise exception 'bad_poll'; end if;
    end if;
    select count(*) into today from public.posts
     where author_id = me and created_at >= date_trunc('day', now());
    if today >= 10 then raise exception 'daily_limit'; end if;
    insert into public.posts (author_id, body, media_path, media_type,
                              voice_duration, poll, repost_of)
    values (me, coalesce(trim(p_body), ''), nullif(p_media_path, ''),
            p_media_type, p_voice_duration, p_poll, p_repost_of)
    returning id into pid;
    -- إشعار لكل المتابعين ببوست جديد
    insert into public.notifications (user_id, type, payload)
    select f.follower_id, 'account',
           jsonb_build_object('kind', 'post_new', 'post_id', pid, 'author_id', me)
      from public.follows f
     where f.following_id = me
       and f.follower_id <> me
       and not public.is_blocked_pair(f.follower_id, me);
    return jsonb_build_object('ok', true, 'id', pid);
end $$;

-- ---------- 2. Multi-photo posts: post_media ----------
create table if not exists public.post_media (
    id         uuid primary key default gen_random_uuid(),
    post_id    uuid not null references public.posts (id) on delete cascade,
    media_path text not null,
    media_type text not null default 'image',
    position   int not null default 0,
    created_at timestamptz not null default now()
);
create index if not exists post_media_post_position
    on public.post_media (post_id, position);
alter table public.post_media enable row level security;

-- RLS mirrors posts: read only when the parent post is visible
-- (not hidden, no block between viewer and author); write only
-- by the post author.
drop policy if exists post_media_read on public.post_media;
create policy post_media_read on public.post_media
    for select using (
        exists (select 1 from public.posts p
                 where p.id = post_media.post_id and not p.is_hidden
                   and not public.is_blocked_pair(auth.uid(), p.author_id)));
drop policy if exists post_media_insert_own on public.post_media;
create policy post_media_insert_own on public.post_media
    for insert with check (
        exists (select 1 from public.posts p
                 where p.id = post_media.post_id and p.author_id = auth.uid()));
drop policy if exists post_media_delete_own on public.post_media;
create policy post_media_delete_own on public.post_media
    for delete using (
        exists (select 1 from public.posts p
                 where p.id = post_media.post_id and p.author_id = auth.uid()));

-- ---------- 3. Story caption ----------
-- Nullable text, no length check (stories are short-lived; a
-- caption is free text like the story body itself).
alter table public.stories add column if not exists caption text;

-- ---------- 4. Comment replies ----------
alter table public.post_comments
    add column if not exists parent_comment_id uuid
    references public.post_comments (id) on delete cascade;
create index if not exists post_comments_parent
    on public.post_comments (parent_comment_id);

-- ---------- 5. Edit comments ----------
alter table public.post_comments
    add column if not exists edited_at timestamptz;

-- ---------- 7. Missing indexes (Phase 0 audit §8.2) ----------
create index if not exists conversations_user_b_idx
    on public.conversations (user_b);
create index if not exists profile_visits_profile_idx
    on public.profile_visits (profile_id);
create index if not exists reports_status_time_idx
    on public.reports (status, created_at desc);
create index if not exists support_tickets_status_time_idx
    on public.support_tickets (status, created_at desc);
create index if not exists error_logs_created_idx
    on public.error_logs (created_at desc);
create index if not exists payment_orders_status_time_idx
    on public.payment_orders (status, created_at desc);
create index if not exists gem_transfers_from_time_idx
    on public.gem_transfers (from_user, created_at desc);
create index if not exists gem_transfers_to_time_idx
    on public.gem_transfers (to_user, created_at desc);

-- ---------- register migration (established convention) ----------
insert into supabase_migrations.schema_migrations (version, name)
values ('20261205120000', 'edits_batch')
on conflict (version) do nothing;
