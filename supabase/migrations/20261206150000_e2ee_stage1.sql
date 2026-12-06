-- DARKLINK — E2EE stage 1 (2026-12-06)
-- سجل المفاتيح العامة + عمود enc_version + محتوى البلاغ + إشارة الفريق.
-- الرسايل القديمة (نص عادي، enc_version=0) بتفضل مقروءة للأبد؛
-- RLS بتاع messages زي ما هي — مفيش تغيير في سياسات القراءة/الكتابة.

-- == STMT ==

-- ---------- 1) سجل المفاتيح العامة ----------
-- identity_id هو نفس المعرف اللي بيتخزن في messages.sender_id:
-- معرّف الملف للهوية العامة، وghost_id للهوية الشبح.
create table if not exists public.e2ee_keys (
    identity_id uuid primary key,
    public_key text not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

alter table public.e2ee_keys enable row level security;

drop policy if exists e2ee_keys_read on public.e2ee_keys;
create policy e2ee_keys_read on public.e2ee_keys
    for select to authenticated using (true);

drop policy if exists e2ee_keys_write_own on public.e2ee_keys;
create policy e2ee_keys_write_own on public.e2ee_keys
    for insert to authenticated with check (
        identity_id = auth.uid()
        or exists (
            select 1 from public.ghost_identities g
            where g.ghost_id = identity_id and g.owner_id = auth.uid()
        )
    );

drop policy if exists e2ee_keys_update_own on public.e2ee_keys;
create policy e2ee_keys_update_own on public.e2ee_keys
    for update to authenticated using (
        identity_id = auth.uid()
        or exists (
            select 1 from public.ghost_identities g
            where g.ghost_id = identity_id and g.owner_id = auth.uid()
        )
    ) with check (
        identity_id = auth.uid()
        or exists (
            select 1 from public.ghost_identities g
            where g.ghost_id = identity_id and g.owner_id = auth.uid()
        )
    );

drop policy if exists e2ee_keys_delete_own on public.e2ee_keys;
create policy e2ee_keys_delete_own on public.e2ee_keys
    for delete to authenticated using (
        identity_id = auth.uid()
        or exists (
            select 1 from public.ghost_identities g
            where g.ghost_id = identity_id and g.owner_id = auth.uid()
        )
    );

-- == STMT ==

-- ---------- 2) نسخة التشفير على الرسايل ----------
-- 0 = نص عادي (كل الرسايل القديمة)، 1 = مشفرة E2EE stage 1.
alter table public.messages
    add column if not exists enc_version int not null default 0;

-- == STMT ==

-- ---------- 3) البلاغ يشيل النص المفكوك للرسالة المُبلَّغ عنها ----------
-- (بموافقة صريحة من المستخدم في واجهة الإبلاغ — من غيرها يفضل null).
alter table public.reports
    add column if not exists content text;

-- == STMT ==

-- ---------- 4) إشارة الفريق (السيرفر هو اللي يعرف) ----------
-- حسابات الفريق بتتعرف بالإيميل اللي فيه ‎+team — التطبيق مبيشوفش
-- الإيميل أبدًا، فالإشارة دي هي اللي بتخلي التطبيق يعرض لافتة
-- "المحادثة دي مش مشفرة طرف-لطرف" في شاتات الفريق.
-- بتشتغل للهوية العامة وللـ ghost_id (عن طريق مالك الهوية الشبح).
create or replace function public.is_team_identity(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from public.profiles p
        where p.id = p_id and p.email like '%+team%'
    ) or exists (
        select 1 from public.ghost_identities g
        join public.profiles p on p.id = g.owner_id
        where g.ghost_id = p_id and p.email like '%+team%'
    );
$$;

grant execute on function public.is_team_identity(uuid) to authenticated;

-- == STMT ==

