-- DARKLINK — أسماء أصوات الإشعارات بشرطات سفلية (2026-12-06)
-- أندرويد بيرفض الشرطات (-) في أسماء موارد الصوت، فبناء EAS فشل في
-- Prebuild. غيّرنا أسماء الملفات في app/assets/sounds/ لشرطات سفلية
-- وهنا بنحدّث الافتراضي والقيم الموجودة في profiles.notif_sound.
alter table public.profiles
  alter column notif_sound set default 'sound_4_wa_classic.wav';
