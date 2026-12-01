-- 20261201090000_caller_scope.sql
-- نطاق المحادثة بيتبع هوية المُتصل بس (صارم — قرار أليكس 2026-12-01):
--   مجهول → شات مجهول (جديد)، عام → الشات العام الأصلي.
--   القايمة بقت صف واحد لكل زوج، والضغطة بتحلّ الشات حسب هوية الفاتح.
-- القاعدة القديمة ("مجهول لو أي طرف مجهول") اتلغت: هي اللي كانت
-- بتجبر الطرف العام يفتح الشات المجهول بدل الشات الأصلي اللي كان
-- بيتكلم فيه، وبتخلي الشاتين يظهروا كصفين في القايمة.
-- send_gift بقت بتبعت هوية المُرسل صراحة (كانت معتمدة على القاعدة
-- القديمة من غير ما تبعت scope).

-- ================= get_or_create_conversation: هوية المتصل بس =================
create or replace function public.get_or_create_conversation(other uuid, p_scope text default 'public')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  a uuid; b uuid; cid uuid;
  eff_scope text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if other = me then raise exception 'cannot chat with yourself'; end if;
  if public.is_blocked_pair(me, other) then raise exception 'blocked'; end if;
  -- صارم: النطاق هو هوية المتصل بالظبط — مفيش فرض مجهول من هوية الطرف التاني.
  eff_scope := case when p_scope = 'anonymous' then 'anonymous' else 'public' end;
  a := least(me, other); b := greatest(me, other);
  insert into public.conversations (user_a, user_b, scope) values (a, b, eff_scope)
    on conflict (user_a, user_b, scope) do nothing;
  select id into cid from public.conversations where user_a = a and user_b = b and scope = eff_scope;
  return cid;
end $$;

-- ================= send_gift: هوية المُرسل =================
-- نفس الجسم الأصلي (20261124120000) مع سطر واحد متغير: الهدية بتروح
-- لشات هوية المُرسل — المرسل المجهول → شات مجهول، العام → الشات العام.
create or replace function public.send_gift(p_receiver uuid, p_gift_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    g public.gifts%rowtype;
    bal int;
    send_id uuid;
    cid uuid;
    msg_id uuid;
begin
    if me is null then raise exception 'not authenticated'; end if;
    if p_receiver = me then raise exception 'cannot gift yourself'; end if;
    if public.is_blocked_pair(me, p_receiver) then raise exception 'blocked'; end if;
    select * into g from public.gifts where id = p_gift_id and active;
    if not found then raise exception 'gift not found'; end if;

    update public.wallets set balance = balance - g.price_gems
    where user_id = me and balance >= g.price_gems
    returning balance into bal;
    if bal is null then raise exception 'insufficient_balance'; end if;

    insert into public.gift_sends (sender_id, receiver_id, gift_id, price_gems)
    values (me, p_receiver, g.id, g.price_gems) returning id into send_id;

    insert into public.transactions (user_id, amount, type, reference_id)
    values (me, -g.price_gems, 'gift_sent', send_id::text);

    cid := public.get_or_create_conversation(
      p_receiver,
      (select identity_mode from public.profiles where id = me)
    );
    update public.gift_sends set conversation_id = cid where id = send_id;
    insert into public.messages (conversation_id, sender_id, type, gift_send_id)
    values (cid, me, 'gift', send_id) returning id into msg_id;

    insert into public.notifications (user_id, type, payload)
    values (p_receiver, 'gift_received',
            jsonb_build_object('gift', g.name_key, 'send_id', send_id,
                               'message_id', msg_id));

    return jsonb_build_object('ok', true, 'balance', bal, 'send_id', send_id);
end $$;
