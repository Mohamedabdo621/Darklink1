-- View-once video (server only, 2026-12-16)
-- Alex added view-once for chat video too. Follows
-- 20261216051000_view_once_hardening.sql, which limited view_once to
-- image/voice. This migration:
--   * widens messages_view_once_type_check to image/voice/video
--     (text and everything else stay rejected);
--   * makes the bucket mapping in mark_view_once_viewed explicit:
--     voice -> voice-notes, image/video -> chat-media.
-- record_view_once_deletions and cleanup_expired_view_once already map
-- every non-voice type to chat-media, so video tombstones/cleanup land
-- in chat-media with no change needed there.
begin;

-- ---------------------------------------------------------------------
-- 1) view_once for image / voice / video
-- ---------------------------------------------------------------------
alter table public.messages
  drop constraint if exists messages_view_once_type_check;
alter table public.messages
  add constraint messages_view_once_type_check
  check (not view_once or type in ('image', 'voice', 'video'));

-- ---------------------------------------------------------------------
-- 2) mark_view_once_viewed: same body as 20261216051000, with the
--    bucket case spelled out for video (chat-media).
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

  v_bucket := case
    when m.type = 'voice' then 'voice-notes'
    when m.type in ('image', 'video') then 'chat-media'
    else 'chat-media'
  end;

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

commit;
