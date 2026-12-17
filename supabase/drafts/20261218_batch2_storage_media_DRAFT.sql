-- =====================================================================
-- DRAFT — DO NOT APPLY. مسودة محلية فقط (2026-12-17)، لم تُطبق على
-- أي قاعدة حية ولم تُختبر على Supabase تجريبي.
--
-- الغرض: Batch 2 (خمسة قرارات معلقة من Alex منذ 2026-12-14) +
-- حدود Storage + جدول حصة رفع B2 + افتراضي صوت «بلبل».
-- كل قسم معلّم برقم القرار؛ الأقسام قابلة للفصل والتعليق منفردة.
-- قبل أي تطبيق حي لازم:
--   1) قرار Alex الصريح على كل قسم مرقّم (1..5).
--   2) جرد حي حديث: صلاحيات anon الفعلية على الجداول والدوال
--      (الفحص قال ~40 جدولًا و~85 دالة SECURITY DEFINER — الأسماء
--      الحية قد تختلف عن ملفات migrations المحلية).
--   3) تجربة على نسخة/مشروع تجريبي + فحص التطبيق مسجلًا وخارجًا
--      (فحص التحديث قبل الدخول، تسجيل، بروفايل عام، دعم/بلاغات
--      لحساب موقوف) قبل الإنتاج.
--   4) ترتيب النشر: هذه الـ migration أولًا، بعدين media-sign
--      وpush-send المعدّلين محليًا، بعد نسخة تطبيق تبعت sizeBytes
--      وتخزّن مسار الرفع العشوائي المرجع من media-sign.
-- =====================================================================

begin;

-- =====================================================================
-- قسم 0 — بلا قرار معلق (إصلاحات محسومة سابقًا، لسه محتاجة إذن تطبيق)
-- =====================================================================

-- 0أ) صوت الإشعار الافتراضي «بلبل» بدل sound_4_wa_classic.wav
--     المحذوف، وتحويل الاختيارات المحفوظة للأصوات المحذوفة 4/5/6.
alter table public.profiles
  alter column notif_sound set default 'sound_7_bird.wav';
update public.profiles
   set notif_sound = 'sound_7_bird.wav'
 where notif_sound in (
   'sound_4_wa_classic.wav', 'sound_5_wa_pop.wav', 'sound_6_wa_trio.wav');

-- 0ب) سجل حصة رفع الوسائط — media-sign بيعدّ منه آخر 24 ساعة
--     (300 رفعة / 500MiB لكل مستخدم يوميًا). service_role فقط.
create table if not exists public.media_upload_ledger (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null,
  bucket     text not null,
  size_bytes bigint not null check (size_bytes > 0),
  created_at timestamptz not null default now()
);
create index if not exists media_upload_ledger_user_time_idx
  on public.media_upload_ledger (user_id, created_at desc);
alter table public.media_upload_ledger enable row level security;
revoke all on public.media_upload_ledger from public, anon, authenticated;
grant all on public.media_upload_ledger to service_role;
-- تنظيف أسبوعي للسجلات القديمة (نفس نمط cleanup view-once).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'media-upload-ledger-cleanup') then
      perform cron.unschedule('media-upload-ledger-cleanup');
    end if;
    perform cron.schedule(
      'media-upload-ledger-cleanup', '30 3 * * 0',
      'delete from public.media_upload_ledger where created_at < now() - interval ''7 days''');
  end if;
end $$;

-- 0ج) فهرس لفحص انتهاء «مرة واحدة» في media-sign من غير مسح كامل.
create index if not exists messages_view_once_media_path_idx
  on public.messages (media_path) where view_once;

-- 0د) حدود حجم/MIME لحاويات Supabase Storage (الملفات القديمة
--     والرفع المباشر). ملحوظة: حد الحاوية رقم واحد لكل الأنواع —
--     السقف لكل نوع مطبق في media-sign لملفات B2؛ هنا السقف هو
--     أكبر نوع مسموح في الحاوية.
update storage.buckets
   set file_size_limit = 5 * 1024 * 1024,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
 where id = 'avatars';
update storage.buckets
   set file_size_limit = 50 * 1024 * 1024,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'video/mp4']
 where id in ('post-media', 'stories');
update storage.buckets
   set file_size_limit = 51 * 1024 * 1024,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'application/octet-stream']
 where id = 'chat-media';
update storage.buckets
   set file_size_limit = 11 * 1024 * 1024,
       allowed_mime_types = array['audio/mp4', 'audio/mpeg', 'application/octet-stream']
 where id = 'voice-notes';
