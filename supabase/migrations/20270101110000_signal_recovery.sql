-- نسخة النشر: كود استرداد رسائلك — النسخة الاحتياطية بتتشفر على
-- الجهاز بكود الاسترداد (PBKDF2 + AES-GCM) قبل ما تطلع، والسيرفر
-- بيخزن ملح ونص مقفول بس. الكود نفسه عمره ما يوصل السيرفر.

create table if not exists public.signal_recovery (
  user_id uuid primary key,
  salt text not null,
  ciphertext text not null,
  updated_at timestamptz not null default now()
);

alter table public.signal_recovery enable row level security;

create policy signal_recovery_own on public.signal_recovery
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.signal_recovery from anon;
grant select, insert, update, delete on public.signal_recovery to authenticated;

notify pgrst, 'reload schema';
