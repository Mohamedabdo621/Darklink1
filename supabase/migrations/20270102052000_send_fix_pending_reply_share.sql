-- إصلاح إرسال 2027-01-02:
-- 1) رد الطرف المستقبِل على طلب معلّق يقبله تلقائيًا (الرد = قبول)،
--    قبل كده سياسة الإدخال كانت بتمنعه تمامًا فالإرسال شكله بايظ.
-- 2) كارت مشاركة منشور في طلب معلّق مسموح ضمن حد 3 رسائل الطلب،
--    قبل كده النص بس فمشاركة منشور لشخص جديد كانت بتفشل دايمًا.

create or replace function public.accept_request_on_reply()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  update public.conversations
     set request_state = 'accepted', requested_by = null
   where id = new.conversation_id
     and request_state = 'pending'
     and requested_by is not null
     and requested_by <> new.sender_id;
  return new;
end
$function$;

drop trigger if exists messages_accept_request_on_reply on public.messages;
create trigger messages_accept_request_on_reply
  before insert on public.messages
  for each row execute function public.accept_request_on_reply();

alter policy messages_insert on public.messages
with check (
  owns_identity(sender_id)
  and exists (
    select 1 from conversations c
    where c.id = messages.conversation_id
      and (owns_identity(c.user_a) or owns_identity(c.user_b))
      and not is_blocked_pair(c.user_a, c.user_b)
      and (
        c.request_state = 'accepted'
        or (
          c.request_state = 'pending'
          and (
            -- المستقبِل بيرد: الرد قبول تلقائي بالتريجر فوق
            c.requested_by <> auth.uid()
            or (
              c.requested_by = auth.uid()
              and messages.type in ('text', 'post')
              and pending_request_message_count(c.id, auth.uid()) < 3
            )
          )
        )
      )
  )
  and (type <> 'post' or shared_post_id is not null)
  and (
    shared_post_id is null
    or exists (
      select 1 from posts p
      where p.id = messages.shared_post_id
        and not p.is_hidden
        and can_view_account(auth.uid(), owner_of(p.author_id))
        and not is_blocked_pair(auth.uid(), owner_of(p.author_id))
    )
  )
);
