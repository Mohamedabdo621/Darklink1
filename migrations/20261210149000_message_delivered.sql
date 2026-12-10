-- DARKLINK — item 55 (batch 2026-12-09): message ticks, server half
-- 2026-12-10 — messages.delivered_at + mark_message_delivered().
-- Exact call the app uses (agent D): when a message ARRIVES on the
-- recipient's device (even if the chat isn't open):
--   supabase.rpc('mark_message_delivered', { p_message: <message uuid> })
-- Caller must be the RECIPIENT (a conversation party who is not the sender).
-- Read receipts stay as today: mark_conversation_read sets read_at when the
-- recipient opens the chat. Ticks: 1 grey = sent, 2 grey = delivered_at set,
-- 2 lavender = read_at set.
alter table public.messages
  add column if not exists delivered_at timestamptz;

create or replace function public.mark_message_delivered(p_message uuid)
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
    update public.messages
       set delivered_at = coalesce(delivered_at, now())
     where id = p_message;
    return jsonb_build_object('ok', true, 'delivered', true);
end $$;

grant execute on function public.mark_message_delivered(uuid) to authenticated;
