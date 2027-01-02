-- علامة المايك الزرقاء للطرفين: أول ما المستلم يشغّل الفويس فعلًا
-- (عادي أو مشفر Signal) يتسجل played_at على السيرفر، فالمايك يزرق
-- عند المستلم والمرسل معًا. دي إشارة سماع مستقلة عن إيصالات القراءة:
-- قفل الإيصالات بيخفي علامتين الصح الزرق بس، ومش بيمنع المايك.
alter table public.messages
  add column if not exists played_at timestamptz;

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
    );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.mark_voice_played(uuid) from public, anon;
grant execute on function public.mark_voice_played(uuid) to authenticated;

-- فويس مرة واحدة اتفتح قبل كده = اتسمع فعلًا (المشغّل بيبدأ فورًا)،
-- فعلامته تظهر عند الطرفين من غير ما يستنى تشغيل جديد مستحيل.
update public.messages
set played_at = viewed_at
where type = 'voice'
  and view_once
  and viewed_at is not null
  and played_at is null;

-- تحديث played_at لازم يوصل لحظيًا للمرسل وهو فاتح الشات.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end;
$$;

notify pgrst, 'reload schema';
