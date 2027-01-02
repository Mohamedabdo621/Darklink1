-- DARKLINK — سجل تدقيق + منع تكرار على السيرفر.
-- محضّرة ومش منشورة بعد: تُنشر مع دفعة البناء الجاية بعد فحصها.
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users (id) on delete set null,
  action text not null check (char_length(action) <= 80),
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.audit_log enable row level security;
revoke all on public.audit_log from anon;
grant insert, select on public.audit_log to authenticated;
drop policy if exists audit_insert_own on public.audit_log;
create policy audit_insert_own on public.audit_log
  for insert to authenticated
  with check (actor_id = auth.uid());
drop policy if exists audit_select_own on public.audit_log;
create policy audit_select_own on public.audit_log
  for select to authenticated
  using (actor_id = auth.uid());
create index if not exists audit_log_actor_time_idx
  on public.audit_log (actor_id, created_at desc);

create table if not exists public.idempotency_keys (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null check (char_length(key) <= 120),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '1 day'),
  primary key (user_id, key)
);
alter table public.idempotency_keys enable row level security;
revoke all on public.idempotency_keys from anon;
grant insert, select, delete on public.idempotency_keys to authenticated;
drop policy if exists idempotency_own on public.idempotency_keys;
create policy idempotency_own on public.idempotency_keys
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
create index if not exists idempotency_keys_expiry_idx
  on public.idempotency_keys (expires_at);
