-- ============================================================
-- DARKLINK — Phase 2 backend: group chats (2026-12-05)
--   * conversations gains kind ('dm' | 'group'), title, created_by.
--     1:1 rows keep user_a < user_b + the (user_a, user_b, scope)
--     unique key; group rows have user_a/user_b NULL (the unique key
--     treats NULLs as distinct, so group rows never collide).
--   * conversation_members: membership + roles + soft-leave (left_at).
--   * is_conversation_member(): one membership check (DM participant
--     OR active group member) used by conversations / messages RLS
--     and by the chat-media / voice-notes storage policies.
--   * notify_on_message fans a message out to ALL active group
--     members (skipping the sender and anyone blocked with them).
--   * guard_group_message enforces blocks inside groups
--     (is_blocked_pair vs every active member); DM blocks stay in
--     the messages_insert RLS policy as before.
--   * RPCs: create_group_conversation, add_group_member,
--     remove_group_member, leave_group_conversation,
--     get_group_members.
--   * enqueue_team_reply is UNTOUCHED and stays safe: for a group
--     row user_a/user_b are NULL, so its "other party" lookup
--     returns NULL and it returns new without calling the function.
--     Team accounts in a group therefore get NO auto-reply.
--   * Anonymous identity: inside a group every member is rendered
--     through the same CASE as get_public_profile — an anonymous
--     member shows alias only (+ 🕶 chip in the client); no photo,
--     @username or bio is ever returned for them.
--
-- Prerequisite (verified 2026-12-05): fresh backup at
--   ~/workspace/goals/darklink-social-app/hidden_files/weekly-backups/2026-12-05/
--   (44 tables, 1,257 rows, 38 storage objects).
-- Rollback (data-preserving): delete any kind='group' rows + their
--   members/messages, then drop conversation_members, drop the three
--   new columns, restore NOT NULL on user_a/user_b and re-add the
--   original CHECK (user_a < user_b) as conversations_check.
--   (No group rows can exist before this migration is applied.)
-- ============================================================

-- ---------- 1) conversations: group shape ----------
alter table public.conversations
  add column if not exists kind text not null default 'dm',
  add column if not exists title text,
  add column if not exists created_by uuid references public.profiles (id) on delete set null;

alter table public.conversations drop constraint if exists conversations_kind_check;
alter table public.conversations
  add constraint conversations_kind_check check (kind in ('dm', 'group'));

-- The original table-level CHECK (user_a < user_b) is named
-- conversations_check (verified live 2026-12-05). Replace it with a
-- shape check: DMs keep user_a < user_b; groups have both NULL.
alter table public.conversations drop constraint if exists conversations_check;
alter table public.conversations
  add constraint conversations_kind_shape_check check (
    (kind = 'dm' and user_a is not null and user_b is not null and user_a < user_b)
    or (kind = 'group' and user_a is null and user_b is null));

alter table public.conversations alter column user_a drop not null;
alter table public.conversations alter column user_b drop not null;

-- ---------- 2) conversation_members ----------
create table if not exists public.conversation_members (
    conversation_id uuid not null references public.conversations (id) on delete cascade,
    user_id         uuid not null references public.profiles (id) on delete cascade,
    role            text not null default 'member' check (role in ('admin', 'member')),
    joined_at       timestamptz not null default now(),
    left_at         timestamptz,   -- soft-leave: row kept, membership inactive
    last_read_at    timestamptz,
    primary key (conversation_id, user_id)
);
alter table public.conversation_members enable row level security;
-- No direct client writes: membership changes only through the RPCs
-- below (SECURITY DEFINER). Reads go through the helper in §3.
create index if not exists conversation_members_conv_idx
    on public.conversation_members (conversation_id, left_at);
create index if not exists conversation_members_user_idx
    on public.conversation_members (user_id, left_at);

-- Realtime: clients track membership changes live.
do $$
begin
    alter publication supabase_realtime add table public.conversation_members;
exception when duplicate_object then null;
end $$;

-- ---------- 3) membership helper (SECURITY DEFINER, like avatar_shared) ----------
-- One check for "may this user see / write in this conversation":
-- DM participant, or active (left_at is null) group member.
-- SECURITY DEFINER so RLS policies on conversations/messages/storage
-- can call it without recursing into their own policies.
create or replace function public.is_conversation_member(p_conv uuid)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from public.conversations c
         where c.id = p_conv
           and (auth.uid() in (c.user_a, c.user_b)
                or exists (select 1 from public.conversation_members m
                            where m.conversation_id = c.id
                              and m.user_id = auth.uid()
                              and m.left_at is null))
    );
$$;
grant execute on function public.is_conversation_member(uuid) to authenticated, anon;

-- ---------- 4) conversations RLS: participants + group members ----------
drop policy if exists conv_participant_read on public.conversations;
create policy conv_participant_read on public.conversations
    for select using (public.is_conversation_member(id));

