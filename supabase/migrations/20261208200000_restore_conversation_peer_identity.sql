-- DARKLINK — restore conversation_peer_identity (2026-12-08)
-- The Ghost-mode removal (20261206190000) dropped this function, but the
-- app still calls it for EVERY 1:1 chat (getConversationPeer in
-- src/lib/e2ee.ts): without it every chat shows "not encrypted" and
-- messages can neither encrypt nor decrypt, even when the peer HAS a key.
-- Simplified post-Ghost version: single public identity per user, so the
-- peer is just the other user in the conversation. No ghost references
-- (my_ghost_id / ghost_owner / is_ghost / scope are all gone).

-- == STMT ==

create or replace function public.conversation_peer_identity(p_conversation uuid)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  c public.conversations%rowtype;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into c from public.conversations where id = p_conversation;
  if not found then return null; end if;
  if c.user_a = me then return c.user_b; end if;
  if c.user_b = me then return c.user_a; end if;
  return null;
end $$;

grant execute on function public.conversation_peer_identity(uuid) to authenticated;

-- == STMT ==

insert into supabase_migrations.schema_migrations (version, name)
values ('20261208200000', 'restore_conversation_peer_identity')
on conflict (version) do nothing;
