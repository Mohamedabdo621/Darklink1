-- DARKLINK E2EE stage 1 — إصلاحات RLS اكتُشفت أثناء التحقق E2E
-- (2026-12-06).
--
-- المشكلة 1 (pre-existing، من ghost_mode 20261206130000): دالة
-- my_ghost_id() كانت VOLATILE وبتعمل INSERT في ghost_identities كل مرة
-- بتتنده فيها. سياسات قراءة messages/conversations بتنده
-- owns_identity() ← my_ghost_id()، وPostgREST بينفّذ طلبات GET في
-- معاملة read-only، فأي قراءة رسايل من الطرف اللي هو user_b في
-- المحادثة (user_a هو أصغر UUID دايمًا) كانت بتفشل بـ:
--   25006 cannot execute INSERT in a read-only transaction
-- يعني نص المحادثات تقريبًا ماكانتش بتتقرأ من التطبيق لما المستخدم
-- عنده ghost_id (وكل الملفات عندها ghost_id). الإصلاح: my_ghost_id()
-- بقت STABLE وقراءة بس من profiles — صف ghost_identities لسه بيتعمل
-- في مسار الكتابة (set_ghost_alias بيعمل upsert بنفسه)، والجدول نفسه
-- لسه service-role-only زي ما هو.
--
-- المشكلة 2 (من 20261206150000_e2ee_stage1): سياسات الكتابة على
-- e2ee_keys كانت بتقرأ public.ghost_identities مباشرة في تعبير
-- السياسة — وده مرفوض للـ authenticated لأن الجدول RLS بلا سياسات
-- (permission denied for table ghost_identities). الإصلاح: استخدام
-- owns_identity() (SECURITY DEFINER) زي باقي السياسات.
--
-- ملاحظة: conversation_peer_identity (STABLE) ماكانتش بتشتغل لنفس
-- سبب المشكلة 1 — بعد الإصلاح ده بقت قراءة بس فهتشتغل من غير تغيير.

-- == STMT ==
create or replace function public.my_ghost_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select ghost_id from public.profiles where id = auth.uid();
$$;

-- == STMT ==
drop policy if exists e2ee_keys_write_own on public.e2ee_keys;
create policy e2ee_keys_write_own on public.e2ee_keys
    for insert to authenticated with check (public.owns_identity(identity_id));

-- == STMT ==
drop policy if exists e2ee_keys_update_own on public.e2ee_keys;
create policy e2ee_keys_update_own on public.e2ee_keys
    for update to authenticated
    using (public.owns_identity(identity_id))
    with check (public.owns_identity(identity_id));

-- == STMT ==
drop policy if exists e2ee_keys_delete_own on public.e2ee_keys;
create policy e2ee_keys_delete_own on public.e2ee_keys
    for delete to authenticated using (public.owns_identity(identity_id));

-- == STMT ==

insert into supabase_migrations.schema_migrations (version, name)
values ('20261206150002', 'e2ee_rls_fixes')
on conflict (version) do nothing;
