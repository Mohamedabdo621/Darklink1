-- نسخة النشر: بروتوكول سيجنال — جداول نضيفة من الصفر.
-- السيرفر بيخزن مفاتيح عامة وظروف مقفولة بس، عمره ما يشوف محتوى.

create table if not exists public.signal_identities (
  user_id uuid not null,
  device_id int not null default 1,
  identity jsonb not null,
  registration_id int not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, device_id)
);

create table if not exists public.signal_prekeys (
  user_id uuid not null,
  device_id int not null default 1,
  type text not null check (type in ('ecPreKey','ecSignedPreKey','kemOneTimePreKey','kemLastResortPreKey')),
  key_id int not null,
  public_key text not null,
  signature text,
  created_at timestamptz not null default now(),
  primary key (user_id, device_id, type, key_id)
);

create table if not exists public.signal_envelopes (
  id uuid primary key default gen_random_uuid(),
  target_user_id uuid not null,
  target_device_id int not null default 1,
  sender_user_id uuid not null,
  sender_device_id int not null default 1,
  ciphertext text not null,
  message_type text not null,
  delivery_class text,
  content_kind text,
  client_message_id text,
  envelope_timestamp bigint not null,
  created_at timestamptz not null default now()
);
create unique index if not exists signal_envelopes_dedup_uidx
  on public.signal_envelopes (sender_user_id, client_message_id)
  where client_message_id is not null;
create index if not exists signal_envelopes_target_idx
  on public.signal_envelopes (target_user_id, target_device_id, created_at);

alter table public.signal_identities enable row level security;
alter table public.signal_prekeys enable row level security;
alter table public.signal_envelopes enable row level security;

-- الهويات والمفاتيح العامة: قراءة للمسجلين، كتابة لصاحبها بس
create policy signal_identities_read on public.signal_identities
  for select to authenticated using (true);
create policy signal_identities_write on public.signal_identities
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy signal_prekeys_read on public.signal_prekeys
  for select to authenticated using (true);
create policy signal_prekeys_write on public.signal_prekeys
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- الظروف: تبعت من حسابك، وتقرا وتمسح اللي جايلك بس
create policy signal_envelopes_insert on public.signal_envelopes
  for insert to authenticated with check (sender_user_id = auth.uid());
create policy signal_envelopes_read on public.signal_envelopes
  for select to authenticated using (target_user_id = auth.uid());
create policy signal_envelopes_delete on public.signal_envelopes
  for delete to authenticated using (target_user_id = auth.uid());

revoke all on public.signal_identities, public.signal_prekeys, public.signal_envelopes from anon;
grant select, insert, update, delete
  on public.signal_identities, public.signal_prekeys, public.signal_envelopes
  to authenticated;

notify pgrst, 'reload schema';
