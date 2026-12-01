-- DARKLINK v1.0.1 — notification prefs (item 3) + message pinning (item 9) + voice waveform (item 10)
-- 2026-12-01 — server-only columns + one SECURITY DEFINER RPC (no client change in this batch).
--
-- 1) profiles.notif_disabled text[] — notification types the user disabled
--    (settings UI already exists locally; this column is the server half
--    that push-send will respect). Values are NotificationType strings
--    ('new_message','voice_note','gift_received','purchase_success',
--    'account','security','app_update','post_like','post_comment').
--    User-updatable: profiles_guard_privileged only blocks admin/vip/code
--    columns, so a plain self-update of this column is allowed.
alter table public.profiles
  add column if not exists notif_disabled text[] not null default '{}';

-- 2) messages.is_pinned — in-chat pinned messages (item 9). The client
--    pins via set_message_pinned() below (either participant may pin any
--    message in the conversation); the guard trigger blocks direct updates
--    of other people's messages, so the RPC is the only path.
alter table public.messages
  add column if not exists is_pinned boolean not null default false;

create index if not exists messages_pinned_idx
  on public.messages (conversation_id, created_at desc)
  where is_pinned;

-- 3) messages.waveform — voice-message amplitude samples captured at
--    recording time (item 10). JSON array of numbers (expo-av metering
--    dB values, downsampled by the client). Null for old messages and
--    non-voice messages.
alter table public.messages
  add column if not exists waveform jsonb;

-- RPC: pin/unpin a message (either participant of the conversation).
create or replace function public.set_message_pinned(p_message uuid, p_pinned boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_conv uuid;
begin
  select conversation_id into v_conv from public.messages where id = p_message;
  if not found then raise exception 'message_not_found'; end if;
  if not exists (select 1 from public.conversations c
                  where c.id = v_conv
                    and (auth.uid() = c.user_a or auth.uid() = c.user_b)) then
    raise exception 'not_participant';
  end if;
  update public.messages set is_pinned = p_pinned where id = p_message;
  return true;
end $$;

grant execute on function public.set_message_pinned(uuid, boolean) to authenticated;