-- ---------- 5) get_public_profile: إضافة is_team ----------
-- (نفس تعريف 20261206140000 حرفيًا + حقل is_team في الآخر.)
create or replace function public.get_public_profile(target uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.profiles%rowtype;
begin
    select * into p from public.profiles where id = target;
    if not found then return null; end if;
    if exists (select 1 from public.blocks b
               where (b.blocker_id = auth.uid() and b.blocked_id = target)
                  or (b.blocker_id = target and b.blocked_id = auth.uid())) then
        return null;
    end if;
    return jsonb_build_object(
        'id', p.id,
        'is_shadow', false,
        'shown_name', case when p.identity_mode = 'ghost'
                           then coalesce(p.ghost_alias, p.anonymous_alias)
                           when p.identity_mode = 'public' and p.share_info
                           then coalesce(p.display_name, p.anonymous_alias)
                           else p.anonymous_alias end,
        'display_name', case when p.identity_mode = 'public' and p.share_info
                             then p.display_name else null end,
        'anonymous_alias', p.anonymous_alias,
        'username', case when p.identity_mode = 'public' and p.share_info
                         then p.username else null end,
        'avatar_url', case when p.identity_mode = 'public' and p.share_photo
                           then p.avatar_url else null end,
        'bio', case when p.identity_mode = 'public' and p.share_info
                    then p.bio else null end,
        'identity_mode', p.identity_mode,
        'interests', case when p.identity_mode = 'public' and p.share_info
                          then p.interests else '{}'::text[] end,
        'last_seen_at', case when p.identity_mode = 'public' and p.show_last_seen
                             then p.last_seen_at else null end,
        'public_id', p.public_id,
        'public_code', p.public_code,
        'created_at', p.created_at,
        'followers_count', (select count(*) from public.follows where following_id = target),
        'following_count', (select count(*) from public.follows where follower_id = target),
        'follows_me', exists (select 1 from public.follows
                               where follower_id = target and following_id = auth.uid()),
        'is_team', (p.email like '%+team%'));
end $$;

-- == STMT ==

-- ---------- 6) fetch_ghost_messages: إرجاع enc_version ----------
-- (كان بيختار الأعمدة صراحة — من غيرها رسايل الشبح المشفرة
-- مبتتعرفش ومبتتفكش.)
create or replace function public.fetch_ghost_messages(p_conversation uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  gid uuid;
  other uuid;
  out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  gid := public.my_ghost_id();
  select case when user_a = gid or user_a = me then user_b else user_a end into other
    from public.conversations where id = p_conversation and is_ghost
     and (user_a = gid or user_b = gid or user_a = me or user_b = me);
  if other is null then raise exception 'not_participant'; end if;
  select coalesce(jsonb_agg(row_to_json(r) order by r.created_at desc), '[]'::jsonb)
    into out
    from (
      select
          m.id, m.conversation_id, m.sender_id, m.type, m.body,
          m.media_path, m.voice_duration, m.gift_send_id, m.is_deleted,
          m.created_at, m.read_at, m.reply_to_id, m.edited_at,
          m.thumbnail_path, m.story_id, m.is_pinned, m.waveform,
          m.enc_version,
          case when exists (select 1 from public.ghost_identities g where g.ghost_id = m.sender_id)
               then (select g.ghost_alias from public.ghost_identities g where g.ghost_id = m.sender_id)
               else null end as sender_alias
        from public.messages m
       where m.conversation_id = p_conversation
       order by m.created_at desc
       limit 100
    ) r;
  return out;
end $$;

-- == STMT ==

-- ---------- 7) list_ghost_conversations: معاينة الرسالة المشفرة ----------
-- المعاينة كانت بتاخد body الخام — الظرف المشفر كان هيظهر في قايمة
-- الشاتات. دلوقتي الرسالة المشفرة معاينتها نص عام من غير محتوى.
create or replace function public.list_ghost_conversations()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  gid uuid;
  out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  gid := public.my_ghost_id();
  select coalesce(jsonb_agg(row_to_json(r) order by r.last_message_at desc nulls last), '[]'::jsonb)
    into out
    from (
      select
          c.id,
          c.is_ghost,
          case when c.user_a = gid or c.user_a = me then c.user_b else c.user_a end as other_user_id,
          c.last_message_at,
          c.created_at,
          (select m.type from public.messages m
            where m.conversation_id = c.id order by m.created_at desc limit 1) as last_type,
          (select case when m.enc_version = 1 and m.type = 'text' then '🔒 رسالة مشفرة'
                       when m.type = 'text' then left(coalesce(m.body, ''), 120)
                       when m.type = 'voice' then 'رسالة صوتية'
                       when m.type = 'gift' then 'هدية'
                       else 'وسائط' end
             from public.messages m
            where m.conversation_id = c.id order by m.created_at desc limit 1) as last_preview,
          (select count(*) from public.messages m
            where m.conversation_id = c.id
              and m.sender_id <> gid and m.sender_id <> me and m.read_at is null) as unread_count,
          (select g.ghost_alias from public.ghost_identities g where g.ghost_id = gid) as my_alias
        from public.conversations c
       where c.is_ghost
         and (c.user_a = gid or c.user_b = gid or c.user_a = me or c.user_b = me)
         and not (c.hidden_for @> array[me])
    ) r;
  return out;
end $$;

-- == STMT ==

insert into supabase_migrations.schema_migrations (version, name)
values ('20261206150000', 'e2ee_stage1')
on conflict (version) do nothing;
