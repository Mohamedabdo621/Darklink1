-- DARKLINK — item 2 (batch 2026-12-09): delete WA sounds 4/5/6, default -> #7 bird
-- 2026-12-10 — server half: profiles.notif_sound default + migrate existing rows.
-- App half (picker, bundled files, channels) rides in the 1.1.0 build.
alter table public.profiles
  alter column notif_sound set default 'sound_7_bird.wav';

update public.profiles
   set notif_sound = 'sound_7_bird.wav'
 where notif_sound in (
   'sound_4_wa_classic.wav',
   'sound_5_wa_pop.wav',
   'sound_6_wa_trio.wav'
 );
