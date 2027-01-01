-- إصلاح بحث الأشخاص (2027-01-01، بموافقة Alex «ابدأ التنفيذ»):
-- العطل: discover_profiles كانت security_invoker=true، فخضعت لسياسة
-- profiles_self_read (تشوف حسابك بس) وهي أصلًا بتستبعد حسابك،
-- فكانت النتيجة صفر دايمًا لأي مستخدم رغم وجود حسابات قابلة للاكتشاف.
-- الإصلاح: ترجع بصلاحيات مالكها زي تصميمها (الفلترة جواها:
-- discoverability='all' + identity_mode='public' + بلا محظورين +
-- بلا حسابك)، وقراءة فقط للمسجلين — كانت مفتوحة كتابة/حذف للكل.
alter view public.discover_profiles set (security_invoker = false);

revoke all on public.discover_profiles from anon, authenticated;
grant select on public.discover_profiles to authenticated;

notify pgrst, 'reload schema';
