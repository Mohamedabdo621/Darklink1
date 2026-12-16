-- Birthdate: compact row + smooth wheels in app; server allows changing an
-- already-set birthdate at most twice per calendar month (Alex 2026-12-16).
-- Previously guard_privileged_profile_columns blocked ANY birthdate change
-- after first assignment. First assignment (complete-profile) stays free.
begin;

alter table public.profiles
  add column if not exists birthdate_change_count int not null default 0,
  add column if not exists birthdate_change_month date;

create or replace function public.guard_privileged_profile_columns()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_month date := date_trunc('month', current_date)::date;
  v_count int;
begin
  if current_user = 'postgres' then return new; end if;

  if tg_op = 'INSERT' then
    if new.email ilike '%+team%' then
      raise exception 'privileged_profile_column';
    end if;
    if new.birthdate is not null
       and new.birthdate > (current_date - interval '16 years') then
      raise exception 'underage';
    end if;
    new.is_admin := false;
    new.is_suspended := false;
    new.suspension_reason := null;
    new.suspension_expires_at := null;
    new.public_id := public.generate_public_id();
    new.birthdate_change_count := 0;
    new.birthdate_change_month := null;
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;

  -- UPDATE: privileged columns stay frozen (birthdate handled below).
  if old.is_admin is distinct from new.is_admin
     or old.is_suspended is distinct from new.is_suspended
     or old.suspension_reason is distinct from new.suspension_reason
     or old.suspension_expires_at is distinct from new.suspension_expires_at
     or old.email is distinct from new.email
     or old.public_id is distinct from new.public_id
     or old.public_code is distinct from new.public_code
     or old.anonymous_alias is distinct from new.anonymous_alias
     or old.created_at is distinct from new.created_at
  then
    raise exception 'privileged_profile_column';
  end if;

  if old.birthdate is null then
    -- First assignment (complete-profile): free, server-side 16+ check.
    if new.birthdate is not null
       and new.birthdate > (current_date - interval '16 years') then
      raise exception 'underage';
    end if;
    new.birthdate_change_count := old.birthdate_change_count;
    new.birthdate_change_month := old.birthdate_change_month;
  elsif new.birthdate is distinct from old.birthdate then
    if new.birthdate is null then
      raise exception 'privileged_profile_column';
    end if;
    if new.birthdate > (current_date - interval '16 years') then
      raise exception 'underage';
    end if;
    v_count := case
      when old.birthdate_change_month = v_month
        then coalesce(old.birthdate_change_count, 0)
      else 0
    end;
    if v_count >= 2 then
      raise exception 'birthdate_change_limit';
    end if;
    new.birthdate_change_month := v_month;
    new.birthdate_change_count := v_count + 1;
  else
    -- Counter columns are server-owned; client edits are ignored.
    new.birthdate_change_count := old.birthdate_change_count;
    new.birthdate_change_month := old.birthdate_change_month;
  end if;

  return new;
end
$function$;

-- Remaining changes this month for the signed-in user (2 when untouched).
create or replace function public.birthdate_changes_left()
returns int
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
    when p.id is null then 2
    when p.birthdate_change_month = date_trunc('month', current_date)::date
      then greatest(0, 2 - coalesce(p.birthdate_change_count, 0))
    else 2
  end
  from (select 1) s
  left join public.profiles p on p.id = auth.uid()
$$;
revoke all on function public.birthdate_changes_left() from public, anon;
grant execute on function public.birthdate_changes_left() to authenticated;

commit;
