-- البند 106 (ملاحظات زي انستجرام): ملاحظة قصيرة (60 حرف كحد أقصى)
-- فوق الصورة في صف الستوري في الرئيسية، بتختفي بعد 24 ساعة؛
-- ملاحظة نشطة واحدة لكل مستخدم (unique على user_id)؛ الرؤية
-- للمتابِعين بس (زي انستجرام) + صاحب الملاحظة نفسه.
create table if not exists public.profile_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  text varchar(60) not null
    check (char_length(text) >= 1 and char_length(text) <= 60),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  unique (user_id)
);

alter table public.profile_notes enable row level security;

-- القراءة: صاحب الملاحظة + متابِعوه بس
create policy profile_notes_read on public.profile_notes for select using (
  auth.uid() = user_id
  or exists (
    select 1 from public.follows
    where follower_id = auth.uid()
      and following_id = profile_notes.user_id
  )
);

-- الكتابة/التعديل/الحذف: صاحب الملاحظة بس
create policy profile_notes_insert on public.profile_notes for insert
  with check (auth.uid() = user_id);
create policy profile_notes_update on public.profile_notes for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy profile_notes_delete on public.profile_notes for delete
  using (auth.uid() = user_id);
