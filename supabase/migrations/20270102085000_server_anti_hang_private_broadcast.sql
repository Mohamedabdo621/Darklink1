-- تخفيف حمل السيرفر 3: قنوات Broadcast خاصة.
-- user:{id} للمستلم فقط (شارة/قائمة بدل فك WAL لكل رسالة)،
-- conversation:{id} لطرفي المحادثة فقط (الكتابة/typing).
-- أي فشل في البث لا يوقف إرسال الرسالة أبدًا.
-- التراجع: rollback-private-broadcast.sql في مجلد النسخ الاحتياطية.

drop policy if exists darklink_private_broadcast_read on realtime.messages;
create policy darklink_private_broadcast_read
  on realtime.messages for select to authenticated
  using (
    realtime.topic() = 'user:' || auth.uid()::text
    or (
      realtime.topic() like 'conversation:%'
      and exists (
        select 1 from public.conversations c
         where c.id::text = substring(realtime.topic() from 14)
           and (c.user_a = auth.uid() or c.user_b = auth.uid()))
    )
  );

drop policy if exists darklink_private_broadcast_write on realtime.messages;
create policy darklink_private_broadcast_write
  on realtime.messages for insert to authenticated
  with check (
    realtime.topic() like 'conversation:%'
    and exists (
      select 1 from public.conversations c
       where c.id::text = substring(realtime.topic() from 14)
         and (c.user_a = auth.uid() or c.user_b = auth.uid()))
  );

create or replace function public.broadcast_new_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare recipient uuid;
begin
  begin
    select case when c.user_a = new.sender_id then c.user_b else c.user_a end
      into recipient
      from public.conversations c where c.id = new.conversation_id;
    if recipient is not null and recipient <> new.sender_id then
      perform realtime.send(
        jsonb_build_object('conversation_id', new.conversation_id,
                           'message_id', new.id),
        'new_message', 'user:' || recipient::text, true);
    end if;
  exception when others then
    null; -- البث تحسين فقط؛ الرسالة نفسها لا تتعطل أبدًا
  end;
  return new;
end $$;
revoke all on function public.broadcast_new_message() from public, anon, authenticated;

drop trigger if exists messages_broadcast_recipient on public.messages;
create trigger messages_broadcast_recipient
  after insert on public.messages
  for each row execute function public.broadcast_new_message();