-- ---------- 5) messages RLS: same membership check ----------
drop policy if exists messages_read on public.messages;
create policy messages_read on public.messages
    for select using (public.is_conversation_member(conversation_id));

drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages
    for insert with check (
        sender_id = auth.uid()
        and public.is_conversation_member(conversation_id)
        and exists (
            select 1 from public.conversations c
             where c.id = conversation_id
               and not public.is_blocked_pair(c.user_a, c.user_b)));
-- NOTE: is_blocked_pair(user_a, user_b) is the DM check (unchanged).
-- For groups user_a/user_b are NULL so it evaluates to false (pass);
-- per-member blocking inside groups is enforced by the
-- guard_group_message trigger in §7 instead.

drop policy if exists messages_mark_read on public.messages;
create policy messages_mark_read on public.messages
    for update
    using (
        sender_id <> auth.uid()
        and public.is_conversation_member(conversation_id))
    with check (
        sender_id <> auth.uid()
        and public.is_conversation_member(conversation_id));

-- ---------- 6) chat-media / voice-notes storage: group members may read/write ----------
-- Paths are {conversation_id}/{sender_uid}/file (unchanged).
drop policy if exists chat_media_write on storage.objects;
create policy chat_media_write on storage.objects
    for insert with check (
        bucket_id in ('chat-media', 'voice-notes')
        and (storage.foldername(name))[2] = auth.uid()::text
        and exists (select 1 from public.conversations c
                    where c.id::text = (storage.foldername(name))[1]
                      and public.is_conversation_member(c.id)));

drop policy if exists chat_media_read on storage.objects;
create policy chat_media_read on storage.objects
    for select using (
        bucket_id in ('chat-media', 'voice-notes')
        and exists (select 1 from public.conversations c
                    where c.id::text = (storage.foldername(name))[1]
                      and public.is_conversation_member(c.id)));

drop policy if exists chat_media_delete on storage.objects;
create policy chat_media_delete on storage.objects
    for delete using (
        bucket_id in ('chat-media', 'voice-notes')
        and (storage.foldername(name))[2] = auth.uid()::text
        and exists (select 1 from public.conversations c
                    where c.id::text = (storage.foldername(name))[1]
                      and public.is_conversation_member(c.id)));

-- ---------- 7) block guard for group messages ----------
-- A sender blocked with ANY active group member may not post in it.
create or replace function public.guard_group_message()
returns trigger language plpgsql security definer set search_path = public as $$
begin
    if exists (select 1 from public.conversations c
                where c.id = new.conversation_id and c.kind = 'group')
       and exists (select 1 from public.conversation_members m
                    where m.conversation_id = new.conversation_id
                      and m.left_at is null
                      and m.user_id <> new.sender_id
                      and public.is_blocked_pair(new.sender_id, m.user_id)) then
        raise exception 'blocked';
    end if;
    return new;
end $$;
drop trigger if exists messages_group_guard on public.messages;
create trigger messages_group_guard before insert on public.messages
    for each row execute function public.guard_group_message();

-- ---------- 8) notifications: fan out to all active group members ----------
create or replace function public.notify_on_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    other uuid;
    conv_kind text;
begin
    if new.type = 'gift' then return new; end if;  -- gifts have their own notification
    select kind into conv_kind from public.conversations where id = new.conversation_id;
    if conv_kind = 'group' then
        insert into public.notifications (user_id, type, payload)
        select m.user_id,
               case when new.type = 'voice' then 'voice_note' else 'new_message' end,
               jsonb_build_object(
                   'conversation_id', new.conversation_id,
                   'sender_id', new.sender_id)
          from public.conversation_members m
         where m.conversation_id = new.conversation_id
           and m.left_at is null
           and m.user_id <> new.sender_id
           and not public.is_blocked_pair(new.sender_id, m.user_id);
    else
        select case when c.user_a = new.sender_id then c.user_b else c.user_a end
          into other
          from public.conversations c where c.id = new.conversation_id;
        if other is not null then
            insert into public.notifications (user_id, type, payload)
            values (
                other,
                case when new.type = 'voice' then 'voice_note' else 'new_message' end,
                jsonb_build_object(
                    'conversation_id', new.conversation_id,
                    'sender_id', new.sender_id));
        end if;
    end if;
    return new;
end $$;
-- (trigger messages_notify itself is unchanged: after insert on messages.)