-- payment-proofs: إثباتات دفع قديمة (المحفظة اتشالت 2026-12-06،
-- ومفيش استخدام في العميل الحالي). PDF محطوط احتياطيًا — قرار:
-- لو الحاوية ميتة فعلًا، الأفضل حذفها بعد التحقق الحي بدل تقييدها.
update storage.buckets
   set file_size_limit = 10 * 1024 * 1024,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
 where id = 'payment-proofs';
-- تحقق قبل التطبيق (لا تنفذ عمياني): الحاويات الخمسة اتعملت
-- public=false في الـ migrations؛ لو أي واحدة public=true حيًا،
-- إغلاقها قرار منفصل لأنه ممكن يكسر روابط عامة شغالة.
--   select id, public, file_size_limit, allowed_mime_types
--     from storage.buckets;

-- =====================================================================
-- قرار 1 — الموقوف ممنوع من الكتابة خادميًا
-- التوصية المعروضة على Alex: حظر كامل، والدعم والبلاغات تفضل شغالة.
-- التنفيذ هنا: سياسات RLS مقيّدة (restrictive) على الكتابة المباشرة
-- في جداول المحتوى، من غير لمس support_tickets / reports /
-- post_reports. ⚠️ حدود معروفة: دوال SECURITY DEFINER بتتجاوز RLS
-- (المالك postgres)، فأي كتابة عبر RPC مش هتتحظر بالسياسات دي —
-- الحظر الكامل محتاج فحص is_suspended جوه دوال الكتابة نفسها أو
-- قائمة RPCs مفحوصة حيًا. لا تدّعي «حظر كامل» قبل سد الفجوة دي.
-- =====================================================================
create or replace function public.caller_is_suspended()
returns boolean
language sql
security definer
set search_path to 'public'
stable
as $$
  select coalesce((
    select bool_or(p.is_suspended)
      from public.profiles p
     where p.id = auth.uid() or p.owner_id = auth.uid()
  ), false);
$$;
revoke all on function public.caller_is_suspended() from public, anon;
grant execute on function public.caller_is_suspended()
  to authenticated, service_role;

do $$
declare
  t text;
  cmd text;
begin
  foreach t in array array[
    'posts', 'post_comments', 'post_likes', 'post_reposts',
    'saved_posts', 'stories', 'story_comments', 'story_likes',
    'messages', 'message_reactions', 'follows', 'follow_requests',
    'poll_votes', 'profile_visits', 'profiles'
  ] loop
    if to_regclass('public.' || t) is null then
      raise notice 'skip missing table %', t;
      continue;
    end if;
    foreach cmd in array array['insert', 'update', 'delete'] loop
      -- profiles: تحديث بس (الحذف/الإدخال ليهم مساراتهم الخاصة).
      if t = 'profiles' and cmd <> 'update' then
        continue;
      end if;
      execute format(
        'drop policy if exists suspended_no_%s on public.%I', cmd, t);
      if cmd = 'insert' then
        execute format(
          'create policy suspended_no_insert on public.%I '
          'as restrictive for insert to authenticated '
          'with check (not public.caller_is_suspended())', t);
      elsif cmd = 'update' then
        execute format(
          'create policy suspended_no_update on public.%I '
          'as restrictive for update to authenticated '
          'using (not public.caller_is_suspended()) '
          'with check (not public.caller_is_suspended())', t);
      else
        execute format(
          'create policy suspended_no_delete on public.%I '
          'as restrictive for delete to authenticated '
          'using (not public.caller_is_suspended())', t);
      end if;
    end loop;
  end loop;
end $$;
-- رفع Storage المباشر للموقوف (B2 بيعدّي على media-sign — فحص
-- الإيقاف هناك قرار إضافي لو Alex اختار الحظر الكامل).
drop policy if exists suspended_no_storage_insert on storage.objects;
create policy suspended_no_storage_insert on storage.objects
  as restrictive for insert to authenticated
  with check (not public.caller_is_suspended());

