-- DARKLINK — صوت الإشعار المختار لكل مستخدم (2026-12-06)
-- عمود profiles.notif_sound: اسم ملف الصوت (.wav) اللي يوصله في
-- الإشعارات. الافتراضي #4 «الكلاسيك» (واتساب). push-send بيقراه
-- مع كل إشعار وبيبعت channelId + sound على أساسه؛ والصوت شغال
-- دايمًا من غير مفتاح إيقاف (قرار Alex). القيم المسموحة 10 ملفات
-- في app/assets/sounds/ — وأي قيمة برّه القايمة push-send بيرجعها
-- للافتراضي.
alter table public.profiles
  add column if not exists notif_sound text not null
  default 'sound-4-wa-classic.wav';
