-- نسخة النشر: مسح آثار نظام التشفير القديم نهائيًا (قرار أليكس
-- 2027-01-01: مفيش أي آثار لتجارب). الرسائل المشفرة بالنظام
-- القديم غير قابلة للقراءة أصلًا من ساعة إزالة مكتبته.
-- نظام سيجنال الجديد بيتبني نضيف بجداوله الخاصة بعد كده.

delete from public.messages where enc_version > 0;

drop table if exists public.e2ee_devices;
drop table if exists public.e2ee_keys;

notify pgrst, 'reload schema';
