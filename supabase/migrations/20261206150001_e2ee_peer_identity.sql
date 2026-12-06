-- DARKLINK — E2EE stage 1, follow-up (2026-12-06)
-- هوية الطرف التاني "الفعّالة" في محادثة — اللي بيتشتق منها
-- المفتاح المشترك.
--
-- المشكلة: محادثة الشبح بتتخزن (ghost_id بتاعي، معرّف الملف بتاع
-- الطرف التاني)، لكن الطرف التاني بيبعت بهوية الشبح بتاعته
-- (sender_id = ghost_id بتاعه). فالمفتاح المشترك لازم يتبني على
-- الـ ghost_id بتاع الطرف التاني مش معرّف ملفه — والتطبيق مبيقدرش
-- يحوّل ملف ← شبح بنفسه (RLS على profiles بيسمح بصفّي بس).
-- الـ RPC ده (SECURITY DEFINER) بيرجّع هوية الطرف التاني الفعّالة
-- للمتصل: في محادثة الشبح الـ ghost_id بتاع الطرف التاني لو موجود،
-- وإلا معرّف ملفه (لو لسه معملش اسم شبح)؛ وفي المحادثة العامة
-- معرّف الملف على طول.

-- == STMT ==

create or replace function public.conversation_peer_identity(p_conversation uuid)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  c public.conversations%rowtype;
  raw_peer uuid;
  peer_owner uuid;
  peer_ghost uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into c from public.conversations where id = p_conversation;
  if not found then return null; end if;
  -- الطرف التاني بالنسبة للمتصل (بهويته العامة أو الشبح).
  raw_peer := case
    when c.user_a = me or c.user_a = public.my_ghost_id() then c.user_b
    else c.user_a end;
  -- لو المتصل مش طرف في المحادثة أصلًا، مفيش هوية ترجع.
  if not (c.user_a = me or c.user_b = me
          or c.user_a = public.my_ghost_id() or c.user_b = public.my_ghost_id()) then
    return null;
  end if;
  -- طبّع الطرف التاني لمعرّف ملفه (ghost_id ← مالكه).
  peer_owner := public.ghost_owner(raw_peer);
  if c.is_ghost or c.scope = 'ghost' then
    select ghost_id into peer_ghost from public.profiles where id = peer_owner;
    if peer_ghost is not null then return peer_ghost; end if;
  end if;
  return peer_owner;
end $$;

grant execute on function public.conversation_peer_identity(uuid) to authenticated;

-- == STMT ==

insert into supabase_migrations.schema_migrations (version, name)
values ('20261206150001', 'e2ee_peer_identity')
on conflict (version) do nothing;
