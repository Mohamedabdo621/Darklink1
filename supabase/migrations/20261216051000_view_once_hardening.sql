-- View-once hardening (server only, 2026-12-16)
-- Existing before this migration: messages.view_once / viewed_at /
-- view_once_expires_at, mark_view_once_viewed (only stamped viewed_at),
-- messages_view_once_expiry trigger (14-day expiry fill).
-- This migration makes the server actually destroy the payload:
--   * first open  -> stamp viewed_at, clear media_path/body/thumbnail_path,
--                    return the pre-clear path+type+bucket so the client
--                    can delete the storage object;
--   * second open -> already_viewed, no media fields returned;
--   * expired & never opened -> expired, payload cleared, path NOT
--                    returned (returning it would hand back access);
--   * view_once only for image/voice (check constraint);
--   * view_once/viewed_at/view_once_expires_at immutable for normal
--     clients (guard_message_update; SECURITY DEFINER RPCs run as the
--     owner 'postgres' and keep the existing bypass);
--   * hourly pg_cron cleanup of expired unopened rows.
-- Cleared storage paths are recorded in view_once_pending_deletions so
-- the object stays deletable after the message row no longer names it
-- (the recipient is not the uploader, so the old folder-owner delete
-- policy alone would refuse the recipient's delete).
begin;

-- ---------------------------------------------------------------------
-- 1) view_once only for image / voice
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.messages'::regclass
       and conname = 'messages_view_once_type_check'
  ) then
    alter table public.messages
      add constraint messages_view_once_type_check
      check (not view_once or type in ('image', 'voice'));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2) Pending storage deletions (tombstones for cleared view-once files)
-- ---------------------------------------------------------------------
create table if not exists public.view_once_pending_deletions (
  id              uuid primary key default gen_random_uuid(),
  bucket          text not null,
  path            text not null,
  message_id      uuid,
  conversation_id uuid,
  sender_id       uuid,
  recipient_id    uuid,
  reason          text not null check (reason in ('opened', 'expired', 'already_viewed', 'cleanup')),
  created_at      timestamptz not null default now(),
  unique (bucket, path)
);
alter table public.view_once_pending_deletions enable row level security;
-- No client policies: only SECURITY DEFINER functions / service role.
revoke all on public.view_once_pending_deletions from public, anon, authenticated;
grant all on public.view_once_pending_deletions to service_role;

-- Helper for the storage delete policy below. SECURITY DEFINER so the
-- policy can see tombstones despite RLS; only answers yes/no for an
-- exact bucket+path the caller already knows, and only for the two
-- participants of that view-once message.
create or replace function public.view_once_deletion_allowed(p_bucket text, p_path text)
returns boolean
language sql
security definer
set search_path to 'public'
stable
as $$
  select exists (
    select 1 from public.view_once_pending_deletions d
     where d.bucket = p_bucket
       and d.path = p_path
       and auth.uid() is not null
       and auth.uid() in (d.sender_id, d.recipient_id)
  );
$$;
revoke all on function public.view_once_deletion_allowed(text, text) from public, anon;
grant execute on function public.view_once_deletion_allowed(text, text) to authenticated, service_role;

-- Let the recipient (not just the uploader-folder owner) delete a
-- cleared view-once object. Additive permissive policy; the existing
-- chat_media_delete policy is untouched.
drop policy if exists chat_media_delete_view_once on storage.objects;
create policy chat_media_delete_view_once on storage.objects
  for delete
  using (
    bucket_id in ('chat-media', 'voice-notes')
    and public.view_once_deletion_allowed(bucket_id, name)
  );

-- Internal: record tombstones for a message being cleared.
create or replace function public.record_view_once_deletions(
  p_message_id uuid, p_conversation_id uuid, p_sender_id uuid,
  p_recipient_id uuid, p_type text, p_media_path text,
  p_thumbnail_path text, p_reason text
) returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if p_media_path is not null then
    insert into public.view_once_pending_deletions
      (bucket, path, message_id, conversation_id, sender_id, recipient_id, reason)
    values (
      case when p_type = 'voice' then 'voice-notes' else 'chat-media' end,
      p_media_path, p_message_id, p_conversation_id, p_sender_id, p_recipient_id, p_reason)
    on conflict (bucket, path) do nothing;
  end if;
  if p_thumbnail_path is not null then
    insert into public.view_once_pending_deletions
      (bucket, path, message_id, conversation_id, sender_id, recipient_id, reason)
    values ('chat-media', p_thumbnail_path, p_message_id, p_conversation_id,
            p_sender_id, p_recipient_id, p_reason)
    on conflict (bucket, path) do nothing;
  end if;
