-- تخفيف حمل السيرفر 4: مجموع غير المقروء برقم واحد من الخادم
-- بدل جلب 200 محادثة + عدّها على الجهاز مع كل رسالة.
-- نفس دلالة العميل: أحدث محادثة لكل طرف، غير المخفية عني،
-- وغير المقروء = من غيري وبعد علامة قراءتي (أو read_at فارغ).
create or replace function public.get_unread_total()
returns bigint language sql stable security definer set search_path = public as $$
  with mine as (
    select c.*,
           case when c.user_a = auth.uid() then c.user_b else c.user_a end as peer,
           case when c.user_a = auth.uid() then c.read_a_at else c.read_b_at end as my_read_at
      from public.conversations c
     where auth.uid() is not null
       and (c.user_a = auth.uid() or c.user_b = auth.uid())
       and not (coalesce(c.hidden_for, '{}'::uuid[]) @> array[auth.uid()])
  ),
  latest as (
    select distinct on (peer) * from mine
     order by peer, last_message_at desc nulls last
  )
  select coalesce(count(m.id), 0)
    from latest l
    join public.messages m
      on m.conversation_id = l.id
     and m.sender_id <> auth.uid()
     and ((l.my_read_at is null and m.read_at is null)
          or (l.my_read_at is not null and m.created_at > l.my_read_at));
$$;
revoke all on function public.get_unread_total() from public, anon;
grant execute on function public.get_unread_total() to authenticated;