-- =====================================================================
-- قرار 2 — البروفايلات العامة بتسجيل دخول بس
-- التوصية: أيوه. get_public_profile(_by_code) تبقى للمتصلين بس.
-- (جدول profiles نفسه مقصور أصلًا بسياسة profiles_self_read.)
-- =====================================================================
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('get_public_profile', 'get_public_profile_by_code')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format(
      'grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

-- =====================================================================
-- قرار 3 — public_cash_info القديمة
-- التوصية: سحب الوصول الأول، والحذف بعد فترة تحقق. مفيش أي
-- استخدام في العميل الحالي (اتفحص 2026-12-17؛ المحفظة/VIP اتشالوا
-- 2026-12-06) بس الدالة بترجع أرقام دفع من app_config لأي anon.
-- الخطوة دي: سحب بس. الحذف سطر معلّق تحت — يتنفذ في migration
-- لاحقة بعد التأكد إن مفيش مستهلك خارجي.
-- =====================================================================
revoke execute on function public.public_cash_info()
  from public, anon, authenticated;
-- لاحقًا فقط، بعد فترة تحقق وقرار صريح:
-- drop function if exists public.public_cash_info();

-- =====================================================================
-- قرار 4 — دوال العلاقات/الحالة الحساسة للمتصلين بس
-- التوصية: أيوه فورًا. الأسماء من فحص Batch 2؛ الحلقة بتتعامل مع
-- أي توقيع وبتتخطى الغائب. ⚠️ لو دالة منهم مستخدمة جوه سياسة RLS
-- لجدول بيقراه anon، سحب anon هيخلي قراءة anon تخطأ بدل ما ترجع
-- فاضي — قسم 5 بيسحب جداول anon أصلًا، فالنتيجة متسقة؛ بس راجع
-- الاستخدامات الحية في السياسات قبل التطبيق.
-- =====================================================================
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('can_view_story', 'is_blocked_pair', 'user_xp')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format(
      'grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

-- =====================================================================
-- قرار 5 — تقليص سطح anon تدريجيًا مع بقاء فحص التحديث قبل الدخول
-- التوصية: أيوه بالفئات. المسودة دي هي الفئة الأولى الآمنة:
--   * سحب كل صلاحيات anon على جداول/تسلسلات public.
--   * سحب EXECUTE من public/anon على كل دوال public ما عدا
--     public_app_info (فحص التحديث قبل الدخول — updateCheck.ts)،
--     مع منح authenticated بس للدوال اللي كانت مفتوحة لـ PUBLIC
--     أصلًا (الدوال الداخلية service-only بتفضل مقفولة).
-- قبل التطبيق: تأكد حيًا إن مفيش تدفق قبل الدخول بينده RPC أو
-- جدول تاني (تسجيل/دخول بيعدّوا على auth schema، مش public).
-- أي استثناء إضافي يتحط في قائمة السماح بالاسم وبقرار.
-- =====================================================================
do $$
declare
  r record;
begin
  for r in
    select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('revoke all on table public.%I from anon', r.tablename);
  end loop;
  for r in
    select sequence_name from information_schema.sequences
     where sequence_schema = 'public'
  loop
    execute format('revoke all on sequence public.%I from anon', r.sequence_name);
  end loop;
end $$;

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig,
           p.proname,
           -- هل PUBLIC عنده EXECUTE حاليًا؟ (proacl فاضي = الافتراضي
           -- المفتوح لـ PUBLIC في Postgres)
           (p.proacl is null or exists (
              select 1 from aclexplode(p.proacl) a
               where a.grantee = 0 and a.privilege_type = 'EXECUTE'
            )) as public_can_execute
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname <> 'public_app_info'
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    if f.public_can_execute then
      execute format(
        'grant execute on function %s to authenticated, service_role', f.sig);
    end if;
  end loop;
end $$;

-- فحص التحديث قبل الدخول يفضل شغال: anon + authenticated صراحةً.
revoke execute on function public.public_app_info() from public;
grant execute on function public.public_app_info()
  to anon, authenticated, service_role;

-- دوال جديدة بعد كده متتفتحش لـ PUBLIC افتراضيًا.
-- ⚠️ بيأثر على الكائنات اللي بينشئها دور التنفيذ الحالي بس —
-- تحقق حيًا من دور منشئ الدوال (غالبًا postgres) وطبّقه عليه:
--   alter default privileges for role postgres in schema public
--     revoke execute on functions from public;

commit;

-- =====================================================================
-- تحقق بعد التطبيق (استعلامات قراءة فقط — شغّلها يدويًا):
--   -- anon على الجداول (المفروض صفر):
--   select count(*) from information_schema.role_table_grants
--    where grantee = 'anon' and table_schema = 'public';
--   -- دوال يقدر anon ينفذها (المفروض public_app_info بس):
--   select p.proname from pg_proc p
--     join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public'
--      and has_function_privilege('anon', p.oid, 'execute');
--   -- افتراضي الصوت وحدود الحاويات:
--   select column_default from information_schema.columns
--    where table_schema = 'public' and table_name = 'profiles'
--      and column_name = 'notif_sound';
--   select id, file_size_limit, allowed_mime_types from storage.buckets;
-- تراجع: كل قسم قابل للعكس منفردًا (drop policy / grant) ما عدا
-- تحديث قيم notif_sound المحذوفة (الأصوات نفسها مش راجعة بقرار
-- Alex) وحذف public_cash_info لو اتنفذ لاحقًا.
-- =====================================================================
