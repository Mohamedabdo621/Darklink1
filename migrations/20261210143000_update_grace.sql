-- DARKLINK — item 17 (batch 2026-12-09): in-app update screen, 3-day grace
-- 2026-12-10 — server-side first-seen tracking per user per version.
-- The countdown is invisible (recorded here only); the app reads the
-- first_seen_at returned by record_update_seen() to decide forced vs grace.
-- Forced screen wording (app): «لازم تحدّث عشان تستخدم التطبيق» only.
create table if not exists public.update_grace (
  user_id uuid not null references public.profiles (id) on delete cascade,
  version text not null,
  first_seen_at timestamptz not null default now(),
  primary key (user_id, version)
);

alter table public.update_grace enable row level security;

drop policy if exists update_grace_read_own on public.update_grace;
create policy update_grace_read_own on public.update_grace
  for select using (auth.uid() = user_id);

drop policy if exists update_grace_insert_own on public.update_grace;
create policy update_grace_insert_own on public.update_grace
  for insert with check (auth.uid() = user_id);

-- Record first sight of a version for the caller; returns first_seen_at.
-- Later calls for the same version return the ORIGINAL time (upsert keeps it).
create or replace function public.record_update_seen(p_version text)
returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    seen timestamptz;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    if p_version is null or btrim(p_version) = '' then
      raise exception 'bad_version';
    end if;
    insert into public.update_grace (user_id, version)
    values (me, p_version)
    on conflict (user_id, version) do nothing
    returning first_seen_at into seen;
    if seen is null then
      select first_seen_at into seen
        from public.update_grace
       where user_id = me and version = p_version;
    end if;
    return seen;
end $$;

grant execute on function public.record_update_seen(text) to authenticated;
