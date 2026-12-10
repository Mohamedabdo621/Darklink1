-- DARKLINK — item 20 (batch 2026-12-09): view-once photos, server half
-- 2026-12-10 — messages.view_once / viewed_at / view_once_expires_at.
-- Unopened expiry: 14 days (Alex: «14 يوم تمام») — set by trigger when
-- view_once is true and no expiry was supplied.
-- Server delete-after-view is enforced by the APP: after
-- mark_view_once_viewed() the app deletes the media object via media-sign
-- (op=delete) and deletes the message row; the RPC only records the view.
-- Viewing timer (15s, press-hold pauses) + FLAG_SECURE are app-side.
alter table public.messages
  add column if not exists view_once boolean not null default false;
alter table public.messages
  add column if not exists viewed_at timestamptz;
alter table public.messages
  add column if not exists view_once_expires_at timestamptz;

-- Default the 14-day unopened expiry on insert/update when view_once is set.
create or replace function public.messages_view_once_expiry()
returns trigger
language plpgsql as $$
begin
  if new.view_once and new.view_once_expires_at is null then
    new.view_once_expires_at := now() + interval '14 days';
  end if;
  return new;
end $$;

drop trigger if exists messages_view_once_expiry_trg on public.messages;
create trigger messages_view_once_expiry_trg
  before insert or update on public.messages
  for each row execute function public.messages_view_once_expiry();

-- Mark a view-once message as viewed. Caller must be the RECIPIENT
-- (a conversation party who is not the sender). Returns viewed state.
create or replace function public.mark_view_once_viewed(p_message uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    m public.messages%rowtype;
    conv public.conversations%rowtype;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select * into m from public.messages where id = p_message;
    if not found then raise exception 'not_found'; end if;
    select * into conv from public.conversations where id = m.conversation_id;
    if conv is null or (conv.user_a <> me and conv.user_b <> me) then
      raise exception 'forbidden';
    end if;
    if m.sender_id = me then raise exception 'not_recipient'; end if;
    if not coalesce(m.view_once, false) then
      return jsonb_build_object('ok', true, 'view_once', false);
    end if;
    update public.messages
       set viewed_at = coalesce(viewed_at, now())
     where id = p_message;
    return jsonb_build_object('ok', true, 'view_once', true, 'viewed', true);
end $$;

grant execute on function public.mark_view_once_viewed(uuid) to authenticated;
