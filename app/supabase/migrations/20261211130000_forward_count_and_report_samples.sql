-- البند 14 (أمان — إعادة التوجيه + الإبلاغ):
-- (أ) عدّاد إعادة توجيه على الرسالة عشان لافتة «أُعيد توجيهها
--     عدة مرات» (واتساب: بعد 5 مرات) — بيتزاد من العميل عند كل
--     إعادة توجيه (المصدر +1).
-- (ب) عيّنات رسايل في البلاغ عشان الإدارة تراجع سياق المُبلَّغ
--     عنه مش رسالة واحدة بس — JSON: [{id, body, created_at}].
alter table public.messages
  add column if not exists forward_count integer not null default 0;

alter table public.reports
  add column if not exists samples jsonb;