-- ---------- 9) mark_conversation_read: also stamp group last_read_at ----------
create or replace function public.mark_conversation_read(p_conversation uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
    update public.messages
       set read_at = now()
     where conversation_id = p_conversation
       and sender_id <> auth.uid()
       and read_at is null;
    update public.conversation_members
       set last_read_at = now()
     where conversation_id = p_conversation
       and user_id = auth.uid()
       and left_at is null;
end $$;

-- ---------- 10) group RPCs ----------
-- Create a group: creator becomes admin; at least 2 other members.
create or replace function public.create_group_conversation(
    p_title text, p_member_ids uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    cid uuid;
    member uuid;
    clean_members uuid[];
begin
    if me is null then raise exception 'not_authenticated'; end if;
    if p_title is null or char_length(trim(p_title)) = 0 or char_length(p_title) > 80 then
        raise exception 'invalid_title';
    end if;
    select coalesce(array_agg(distinct m), '{}') into clean_members
      from unnest(coalesce(p_member_ids, '{}')) m
     where m is not null and m <> me;
    if coalesce(array_length(clean_members, 1), 0) < 2 then
        raise exception 'need_at_least_2_members';
    end if;
    foreach member in array clean_members loop
        if not exists (select 1 from public.profiles where id = member) then
            raise exception 'member_not_found';
        end if;
        if public.is_blocked_pair(me, member) then raise exception 'blocked'; end if;
    end loop;
    insert into public.conversations (kind, title, created_by, scope)
        values ('group', trim(p_title), me, 'public')
        returning id into cid;
    insert into public.conversation_members (conversation_id, user_id, role)
        values (cid, me, 'admin');
    insert into public.conversation_members (conversation_id, user_id, role)
        select cid, m, 'member' from unnest(clean_members) m;
    return cid;
end $$;

-- Add a member (admin only; re-activates a member who left before).
create or replace function public.add_group_member(p_conversation uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
begin
    if me is null then raise exception 'not_authenticated'; end if;
    if p_user = me then raise exception 'cannot_add_self'; end if;
    if not exists (select 1 from public.conversations
                    where id = p_conversation and kind = 'group') then
        raise exception 'not_found';
    end if;
    if not exists (select 1 from public.conversation_members
                    where conversation_id = p_conversation and user_id = me
                      and role = 'admin' and left_at is null) then
        raise exception 'not_admin';
    end if;
    if not exists (select 1 from public.profiles where id = p_user) then
        raise exception 'user_not_found';
    end if;
    if public.is_blocked_pair(me, p_user) then raise exception 'blocked'; end if;
    insert into public.conversation_members (conversation_id, user_id, role)
        values (p_conversation, p_user, 'member')
        on conflict (conversation_id, user_id)
        do update set left_at = null, joined_at = now();
end $$;

-- Remove a member (admin only; never the creator, never yourself — use leave).
create or replace function public.remove_group_member(p_conversation uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    creator uuid;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select created_by into creator from public.conversations
     where id = p_conversation and kind = 'group';
    if creator is null then raise exception 'not_found'; end if;
    if p_user = me then raise exception 'use_leave'; end if;
    if p_user = creator then raise exception 'cannot_remove_creator'; end if;
    if not exists (select 1 from public.conversation_members
                    where conversation_id = p_conversation and user_id = me
                      and role = 'admin' and left_at is null) then
        raise exception 'not_admin';
    end if;
    update public.conversation_members
       set left_at = now()
     where conversation_id = p_conversation and user_id = p_user and left_at is null;
    if not found then raise exception 'not_member'; end if;
end $$;

-- Leave a group. If the creator leaves and members remain, ownership
-- passes to the earliest-joined remaining member (promoted to admin).
-- The conversation row itself is kept even when empty (no message loss).
create or replace function public.leave_group_conversation(p_conversation uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    creator uuid;
    new_owner uuid;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select created_by into creator from public.conversations
     where id = p_conversation and kind = 'group';
    if creator is null then raise exception 'not_found'; end if;
    update public.conversation_members
       set left_at = now()
     where conversation_id = p_conversation and user_id = me and left_at is null;
    if not found then raise exception 'not_member'; end if;
    if creator = me then
        select user_id into new_owner
          from public.conversation_members
         where conversation_id = p_conversation and left_at is null
         order by joined_at asc limit 1;
        if new_owner is not null then
            update public.conversations set created_by = new_owner
             where id = p_conversation;
            update public.conversation_members set role = 'admin'
             where conversation_id = p_conversation and user_id = new_owner;
        end if;
    end if;
end $$;

-- Member list, rendered through the same identity rules as
-- get_public_profile: anonymous members show alias only (no photo,
-- @username or bio). Members the caller blocked are hidden from them.
create or replace function public.get_group_members(p_conversation uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    if not public.is_conversation_member(p_conversation) then
        raise exception 'not_member';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', pr.id,
        'shown_name', case when pr.identity_mode = 'public' and pr.share_info
                                and pr.display_name is not null
                           then pr.display_name else pr.anonymous_alias end,
        'username', case when pr.identity_mode = 'public' then pr.username else null end,
        'avatar_url', case when pr.share_photo then pr.avatar_url else null end,
        'is_vip', pr.is_vip,
        'role', m.role,
        'joined_at', m.joined_at)
      order by (m.role = 'admin') desc, m.joined_at asc), '[]'::jsonb)
      into out
      from public.conversation_members m
      join public.profiles pr on pr.id = m.user_id
     where m.conversation_id = p_conversation
       and m.left_at is null
       and not public.is_blocked_pair(me, m.user_id);
    return out;
end $$;
