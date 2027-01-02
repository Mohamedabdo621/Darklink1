-- pgTAP: كل جدول عام عليه RLS، وanon مالوش صلاحيات جداول.
BEGIN;
SELECT plan(3);
SELECT is(
  (SELECT count(*)::int FROM pg_tables WHERE schemaname = 'public' AND NOT rowsecurity),
  0, 'كل الجداول العامة عليها RLS');
SELECT is(
  (SELECT count(*)::int FROM information_schema.role_table_grants
   WHERE table_schema = 'public' AND grantee = 'anon'),
  0, 'anon مالوش صلاحيات على الجداول العامة');
SELECT ok(
  EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'),
  'فيه سياسات RLS موجودة');
SELECT * FROM finish();
ROLLBACK;
