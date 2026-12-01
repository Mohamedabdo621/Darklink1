-- DARKLINK — ثيم كلاسيك داكن: السماح بقيمة 'classic' في تفضيل الثيم
-- (كان الـ CHECK محصورًا في 'light' / 'dark' / 'system' فقط).
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_theme_preference_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_theme_preference_check
  CHECK ((theme_preference IS NULL) OR (theme_preference = ANY (ARRAY['light'::text, 'dark'::text, 'system'::text, 'classic'::text])));
