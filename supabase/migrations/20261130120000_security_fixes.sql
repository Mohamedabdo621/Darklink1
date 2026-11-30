-- ============================================================
-- DARKLINK — security fixes (2026-11-30)
-- Applies audit findings F1–F4, F6 (FKs), F7.
-- F5 (legacy anon key revocation) is NOT a SQL change — see report.
--
-- Discriminator used throughout: SECURITY DEFINER RPCs run as the
-- function owner (postgres, verified via pg_proc); direct PostgREST
-- calls run as `authenticated`. Triggers below let postgres through
-- and block everyone else from touching privileged data.
-- ============================================================

-- == STMT 01 ==
-- F1 (CRITICAL) — guard privileged profiles columns.
-- Any authenticated user could PATCH their own row and set is_admin /
-- is_suspended / vip_tier / vip_until / public_code (RLS has no
-- per-column policies). is_vip is guarded too: the app shows the VIP
-- crown from is_vip alone, and only activate_vip_tier may set it.
create or replace function public.guard_privileged_profile_columns()
returns trigger language plpgsql as $$
begin
  if current_user = 'postgres' then return new; end if;
  if old.is_admin is distinct from new.is_admin
     or old.is_suspended is distinct from new.is_suspended
     or old.is_vip is distinct from new.is_vip
     or old.vip_tier is distinct from new.vip_tier
     or old.vip_until is distinct from new.vip_until
     or old.public_code is distinct from new.public_code then
    raise exception 'privileged_profile_column: only server-side functions may change admin/vip/code columns';
  end if;
  return new;
end $$;

-- == STMT 02 ==
drop trigger if exists profiles_guard_privileged on public.profiles;
create trigger profiles_guard_privileged
  before update on public.profiles
  for each row execute function public.guard_privileged_profile_columns();

-- == STMT 03 ==
-- F2 (HIGH) — mark_read RPC: updates ONLY read_at, for a message in a
-- conversation the caller participates in, sent by the OTHER party.
-- Replaces the broad messages_mark_read UPDATE policy (a participant
-- could rewrite the other party's body / soft-delete their messages).
-- The app already marks reads in bulk via mark_conversation_read
-- (chat.ts), so this RPC is the single-message equivalent.
create or replace function public.mark_read(p_message uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_conversation uuid;
  v_sender uuid;
begin
  select conversation_id, sender_id into v_conversation, v_sender
    from public.messages where id = p_message;
  if not found then raise exception 'message_not_found'; end if;
  if v_sender = auth.uid() then raise exception 'cannot_mark_own_read'; end if;
  if not exists (select 1 from public.conversations c
                  where c.id = v_conversation
                    and (auth.uid() = c.user_a or auth.uid() = c.user_b)) then
    raise exception 'not_participant';
  end if;
  update public.messages set read_at = now()
   where id = p_message and read_at is null;
end $$;

-- == STMT 04 ==
drop policy if exists messages_mark_read on public.messages;

-- == STMT 05 ==
-- F2 (continued) — BEFORE UPDATE trigger on messages.
-- Direct client updates may only touch the caller's OWN message, and
-- only: (a) soft-delete (is_deleted -> true + body/media nulling,
-- any age — delete-for-everyone has no time limit in the app),
-- (b) edit of body/edited_at within 15 minutes of sending,
-- (c) read_at alone (harmless). Everything else raises.
-- Columns that may never change via direct update: type,
-- conversation_id, sender_id, voice_duration, gift_send_id,
-- reply_to_id, created_at, thumbnail_path, media_path (except as
-- part of a soft-delete). SECURITY DEFINER RPCs (postgres) bypass.
create or replace function public.guard_message_update()
returns trigger language plpgsql as $$
begin
  if current_user = 'postgres' then return new; end if;
  if old.sender_id is distinct from auth.uid() then
    raise exception 'cannot_edit_others_message';
  end if;
  if old.type is distinct from new.type
     or old.conversation_id is distinct from new.conversation_id
     or old.sender_id is distinct from new.sender_id
     or old.voice_duration is distinct from new.voice_duration
     or old.gift_send_id is distinct from new.gift_send_id
     or old.reply_to_id is distinct from new.reply_to_id
     or old.created_at is distinct from new.created_at
     or old.thumbnail_path is distinct from new.thumbnail_path then
    raise exception 'message_update_not_allowed';
  end if;
  -- soft-delete: is_deleted flips true (body/media nulled with it).
  if new.is_deleted is distinct from old.is_deleted then
    if coalesce(new.is_deleted, false) then return new; end if;
    raise exception 'message_update_not_allowed';
  end if;
  -- media_path may only change as part of a soft-delete (handled above).
  if new.media_path is distinct from old.media_path then
    raise exception 'message_update_not_allowed';
  end if;
  -- edit: body/edited_at only within 15 minutes of sending.
  if new.body is distinct from old.body
     or new.edited_at is distinct from old.edited_at then
    if old.created_at < now() - interval '15 minutes' then
      raise exception 'edit_window_expired';
    end if;
  end if;
  return new;
end $$;

-- == STMT 06 ==
drop trigger if exists messages_guard_update on public.messages;
create trigger messages_guard_update
  before update on public.messages
  for each row execute function public.guard_message_update();

-- == STMT 07 ==
-- F3 (MEDIUM-HIGH) — make is_blocked_pair SECURITY DEFINER so the
-- "other person blocked me" branch is visible to the caller.
-- Before this, blocks_own (blocker_id = auth.uid()) hid it, so every
-- policy/RPC using is_blocked_pair only saw one direction.
alter function public.is_blocked_pair(uuid, uuid)
  security definer set search_path = public;

-- == STMT 08 ==
-- F3 — blocked users can no longer read the chat history.
drop policy if exists messages_read on public.messages;
create policy messages_read on public.messages
  for select using (
    exists (select 1 from public.conversations c
             where c.id = messages.conversation_id
               and (auth.uid() = c.user_a or auth.uid() = c.user_b)
               and not public.is_blocked_pair(c.user_a, c.user_b)));

-- == STMT 09 ==
drop policy if exists conv_participant_read on public.conversations;
create policy conv_participant_read on public.conversations
  for select using (
    (auth.uid() = user_a or auth.uid() = user_b)
    and not public.is_blocked_pair(user_a, user_b));

-- == STMT 10 ==
-- F3 — stories_read had the same one-way inline blocks EXISTS;
-- rewrite it on is_blocked_pair (now SECURITY DEFINER).
drop policy if exists stories_read on public.stories;
create policy stories_read on public.stories
  for select using (
    auth.uid() is not null
    and expires_at > now()
    and not public.is_blocked_pair(auth.uid(), user_id));

-- == STMT 11 ==
drop policy if exists story_comments_read on public.story_comments;
create policy story_comments_read on public.story_comments
  for select using (
    exists (select 1 from public.stories s
             where s.id = story_comments.story_id
               and s.expires_at > now()
               and not public.is_blocked_pair(auth.uid(), s.user_id)));

-- == STMT 12 ==
drop policy if exists story_likes_read on public.story_likes;
create policy story_likes_read on public.story_likes
  for select using (
    exists (select 1 from public.stories s
             where s.id = story_likes.story_id
               and s.expires_at > now()
               and not public.is_blocked_pair(auth.uid(), s.user_id)));

-- == STMT 13 ==
-- F4 (MEDIUM) — story files were readable by ANY logged-in user,
-- bypassing expiry and blocks. Now a story object is readable only
-- by its owner, or when a live (unexpired) story row references it
-- and the reader is not blocked by / blocking the author.
-- createSignedUrl enforces the same SELECT policy, so expired/blocked
-- story media can no longer be opened that way either.
drop policy if exists stories_obj_read on storage.objects;
create policy stories_obj_read on storage.objects
  for select using (
    bucket_id = 'stories'
    and auth.uid() is not null
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1 from public.stories s
         where s.media_path = name
           and s.expires_at > now()
           and not public.is_blocked_pair(auth.uid(), s.user_id)
      )
    )
  );

