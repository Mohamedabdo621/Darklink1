-- Fix 42P17 infinite recursion in messages_insert policy.
-- The pending-request branch counted prior messages with a subquery on
-- public.messages itself; Postgres refuses to expand RLS policies for a
-- table already being expanded, so EVERY insert failed (even accepted
-- conversations). Count through a security-definer helper instead, which
-- reads as the table owner and never re-enters messages policies.
-- Semantics unchanged: pending requester, text only, max 3 messages.

create or replace function public.pending_request_message_count(
  p_conversation_id uuid,
  p_sender_id uuid
) returns bigint
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
    when auth.uid() is not null and auth.uid() = p_sender_id then
      (select count(*) from public.messages m
        where m.conversation_id = p_conversation_id
          and m.sender_id = p_sender_id)
    else 3
  end;
$$;

revoke all on function public.pending_request_message_count(uuid, uuid) from public;
grant execute on function public.pending_request_message_count(uuid, uuid)
  to anon, authenticated;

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
);