end $$;
revoke all on function public.record_view_once_deletions(uuid, uuid, uuid, uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.record_view_once_deletions(uuid, uuid, uuid, uuid, text, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------
-- 3) Insert/update hygiene in the existing expiry trigger function:
--    client cannot pre-mark viewed_at, cannot extend expiry past
--    14 days, non-view-once rows carry no expiry.
-- ---------------------------------------------------------------------
create or replace function public.messages_view_once_expiry()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    if new.view_once then
      new.viewed_at := null;
      new.view_once_expires_at :=
        least(coalesce(new.view_once_expires_at, now() + interval '14 days'),
              now() + interval '14 days');
    else
      new.viewed_at := null;
      new.view_once_expires_at := null;
    end if;
  elsif new.view_once and new.view_once_expires_at is null and new.viewed_at is null then
    new.view_once_expires_at := now() + interval '14 days';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 4) Guard: view-once fields immutable for normal clients.
--    Same body as live guard_message_update, with the three view-once
--    columns added to the immutable list (before the is_deleted early
--    return, so soft-delete cannot smuggle a change). The postgres
--    bypass is what lets SECURITY DEFINER RPCs (owner = postgres)
--    stamp viewed_at / clear the payload.
-- ---------------------------------------------------------------------
create or replace function public.guard_message_update()
returns trigger
language plpgsql
as $$
begin
  if current_user = 'postgres' then return new; end if;
  if not public.owns_identity(old.sender_id) then
    raise exception 'cannot_edit_others_message';
  end if;
  if old.type is distinct from new.type
     or old.conversation_id is distinct from new.conversation_id
     or old.sender_id is distinct from new.sender_id
     or old.voice_duration is distinct from new.voice_duration
     or old.gift_send_id is distinct from new.gift_send_id
     or old.reply_to_id is distinct from new.reply_to_id
     or old.created_at is distinct from new.created_at
     or old.thumbnail_path is distinct from new.thumbnail_path
     or old.view_once is distinct from new.view_once
     or old.viewed_at is distinct from new.viewed_at
     or old.view_once_expires_at is distinct from new.view_once_expires_at then
    raise exception 'message_update_not_allowed';
  end if;
  if new.is_deleted is distinct from old.is_deleted then
    if coalesce(new.is_deleted, false) then return new; end if;
    raise exception 'message_update_not_allowed';
  end if;
  if new.media_path is distinct from old.media_path then
    raise exception 'message_update_not_allowed';
  end if;
  if new.body is distinct from old.body
     or new.edited_at is distinct from old.edited_at then
    if old.created_at < now() - interval '15 minutes' then
      raise exception 'edit_window_expired';
    end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 5) mark_view_once_viewed: recipient-only, destroys payload.
