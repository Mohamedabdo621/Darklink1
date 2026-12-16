-- DARKLINK E2EE fix (2026-12-16)
-- ١) مفتاح مستقل لكل جهاز (e2ee_devices) — إعادة التثبيت = جهاز جديد
--    يترفع، والمرسل يلفّ مفتاح الرسالة للأجهزة النشطة الحالية بس.
-- ٢) نسخة احتياطية مشفرة للمفاتيح (e2ee_key_backup) — الخادم يشوف
--    ملح + نص مشفر بس، الفك بعبارة مرور/كود استرداد عند العميل.
-- e2ee_keys القديم يفضل زي ما هو (مفتاح الهوية للرسايل v1 والتوافق).

create table if not exists public.e2ee_devices (
    identity_id uuid not null,
    device_id text not null,
    public_key text not null,
    label text,
    created_at timestamptz not null default now(),
    last_seen_at timestamptz not null default now(),
    revoked_at timestamptz,
    primary key (identity_id, device_id)
);

alter table public.e2ee_devices enable row level security;

drop policy if exists e2ee_devices_read on public.e2ee_devices;
create policy e2ee_devices_read on public.e2ee_devices
    for select to authenticated using (true);

drop policy if exists e2ee_devices_insert_own on public.e2ee_devices;
create policy e2ee_devices_insert_own on public.e2ee_devices
    for insert to authenticated with check (public.owns_identity(identity_id));

drop policy if exists e2ee_devices_update_own on public.e2ee_devices;
create policy e2ee_devices_update_own on public.e2ee_devices
    for update to authenticated
    using (public.owns_identity(identity_id))
    with check (public.owns_identity(identity_id));

drop policy if exists e2ee_devices_delete_own on public.e2ee_devices;
create policy e2ee_devices_delete_own on public.e2ee_devices
    for delete to authenticated using (public.owns_identity(identity_id));

create table if not exists public.e2ee_key_backup (
    identity_id uuid primary key,
    salt text not null,
    nonce text not null,
    ciphertext text not null,
    kdf_iterations int not null,
    updated_at timestamptz not null default now()
);

alter table public.e2ee_key_backup enable row level security;

drop policy if exists e2ee_key_backup_own on public.e2ee_key_backup;
create policy e2ee_key_backup_own on public.e2ee_key_backup
    for all to authenticated
    using (public.owns_identity(identity_id))
    with check (public.owns_identity(identity_id));

insert into supabase_migrations.schema_migrations (version, name)
values ('20261216053000', 'e2ee_fix')
on conflict (version) do nothing;
