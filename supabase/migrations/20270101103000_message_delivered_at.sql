-- وقت وصول الرسالة لجهاز المستقبل: العلامة التانية حقيقة مسجلة
-- مش تخمين من الحضور.
alter table public.messages
  add column if not exists delivered_at timestamptz;

-- المستقبل وحده يعلّم رسائل محادثاته بالوصول، مرة واحدة.
create or replace function public.mark_messages_delivered(p_conversation_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  if auth.uid() is null then
    return 0;
  end if;
  update public.messages m
  set delivered_at = now()
  where m.conversation_id = p_conversation_id
    and m.sender_id <> auth.uid()
    and m.delivered_at is null
    and exists (
      select 1 from public.conversations c
      where c.id = p_conversation_id
        and (c.user_a = auth.uid() or c.user_b = auth.uid())
    );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.mark_messages_delivered(uuid) from public, anon;
grant execute on function public.mark_messages_delivered(uuid) to authenticated;

notify pgrst, 'reload schema';
