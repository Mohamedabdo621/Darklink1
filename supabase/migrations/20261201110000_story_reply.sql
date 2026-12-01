-- ردود الستوري في الشات: مرجع للستوري الأصلية عشان تتعرض كمعاينة مصغّرة
-- (صورة/نص) والضغطة عليها تفتح الستوري. الردود القديمة (من غير story_id)
-- تفضل زي ما هي. ON DELETE SET NULL: لو الستوري اتمسحت، الرسالة تفضل.
alter table public.messages
  add column if not exists story_id uuid references public.stories (id) on delete set null;

create index if not exists messages_story_id
  on public.messages (story_id);