-- == STMT 14 ==
-- F6 — error_logs.user_id had no FK, so rows survived account deletion.
-- Table is empty today (0 rows after the 2026-11-29 reset), so the FK
-- applies cleanly.
alter table public.error_logs
  add constraint error_logs_user_id_fkey
  foreign key (user_id) references public.profiles (id) on delete cascade;

-- == STMT 15 ==
-- F6 — payment_orders.reviewed_by had no ON DELETE action, so deleting
-- the reviewer (Alex) made deleteUser FAIL with an FK violation.
-- 0 orphan reviewed_by values today.
alter table public.payment_orders
  drop constraint payment_orders_reviewed_by_fkey;

-- == STMT 16 ==
alter table public.payment_orders
  add constraint payment_orders_reviewed_by_fkey
  foreign key (reviewed_by) references public.profiles (id) on delete set null;

-- == STMT 17 ==
-- F7 (LOW) — error_logs accepted inserts from any authenticated user
-- (log flooding). Rate-limit: max 10 inserts per rolling minute per
-- user (NULL user_id rows share one bucket via IS NOT DISTINCT FROM).
-- Same pattern as check_message_rate; the client dedupes per 60s and
-- swallows insert failures, so a limit hit never breaks the app.
-- SECURITY DEFINER is REQUIRED here (unlike check_message_rate):
-- error_logs SELECT is admin-only, so a plain trigger function
-- running as the caller would count 0 rows through RLS and never fire.
create or replace function public.check_error_log_rate()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  minute_count int;
begin
  select count(*) into minute_count from public.error_logs
   where user_id is not distinct from new.user_id
     and created_at > now() - interval '1 minute';
  if minute_count >= 10 then
    raise exception 'error_log_rate_limit: max 10 error logs per minute';
  end if;
  return new;
end $$;

-- == STMT 18 ==
drop trigger if exists error_logs_rate_cap on public.error_logs;
create trigger error_logs_rate_cap
  before insert on public.error_logs
  for each row execute function public.check_error_log_rate();
