-- DARKLINK 2026-12-27 — إصلاح تفاعلات الرسائل (بموافقة Alex الصريحة،
-- استثناء من تجميد الخادم).
-- المشكلة: reactions_write على public.message_reactions للإدخال فقط منذ
-- هجرتي 2026-12-05/06 (أحدث تعريف: 20261206130000_ghost_mode.sql)،
-- ومفيش سياسة update ولا delete. فتبديل التفاعل (upsert على
-- message_id+user_id) بيترفض من RLS، وحذف التفاعل بيحذف صفر صفوف بصمت.
-- الإصلاح: سياستا update وdelete بنفس شرط الإدخال الحالي بالضبط —
-- owns_identity(user_id) + مشاركة المحادثة اللي فيها الرسالة.

begin;

drop policy if exists reactions_update on public.message_reactions;
create policy reactions_update on public.message_reactions
    for update using (
        public.owns_identity(user_id)
        and exists (
            select 1 from public.messages m
            join public.conversations c on c.id = m.conversation_id
            where m.id = message_reactions.message_id
              and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))))
    with check (
        public.owns_identity(user_id)
        and exists (
            select 1 from public.messages m
            join public.conversations c on c.id = m.conversation_id
            where m.id = message_reactions.message_id
              and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))));

drop policy if exists reactions_delete on public.message_reactions;
create policy reactions_delete on public.message_reactions
    for delete using (
        public.owns_identity(user_id)
        and exists (
            select 1 from public.messages m
            join public.conversations c on c.id = m.conversation_id
            where m.id = message_reactions.message_id
              and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))));

-- ---------- register migration (established convention) ----------
insert into supabase_migrations.schema_migrations (version, name)
values ('20261227221000', 'reactions_update_delete_policies')
on conflict (version) do nothing;

commit;
