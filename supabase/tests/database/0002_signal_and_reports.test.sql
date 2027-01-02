-- pgTAP: جداول Signal والبلاغات موجودة ومحمية.
BEGIN;
SELECT plan(4);
SELECT has_table('public', 'signal_envelopes', 'جدول مغلفات Signal موجود');
SELECT has_table('public', 'reports', 'جدول البلاغات موجود');
SELECT is(
  (SELECT relrowsecurity FROM pg_class WHERE relname = 'signal_envelopes'),
  true, 'RLS مفعّل على signal_envelopes');
SELECT is(
  (SELECT relrowsecurity FROM pg_class WHERE relname = 'reports'),
  true, 'RLS مفعّل على reports');
SELECT * FROM finish();
ROLLBACK;
