-- DARKLINK — رد تلقائي على رسائل الخاص الواصلة لحسابات الفريق (2026-12-02)
-- زناد على INSERT في messages يستدعي Edge Function team-auto-reply عبر pg_net.
-- نفس نمط push-send: السرّ المشترك يُقرأ من Supabase Vault (push_secret)،
-- والـ URL من app_config. التريجر لا يكسر إدخال الرسائل أبدًا: أي خطأ
-- في الاستدعاء يُبتلع ويُرجع new.
-- منع الحلقة بطبقتين: (أ) هنا — المرسل ليس حساب فريق والمستلم حساب فريق؛
-- (ب) داخل الدالة — فحص مكرر + تجميع الدفعة بعد النوم.

insert into public.app_config (key, value) values
    ('team_reply_fn_url', 'https://hffnmnhyjowaqbkgnnnl.supabase.co/functions/v1/team-auto-reply')
on conflict (key) do nothing;

create or replace function public.enqueue_team_reply()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    fn_url text;
    fn_secret text;
    sender_email text;
    other_id uuid;
    other_email text;
begin
    -- نص فقط، وله محتوى
    if new.type <> 'text' or coalesce(trim(new.body), '') = '' then
        return new;
    end if;
    -- المرسل ليس حساب فريق
    select email into sender_email from public.profiles where id = new.sender_id;
    if sender_email is null or sender_email like '%+team%' then
        return new;
    end if;
    -- الطرف الآخر في المحادثة يجب أن يكون حساب فريق
    select case when c.user_a = new.sender_id then c.user_b else c.user_a end
      into other_id
      from public.conversations c where c.id = new.conversation_id;
    if other_id is null then
        return new;
    end if;
    select email into other_email from public.profiles where id = other_id;
    if other_email is null or other_email not like '%+team%' then
        return new;
    end if;
    -- URL + السرّ
    select value into fn_url from public.app_config where key = 'team_reply_fn_url';
    select decrypted_secret into fn_secret
      from vault.decrypted_secrets where name = 'push_secret';
    if fn_url is null or coalesce(fn_secret, '') = '' then
        return new;
    end if;
    perform net.http_post(
        url := fn_url,
        body := jsonb_build_object('message_id', new.id),
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-push-secret', fn_secret),
        timeout_milliseconds := 60000);
    return new;
exception when others then
    -- لا تكسر إدخال الرسالة أبدًا
    return new;
end $$;

drop trigger if exists messages_team_reply on public.messages;
create trigger messages_team_reply
    after insert on public.messages
    for each row execute function public.enqueue_team_reply();
