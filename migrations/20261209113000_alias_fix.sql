-- Alias fix (plan item 13, part B — DB half, 2026-12-09)
-- 1) Stop generating Shadow/Ghost aliases for new signups.
-- 2) One-time backfill: accounts that have a username get anonymous_alias := username,
--    so home/profile show @username instead of the generated alias.
-- App half (handle = username ?? anonymous_alias in home + profile, username field in
-- complete-profile step 1) still needs a build; the backfill alone is visible immediately
-- because home/profile currently render @{anonymous_alias}.

create or replace function public.generate_alias()
returns text
language plpgsql
as $function$
declare
    words text[] := array['Unknown','Phantom','Echo',
                          'Nebula','Onyx','Raven','Vortex','Zenith'];
    candidate text;
begin
    loop
        candidate := words[1 + floor(random() * array_length(words, 1))::int]
                     || '_' || (100 + floor(random() * 900)::int)::text;
        exit when not exists (
            select 1 from public.profiles where anonymous_alias = candidate);
    end loop;
    return candidate;
end $function$;

update public.profiles
set anonymous_alias = username
where username is not null
  and username <> ''
  and anonymous_alias is distinct from username;
