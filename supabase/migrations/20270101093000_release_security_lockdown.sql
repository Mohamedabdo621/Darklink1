-- نسخة النشر: تأمين تام — قفل سطح الهجوم على غير المسجلين.
-- 90 دالة SECURITY DEFINER كانت قابلة للتنفيذ من anon؛ التطبيق
-- بيطلب تسجيل دخول، فالتنفيذ للمسجلين بس، ما عدا 3 دوال عامة
-- مقصودة قبل الدخول (فحص الاسم، معلومات التطبيق العامة).
-- جداول public: سحب صلاحيات anon كلها (RLS شغالة على الكل أصلًا،
-- وده طبقة تانية). المسجلون زي ما هما بلا أي تغيير.

do $$
declare
  fn record;
begin
  for fn in
    select p.oid, p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and p.proname not in (
        'is_display_name_available',
        'public_app_info',
        'public_cash_info'
      )
  loop
    execute format(
      'revoke execute on function %s from public, anon',
      fn.oid::regprocedure
    );
    execute format(
      'grant execute on function %s to authenticated',
      fn.oid::regprocedure
    );
  end loop;
end $$;

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

notify pgrst, 'reload schema';
