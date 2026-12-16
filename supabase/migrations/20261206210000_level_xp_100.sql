-- Levels/XP rework + achievements removal (Alex approved 2026-12-06).
-- Backup first: ~/workspace/goals/darklink-social-app/hidden_files/achievements-removal-backup-2026-12-06/
--
-- NEW CURVE: 100 levels. The XP step between consecutive levels grows x1.5,
-- capped at 5000 XP per step. Thresholds T(n) = total XP to reach level n:
--   T(n) = round(200 * (1.5^(n-1) - 1)) for n <= 11, then +5000 per level.
--   T2=100, T3=250, T4=475, T5=813, T6=1319, T7=2078, T8=3217, T9=4926,
--   T10=7489, T11=11333, T20=56333, T50=206333, T100=456333.
-- Notes on the numbers in the brief: the listed steps 1708/2562/3843 differ by
-- 1 XP from the cumulative-rounded thresholds used here (1709/2563/3844) — the
-- thresholds below reproduce the brief's headline totals EXACTLY (T10=7489,
-- T20=56333, T100=456333). The brief's "L50 = 210333" is a typo: the
-- formula-consistent total is 206333 (11333 + 39*5000).
--
-- XP SOURCES (unchanged): 1 per message sent, 10 per post, 1 per like
-- received on your posts. NEW anti-spam cap: at most 100 XP/day from
-- messages sent today (UTC day, same convention as ai_usage_daily);
-- messages sent before today count fully.

-- ---- level_for_xp: 1..100 from the exact threshold table ----
create or replace function public.level_for_xp(p_xp integer)
returns integer
language sql
immutable
as $function$
  select (1 + count(*))::int
  from unnest(ARRAY[100,250,475,813,1319,2078,3217,4926,7489,11333,16333,21333,26333,31333,36333,41333,46333,51333,56333,61333,66333,71333,76333,81333,86333,91333,96333,101333,106333,111333,116333,121333,126333,131333,136333,141333,146333,151333,156333,161333,166333,171333,176333,181333,186333,191333,196333,201333,206333,211333,216333,221333,226333,231333,236333,241333,246333,251333,256333,261333,266333,271333,276333,281333,286333,291333,296333,301333,306333,311333,316333,321333,326333,331333,336333,341333,346333,351333,356333,361333,366333,371333,376333,381333,386333,391333,396333,401333,406333,411333,416333,421333,426333,431333,436333,441333,446333,451333,456333]::int[]) as t(v)
  where v <= p_xp;
$function$;

-- ---- level_next_at: total XP needed for the NEXT level (null at 100) ----
create or replace function public.level_next_at(p_level integer)
returns integer
language sql
immutable
as $function$
  select case
    when p_level < 1 or p_level >= 100 then null
    else (ARRAY[100,250,475,813,1319,2078,3217,4926,7489,11333,16333,21333,26333,31333,36333,41333,46333,51333,56333,61333,66333,71333,76333,81333,86333,91333,96333,101333,106333,111333,116333,121333,126333,131333,136333,141333,146333,151333,156333,161333,166333,171333,176333,181333,186333,191333,196333,201333,206333,211333,216333,221333,226333,231333,236333,241333,246333,251333,256333,261333,266333,271333,276333,281333,286333,291333,296333,301333,306333,311333,316333,321333,326333,331333,336333,341333,346333,351333,356333,361333,366333,371333,376333,381333,386333,391333,396333,401333,406333,411333,416333,421333,426333,431333,436333,441333,446333,451333,456333]::int[])[p_level]
  end;
$function$;

-- ---- user_xp: same sources + 100/day cap on today's messages ----
create or replace function public.user_xp(p_user uuid)
returns integer
language sql
stable
security definer
set search_path to 'public'
as $function$
  select (
      (select count(*) from public.messages
        where sender_id = p_user and created_at < date_trunc('day', now()))
    + (select least(count(*), 100) from public.messages
        where sender_id = p_user and created_at >= date_trunc('day', now()))
    + (select count(*) * 10 from public.posts where author_id = p_user)
    + (select count(*) from public.post_likes l
         join public.posts p on p.id = l.post_id where p.author_id = p_user)
  )::int;
$function$;

-- ---- achievements: gone entirely (table + RPC) ----
drop table if exists public.achievements cascade;
drop function if exists public.check_achievements();
