-- DARKLINK — item 53 (batch 2026-12-09): E2EE stage 2, server half
-- 2026-12-10 — encrypted private-key backup so a reinstall doesn't lose old
-- messages. The blob is encrypted client-side with a user secret (passphrase);
-- the server stores it opaquely and can never read the key. RLS: owner only.
-- Safety numbers / verification UI and key rotation are app-side (agent D).
create table if not exists public.e2ee_key_backups (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  encrypted_blob text not null,
  created_at timestamptz not null default now()
);

alter table public.e2ee_key_backups enable row level security;

drop policy if exists e2ee_key_backups_select_own on public.e2ee_key_backups;
create policy e2ee_key_backups_select_own on public.e2ee_key_backups
  for select using (auth.uid() = user_id);

drop policy if exists e2ee_key_backups_insert_own on public.e2ee_key_backups;
create policy e2ee_key_backups_insert_own on public.e2ee_key_backups
  for insert with check (auth.uid() = user_id);

drop policy if exists e2ee_key_backups_update_own on public.e2ee_key_backups;
create policy e2ee_key_backups_update_own on public.e2ee_key_backups
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