-- ---------------------------------------------------------------------
create or replace function public.mark_view_once_viewed(p_message uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  me   uuid := auth.uid();
  m    public.messages%rowtype;
  conv public.conversations%rowtype;
  v_bucket text;
begin
  if me is null then raise exception 'not_authenticated'; end if;

  -- Row lock: two simultaneous opens cannot both be "first".
  select * into m from public.messages where id = p_message for update;
  if not found then raise exception 'not_found'; end if;

  select * into conv from public.conversations where id = m.conversation_id;
  if conv is null or (conv.user_a <> me and conv.user_b <> me) then
    raise exception 'forbidden';
  end if;
  if m.sender_id = me then raise exception 'not_recipient'; end if;

  if not coalesce(m.view_once, false) then
    return jsonb_build_object('ok', true, 'view_once', false);
  end if;

  v_bucket := case when m.type = 'voice' then 'voice-notes' else 'chat-media' end;

  -- Already opened: no media fields back. Also clear any legacy
  -- payload left by the old stamp-only version of this function.
  if m.viewed_at is not null then
    if m.media_path is not null or m.body is not null or m.thumbnail_path is not null then
      perform public.record_view_once_deletions(
        m.id, m.conversation_id, m.sender_id, me, m.type,
        m.media_path, m.thumbnail_path, 'already_viewed');
      update public.messages
         set media_path = null, body = null, thumbnail_path = null
       where id = m.id;
    end if;
    return jsonb_build_object(
      'ok', true, 'view_once', true, 'status', 'already_viewed',
      'already_viewed', true, 'viewed', true, 'viewed_at', m.viewed_at);
  end if;

  -- Expired before first open: destroy, do not return the path.
  if m.view_once_expires_at is not null and m.view_once_expires_at < now() then
    perform public.record_view_once_deletions(
      m.id, m.conversation_id, m.sender_id, me, m.type,
      m.media_path, m.thumbnail_path, 'expired');
    update public.messages
       set media_path = null, body = null, thumbnail_path = null
     where id = m.id;
    return jsonb_build_object(
      'ok', true, 'view_once', true, 'status', 'expired',
      'expired', true, 'viewed', false,
      'view_once_expires_at', m.view_once_expires_at);
  end if;

  -- First open: stamp + clear, return pre-clear path/type/bucket so
  -- the client deletes the storage object right away.
  perform public.record_view_once_deletions(
    m.id, m.conversation_id, m.sender_id, me, m.type,
    m.media_path, m.thumbnail_path, 'opened');
  update public.messages
     set viewed_at = now(), media_path = null, body = null, thumbnail_path = null
   where id = m.id
   returning viewed_at into m.viewed_at;

  return jsonb_build_object(
    'ok', true, 'view_once', true, 'status', 'opened',
    'viewed', true, 'viewed_at', m.viewed_at,
    'type', m.type, 'bucket', v_bucket,
    'media_path', m.media_path, 'thumbnail_path', m.thumbnail_path);
end $$;
revoke all on function public.mark_view_once_viewed(uuid) from public, anon;
grant execute on function public.mark_view_once_viewed(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6) Cleanup of expired, never-opened view-once rows + hourly cron.
--    Returns what it cleared (for a privileged caller / future edge
--    function); cron discards the return value but tombstones keep
--    every path recorded for later storage purge.
-- ---------------------------------------------------------------------
create or replace function public.cleanup_expired_view_once(p_limit int default 500)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_result jsonb;
begin
  -- batch captures the pre-image (paths) before clearing; tombstone
  -- insert and the clearing update both read from it in one statement.
  with batch as (
    select m.id, m.conversation_id, m.sender_id, m.type,
           m.media_path, m.thumbnail_path,
           case when m.sender_id = c.user_a then c.user_b else c.user_a end
             as recipient_id
      from public.messages m
      join public.conversations c on c.id = m.conversation_id
     where m.view_once
       and m.viewed_at is null
       and m.view_once_expires_at is not null
       and m.view_once_expires_at < now()
       and (m.media_path is not null or m.body is not null or m.thumbnail_path is not null)
     order by m.view_once_expires_at
     limit greatest(coalesce(p_limit, 500), 1)
     for update of m skip locked
  ),
  tombstones as (
    insert into public.view_once_pending_deletions
      (bucket, path, message_id, conversation_id, sender_id, recipient_id, reason)
    select case when b.type = 'voice' then 'voice-notes' else 'chat-media' end,
           b.media_path, b.id, b.conversation_id, b.sender_id, b.recipient_id, 'cleanup'
      from batch b where b.media_path is not null
    union all
    select 'chat-media', b.thumbnail_path, b.id, b.conversation_id,
           b.sender_id, b.recipient_id, 'cleanup'
      from batch b where b.thumbnail_path is not null
    on conflict (bucket, path) do nothing
    returning id
  ),
  cleared as (
    update public.messages m
       set media_path = null, body = null, thumbnail_path = null
      from batch b
     where m.id = b.id
     returning m.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'message_id', b.id, 'type', b.type,
           'bucket', case when b.type = 'voice' then 'voice-notes' else 'chat-media' end,
           'media_path', b.media_path, 'thumbnail_path', b.thumbnail_path)
         order by b.id), '[]'::jsonb)
    into v_result
    from batch b
   where exists (select 1 from cleared cl where cl.id = b.id);
  return jsonb_build_object('ok', true, 'cleared', v_result,
                            'count', jsonb_array_length(v_result));
end $$;
revoke all on function public.cleanup_expired_view_once(int) from public, anon, authenticated;
grant execute on function public.cleanup_expired_view_once(int) to service_role;

-- Hourly cleanup via pg_cron when available (verified live: pg_cron
-- 1.6.4). Idempotent: replace any previous job with the same name.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'cleanup-expired-view-once-hourly') then
      perform cron.unschedule('cleanup-expired-view-once-hourly');
    end if;
    perform cron.schedule(
      'cleanup-expired-view-once-hourly',
      '15 * * * *',
      'select public.cleanup_expired_view_once()');
  else
    raise notice 'pg_cron not installed: cleanup_expired_view_once must be called externally';
  end if;
end $$;

commit;
