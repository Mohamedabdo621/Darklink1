-- وقت سماع المستلم للفويس فعلًا (تشغيل، مش مجرد فتح الشات):
-- علامة المايك الزرقاء زي واتساب.
alter table public.messages
  add column if not exists played_at timestamptz;

-- المستقبل وحده يعلّم فويس وصله إنه اتسمع، مرة واحدة، وبس لو
-- إيصالات القراءة مفعّلة عند الطرفين (زي علامتين الصح الزرق).
create or replace function public.mark_voice_played(p_message_id uuid)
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
  set played_at = now()
  where m.id = p_message_id
    and m.type = 'voice'
    and m.sender_id <> auth.uid()
    and m.played_at is null
    and exists (
      select 1 from public.conversations c
      where c.id = m.conversation_id
        and (c.user_a = auth.uid() or c.user_b = auth.uid())
    )
    and coalesce((select read_receipts from public.profiles where id = auth.uid()), true)
    and coalesce((select read_receipts from public.profiles where id = m.sender_id), true);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.mark_voice_played(uuid) from public, anon;
grant execute on function public.mark_voice_played(uuid) to authenticated;

notify pgrst, 'reload schema';
