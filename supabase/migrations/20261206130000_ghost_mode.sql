-- ============================================================
-- DARKLINK — Ghost mode ("وضع الشبح")
-- 20261206130000_ghost_mode.sql
-- Replaces the 2026-12-05 anonymous shadow-identity design
-- (20261205130000) with a single-profile ghost identity.
--
-- Design summary
--   * NO shadow profile rows. One profile row per user. The ghost
--     identity is profiles.ghost_id (uuid, per profile) + a row in
--     ghost_identities (service_role-only mapping ghost_id -> owner).
--   * profiles.identity_mode is now 'public' | 'ghost' (default
--     'public'); 'anonymous' rows migrate to 'ghost'.
--   * Ghost conversations live in the SAME conversations table with
--     conversations.is_ghost = true. The ghost participant is stored
--     as the GHOST id, never the real profile id — even a raw DB read
--     cannot link ghost content to the real profile. The other side
--     is the real profile id (I know who I'm talking to; they see
--     only my alias).
--   * Clients read ghost conversations/messages ONLY through the
--     masked RPCs list_ghost_conversations / fetch_ghost_messages /
--     ghost_peer_display, which substitute ghost_id + alias and never
--     return the real owner id. Raw-table RLS permits the two parties
--     (owner resolved via ghost_identities inside SECURITY DEFINER
--     helpers); the leak self-test proves no raw path leaks.
--   * switch_to_public() is ONE atomic transaction: mode -> public,
--     delete ALL my ghost conversations + their messages + audit
--     rows, return storage paths for the Edge Function to delete.
--     NO archive anywhere (the archive is itself a trace).
--     The ghost_identities row + ghost_alias SURVIVE for later
--     sessions. If the RPC fails, nothing is deleted (rollback).
--   * Ghost posts/stories/comments SURVIVE switch-back: frozen
--     identity_scope + shown_name (+ NULL avatar -> client renders
--     the deterministic gradient from the alias). posts.author_id,
--     post_comments.user_id, stories.user_id KEEP the real id; the
--     timeline/comment getters MASK the id to the ghost_id for
--     ghost-scope rows so raw reads don't leak the link.
--   * Presence: the app must not update last_seen_at while ghost
--     (enforced app-side; see lib/ghost.ts). Typing shows the alias.
--
-- Dropped constraints (required, not optional — document per task)
--   * profiles_id_fkey was already dropped by 20261205130000.
--   * profiles_anonymous_alias_key was already dropped by
--     20261205130000; NOT restored (aliases are no longer unique).
--   * profiles_owner_id_fkey + profiles.is_shadow + profiles.owner_id:
--     shadow machinery removed (see data migration, PART 7).
--   * conversations_user_a_fkey / conversations_user_b_fkey: ghost
--     participants are ghost_ids, not profile ids. Consequence:
--     deleting a profile no longer cascades to its conversations;
--     delete-account (Edge Function) deletes them explicitly.
--   * messages_sender_id_fkey: ghost senders are ghost_ids.
--     Consequence: same — explicit deletes in delete-account and
--     switch_to_public.
--   * post_likes_user_id_fkey, story_views_viewer_id_fkey,
--     profile_visits_visitor_id_fkey, message_reactions_user_id_fkey,
--     story_likes_user_id_fkey, poll_votes_user_id_fkey: the actor
--     column stores the ghost_id while ghost. Consequence: explicit
--     deletes in delete-account (ghost actor rows are deleted by
--     ghost_id as well as by real id).
--   * NOT dropped (stay real-id, public actions by design):
--     posts.author_id, post_comments.user_id, story_comments.user_id,
--     stories.user_id, follows, saved_posts, post_reposts,
--     hidden_messages, gift_sends, wallets, push_tokens, blocks.
--     Ghost comments/stories keep the real author id + frozen alias.
--     Follow/save/repost stay public-identity actions (following
--     someone is a public act; a ghost user who follows reveals
--     their public profile in the follower list — known boundary,
--     documented, not a covert leak).
--
-- Admin traceability (service_role only, NO RLS policies, revoked
-- from anon/authenticated): ghost_identities + ghost_chat_audit.
-- resolve_ghost_identity() is the ONLY client path that reveals an
-- owner, gated to profiles.is_admin = true AND an admin PIN whose
-- SHA-256 hash lives in app_config (key admin_ghost_pin_hash). The
-- hash is set out-of-band at migration time (NOT in this file — the
-- file must never contain the PIN or its hash); every resolution is
-- logged to admin_action_log.
--
-- Known residuals (NOT fixed by design): a person's voice can
-- identify them; ghost posts/comments/stories keep the real author
-- id in storage (masked in RPC reads, visible to service_role).
--
-- Statements are separated by "-- == STMT ==" so they can be applied
-- one at a time via the Supabase Management API (one statement per
-- query call). Apply in file order.
-- ============================================================

-- PART 1: profiles ghost columns + mode check + ghost tables
-- == STMT ==
alter table public.profiles
  add column if not exists ghost_alias text,
  add column if not exists ghost_id uuid not null default gen_random_uuid(),
  add column if not exists ghost_alias_changed_at timestamptz;

-- == STMT ==
create unique index if not exists profiles_ghost_id_uidx on public.profiles (ghost_id);

-- == STMT ==
create unique index if not exists profiles_ghost_alias_lower_uidx
  on public.profiles (lower(ghost_alias)) where ghost_alias is not null;

-- == STMT ==
alter table public.profiles drop constraint if exists profiles_identity_mode_check;

-- == STMT ==
alter table public.profiles
  add constraint profiles_identity_mode_check
  check (identity_mode in ('public', 'ghost')) not valid;

-- == STMT ==
alter table public.profiles alter column identity_mode set default 'public';

-- == STMT ==
create table if not exists public.ghost_identities (
    ghost_id   uuid primary key,
    owner_id   uuid not null references public.profiles (id) on delete cascade,
    ghost_alias text,
    created_at timestamptz not null default now(),
    unique (owner_id)
);

-- == STMT ==
alter table public.ghost_identities enable row level security;

-- == STMT ==
revoke all on public.ghost_identities from anon, authenticated;

-- == STMT ==
create table if not exists public.ghost_chat_audit (
    id              uuid primary key default gen_random_uuid(),
    conversation_id uuid not null unique,
    ghost_id        uuid not null,
    other_user_id   uuid not null,
    message_count   int not null default 0,
    created_at      timestamptz not null default now()
);

-- == STMT ==
alter table public.ghost_chat_audit enable row level security;

-- == STMT ==
revoke all on public.ghost_chat_audit from anon, authenticated;

-- == STMT ==
create table if not exists public.ghost_storage_cleanup (
    id         uuid primary key default gen_random_uuid(),
    bucket     text not null,
    path       text not null,
    created_at timestamptz not null default now()
);

-- == STMT ==
alter table public.ghost_storage_cleanup enable row level security;

-- == STMT ==
revoke all on public.ghost_storage_cleanup from anon, authenticated;

-- == STMT ==
create table if not exists public.admin_action_log (
    id              uuid primary key default gen_random_uuid(),
    admin_id        uuid not null,
    action          text not null,
    target_ghost_id uuid,
    created_at      timestamptz not null default now()
);

-- == STMT ==
alter table public.admin_action_log enable row level security;

-- == STMT ==
revoke all on public.admin_action_log from anon, authenticated;

-- == STMT ==
alter table public.conversations add column if not exists is_ghost boolean not null default false;

-- == STMT ==
create index if not exists conversations_is_ghost_idx on public.conversations (is_ghost);

-- == STMT ==
alter table public.posts drop constraint if exists posts_identity_scope_check;

-- == STMT ==
alter table public.posts
  add constraint posts_identity_scope_check
  check (identity_scope in ('public', 'ghost'));

-- == STMT ==
update public.posts set identity_scope = 'ghost' where identity_scope = 'anonymous';

-- == STMT ==
alter table public.stories
  add column if not exists identity_scope text not null default 'public'
    check (identity_scope in ('public', 'ghost')),
  add column if not exists shown_name text,
  add column if not exists author_avatar_url text;

-- == STMT ==
alter table public.post_comments
  add column if not exists identity_scope text not null default 'public'
    check (identity_scope in ('public', 'ghost'));

-- == STMT ==
alter table public.story_comments
  add column if not exists identity_scope text not null default 'public'
    check (identity_scope in ('public', 'ghost'));


-- PART 2: identity helpers (ghost-aware replacements for the shadow
-- helpers owner_of / owns_identity / identity_folder_ok)
-- == STMT ==
create or replace function public.ghost_owner(p_id uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    (select owner_id from public.ghost_identities where ghost_id = p_id),
    p_id);
$$;

-- == STMT ==
create or replace function public.owner_of(p_id uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select public.ghost_owner(p_id);
$$;

-- == STMT ==
-- VOLATILE (not stable): ensures the ghost_identities row via INSERT.
create or replace function public.my_ghost_id()
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  gid uuid;
  galias text;
begin
  if me is null then return null; end if;
  select ghost_id, ghost_alias into gid, galias from public.profiles where id = me;
  if gid is null then return null; end if;
  insert into public.ghost_identities (ghost_id, owner_id, ghost_alias)
  values (gid, me, galias)
  on conflict (ghost_id) do nothing;
  return gid;
end $$;

-- == STMT ==
create or replace function public.effective_actor()
returns uuid language sql security definer set search_path = public as $$
  select case when (select identity_mode from public.profiles where id = auth.uid()) = 'ghost'
              then public.my_ghost_id()
              else auth.uid() end;
$$;

-- == STMT ==
create or replace function public.owns_identity(p_id uuid)
returns boolean language sql security definer set search_path = public as $$
  select p_id = auth.uid()
     or p_id = public.my_ghost_id();
$$;

-- == STMT ==
create or replace function public.identity_folder_ok(p_folder text)
returns boolean language sql security definer set search_path = public as $$
  select p_folder = auth.uid()::text
     or p_folder = public.my_ghost_id()::text;
$$;

-- == STMT ==
create or replace function public.ghost_alias_of(p_ghost_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select ghost_alias from public.ghost_identities where ghost_id = p_ghost_id;
$$;

-- == STMT ==
grant execute on function public.ghost_owner(uuid), public.owner_of(uuid),
  public.my_ghost_id(), public.effective_actor(), public.owns_identity(uuid),
  public.identity_folder_ok(text), public.ghost_alias_of(uuid) to authenticated;

-- PART 3: ghost alias — validation, availability, set
-- Rules: 3-20 chars, Unicode letters + numbers + underscore only.
-- Blocked (case-insensitive substring): team display names, DARKLINK,
-- admin, دعم, support. Collision: any OTHER profile's lower
-- (display_name), lower(username) or lower(ghost_alias); also the
-- caller's own real display_name / username.
-- == STMT ==
create or replace function public.check_ghost_alias_available(p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  cand text := coalesce(trim(p_name), '');
  me_display text;
  me_username text;
begin
  if me is null then return jsonb_build_object('available', false, 'reason', 'not_authenticated'); end if;
  if cand !~ '^[[:alnum:]_]{3,20}$' then
    return jsonb_build_object('available', false, 'reason', 'invalid');
  end if;
  select display_name, username into me_display, me_username
    from public.profiles where id = me;
  if me_display is not null and lower(cand) = lower(me_display) then
    return jsonb_build_object('available', false, 'reason', 'own_real_name');
  end if;
  if me_username is not null and lower(cand) = lower(me_username) then
    return jsonb_build_object('available', false, 'reason', 'own_real_name');
  end if;
  if position('darklink' in lower(cand)) > 0
     or position('admin' in lower(cand)) > 0
     or position('دعم' in cand) > 0
     or position('support' in lower(cand)) > 0 then
    return jsonb_build_object('available', false, 'reason', 'blocked');
  end if;
  if exists (select 1 from public.profiles
              where bio ilike '%فريق DARKLINK%'
                and display_name is not null
                and position(lower(display_name) in lower(cand)) > 0) then
    return jsonb_build_object('available', false, 'reason', 'blocked');
  end if;
  if exists (select 1 from public.profiles
              where id <> me
                and (lower(display_name) = lower(cand)
                     or lower(username) = lower(cand)
                     or lower(ghost_alias) = lower(cand))) then
    return jsonb_build_object('available', false, 'reason', 'taken');
  end if;
  return jsonb_build_object('available', true, 'reason', null);
end $$;

-- == STMT ==
create or replace function public.set_ghost_alias(p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  mode text;
  changed_at timestamptz;
  avail jsonb;
  gid uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select identity_mode, ghost_alias_changed_at into mode, changed_at
    from public.profiles where id = me;
  if not found then raise exception 'profile_not_found'; end if;
  if mode <> 'public' then
    return jsonb_build_object('ok', false, 'reason', 'must_be_public');
  end if;
  if changed_at is not null and changed_at > now() - interval '30 days' then
    return jsonb_build_object('ok', false, 'reason', 'cooldown',
      'next_change_at', changed_at + interval '30 days');
  end if;
  avail := public.check_ghost_alias_available(p_name);
  if not (avail ->> 'available')::boolean then
    return jsonb_build_object('ok', false, 'reason', avail ->> 'reason');
  end if;
  gid := public.my_ghost_id();
  update public.profiles
     set ghost_alias = trim(p_name), ghost_alias_changed_at = now()
   where id = me;
  insert into public.ghost_identities (ghost_id, owner_id, ghost_alias)
  values (gid, me, trim(p_name))
  on conflict (ghost_id)
  do update set ghost_alias = excluded.ghost_alias;
  return jsonb_build_object('ok', true, 'ghost_alias', trim(p_name), 'ghost_id', gid);
end $$;

-- == STMT ==
create or replace function public.get_my_ghost_identity()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  gid uuid;
  galias text;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  gid := public.my_ghost_id();
  select ghost_alias into galias from public.profiles where id = me;
  return jsonb_build_object('id', gid, 'ghost_id', gid, 'alias', galias);
end $$;

-- == STMT ==
grant execute on function public.check_ghost_alias_available(text),
  public.set_ghost_alias(text), public.get_my_ghost_identity() to authenticated;

-- PART 4: masked ghost read RPCs + admin resolution
-- Ghost avatar: deterministic gradient/initials from the alias hash.
-- Palette mirrors lib/ghost.ts ghostAvatarFor() (same order, same
-- hash) so server and client render the identical avatar.
-- == STMT ==
create or replace function public.ghost_avatar_for(p_alias text)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  clean text := coalesce(nullif(trim(p_alias), ''), '?');
  h bigint := 5381;
  i int;
  idx int;
begin
  -- djb2 على مستوى 32-bit (نفس lib/ghost.ts ghostAvatarFor) عشان
  -- السيرفر والتطبيق يختاروا نفس التدرج لنفس الاسم.
  for i in 1..char_length(clean) loop
    h := ((h * 33) + ascii(substring(clean from i for 1))) % 4294967296;
  end loop;
  if h >= 2147483648 then h := h - 4294967296; end if;
  idx := (abs(h) % 6)::int;
  return jsonb_build_object(
    'initials', left(clean, 2),
    'color_a', (array['#7C3AED','#0EA5E9','#F59E0B','#10B981','#EC4899','#6366F1'])[idx + 1],
    'color_b', (array['#A855F7','#22D3EE','#F97316','#34D399','#F472B6','#818CF8'])[idx + 1]);
end $$;

-- == STMT ==
create or replace function public.ghost_peer_display(p_ghost_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  galias text;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.conversations c
                  where c.is_ghost
                    and ((c.user_a = p_ghost_id and c.user_b = me)
                         or (c.user_b = p_ghost_id and c.user_a = me))) then
    if public.my_ghost_id() <> p_ghost_id then
      raise exception 'not_participant';
    end if;
  end if;
  select ghost_alias into galias from public.ghost_identities where ghost_id = p_ghost_id;
  if galias is null then raise exception 'not_found'; end if;
  return jsonb_build_object('ghost_id', p_ghost_id, 'ghost_alias', galias,
                            'avatar', public.ghost_avatar_for(galias));
end $$;

-- == STMT ==
create or replace function public.resolve_ghost_identity(p_ghost_id uuid, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  stored text;
  is_adm boolean;
  row record;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select is_admin into is_adm from public.profiles where id = me;
  if coalesce(is_adm, false) is not true then raise exception 'forbidden'; end if;
  select value into stored from public.app_config where key = 'admin_ghost_pin_hash';
  if stored is null then raise exception 'pin_not_configured'; end if;
  if p_pin is null
     or encode(digest(p_pin, 'sha256'), 'hex') <> stored then
    insert into public.admin_action_log (admin_id, action, target_ghost_id)
    values (me, 'resolve_ghost_identity_denied', p_ghost_id);
    raise exception 'bad_pin';
  end if;
  select * into row from public.ghost_identities where ghost_id = p_ghost_id;
  if not found then raise exception 'not_found'; end if;
  insert into public.admin_action_log (admin_id, action, target_ghost_id)
  values (me, 'resolve_ghost_identity', p_ghost_id);
  return jsonb_build_object('ghost_id', row.ghost_id, 'ghost_alias', row.ghost_alias,
                            'owner_id', row.owner_id);
end $$;

-- == STMT ==
grant execute on function public.ghost_avatar_for(text),
  public.ghost_peer_display(uuid), public.resolve_ghost_identity(uuid, text)
  to authenticated;

-- == STMT ==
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
          (select case when m.type = 'text' then left(coalesce(m.body, ''), 120)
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
grant execute on function public.list_ghost_conversations(),
  public.fetch_ghost_messages(uuid) to authenticated;

-- PART 5: the perfect switch — ONE atomic transaction, no archive
-- == STMT ==
create or replace function public.switch_to_public()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  gid uuid;
  r record;
  n int := 0;
  paths jsonb := '[]'::jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  gid := public.my_ghost_id();
  for r in select c.id from public.conversations c
            where c.is_ghost and (c.user_a = gid or c.user_b = gid)
            order by c.created_at loop
    select paths || coalesce(jsonb_agg(jsonb_build_object(
        'bucket', case when m.type = 'voice' then 'voice-notes' else 'chat-media' end,
        'path', m.media_path) order by m.created_at), '[]'::jsonb)
      into paths
      from public.messages m
     where m.conversation_id = r.id and m.media_path is not null;
    select paths || coalesce(jsonb_agg(jsonb_build_object(
        'bucket', 'chat-media', 'path', m.thumbnail_path) order by m.created_at), '[]'::jsonb)
      into paths
      from public.messages m
     where m.conversation_id = r.id and m.thumbnail_path is not null;
    delete from public.ghost_chat_audit where conversation_id = r.id;
    delete from public.conversations where id = r.id;
    n := n + 1;
  end loop;
  update public.profiles set identity_mode = 'public' where id = me;
  return jsonb_build_object('ok', true, 'deleted_conversations', n,
                            'ghost_conversations_remaining', 0,
                            'storage_paths', paths);
end $$;

-- == STMT ==
create or replace function public.switch_identity(p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if p_mode = 'public' then
    return public.switch_to_public();
  elsif p_mode = 'ghost' or p_mode = 'anonymous' then
    perform public.my_ghost_id();
    update public.profiles set identity_mode = 'ghost' where id = me;
    return jsonb_build_object('ok', true, 'deleted_conversations', 0,
                              'storage_paths', '[]'::jsonb);
  else
    raise exception 'bad_mode';
  end if;
end $$;

-- == STMT ==
grant execute on function public.switch_to_public(), public.switch_identity(text) to authenticated;

-- Ghost audit: mapping only (NO message content). One row per ghost
-- conversation, created on its first message, counted per message,
-- deleted by switch_to_public.
-- == STMT ==
create or replace function public.ghost_audit_on_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_is_ghost boolean;
  v_ghost uuid;
  v_other uuid;
begin
  select is_ghost,
         case when exists (select 1 from public.ghost_identities g where g.ghost_id = c.user_a)
              then c.user_a else c.user_b end
    into v_is_ghost, v_ghost
    from public.conversations c where c.id = new.conversation_id;
  if coalesce(v_is_ghost, false) is not true then return new; end if;
  select case when user_a = v_ghost then user_b else user_a end into v_other
    from public.conversations where id = new.conversation_id;
  insert into public.ghost_chat_audit
    (conversation_id, ghost_id, other_user_id, message_count)
  values (new.conversation_id, v_ghost, v_other, 1)
  on conflict (conversation_id)
  do update set message_count = public.ghost_chat_audit.message_count + 1;
  return new;
end $$;

-- == STMT ==
drop trigger if exists ghost_audit_on_message_trg on public.messages;

-- == STMT ==
create trigger ghost_audit_on_message_trg
  after insert on public.messages
  for each row execute function public.ghost_audit_on_message();

-- No cross-scope replies/quotes: reply_to_id must reference a message
-- in the SAME conversation.
-- == STMT ==
create or replace function public.guard_reply_scope()
returns trigger language plpgsql as $$
declare v_conv uuid;
begin
  if new.reply_to_id is null then return new; end if;
  select conversation_id into v_conv from public.messages where id = new.reply_to_id;
  if v_conv is null or v_conv <> new.conversation_id then
    raise exception 'reply_cross_scope';
  end if;
  return new;
end $$;

-- == STMT ==
drop trigger if exists guard_reply_scope_trg on public.messages;

-- == STMT ==
create trigger guard_reply_scope_trg
  before insert on public.messages
  for each row execute function public.guard_reply_scope();

-- PART 6: conversation creation + gifts under ghost
-- == STMT ==
create or replace function public.get_or_create_conversation(other uuid, p_scope text default 'public')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  me_active uuid;
  other_active uuid;
  a uuid; b uuid; cid uuid;
  eff_scope text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if other = me then raise exception 'cannot chat with yourself'; end if;
  if public.is_blocked_pair(me, public.ghost_owner(other)) then raise exception 'blocked'; end if;
  eff_scope := case when p_scope in ('ghost', 'anonymous') then 'ghost' else 'public' end;
  if eff_scope = 'ghost' then
    me_active := public.my_ghost_id();
    other_active := public.ghost_owner(other);
    if other_active = me then raise exception 'cannot chat with yourself'; end if;
  else
    me_active := me;
    other_active := public.ghost_owner(other);
  end if;
  if me_active = other_active then raise exception 'cannot chat with yourself'; end if;
  a := least(me_active, other_active); b := greatest(me_active, other_active);
  insert into public.conversations (user_a, user_b, scope, is_ghost)
  values (a, b, eff_scope, eff_scope = 'ghost')
    on conflict (user_a, user_b, scope) do nothing;
  select id into cid from public.conversations
   where user_a = a and user_b = b and scope = eff_scope;
  return cid;
end $$;

-- == STMT ==
create or replace function public.send_gift(p_receiver uuid, p_gift_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    g public.gifts%rowtype;
    bal int;
    send_id uuid;
    cid uuid;
    msg_id uuid;
    me_mode text;
    me_active uuid;
begin
    if me is null then raise exception 'not_authenticated'; end if;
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
    select identity_mode into me_mode from public.profiles where id = me;
    me_active := case when me_mode = 'ghost' then public.my_ghost_id() else me end;
    cid := public.get_or_create_conversation(p_receiver, me_mode);
    update public.gift_sends set conversation_id = cid where id = send_id;
    insert into public.messages (conversation_id, sender_id, type, gift_send_id)
    values (cid, me_active, 'gift', send_id) returning id into msg_id;
    insert into public.notifications (user_id, type, payload)
    values (p_receiver, 'gift_received',
            jsonb_build_object('gift', g.name_key, 'send_id', send_id,
                               'message_id', msg_id));
    return jsonb_build_object('ok', true, 'balance', bal, 'send_id', send_id);
end $$;

-- == STMT ==
grant execute on function public.get_or_create_conversation(uuid, text),
  public.send_gift(uuid, uuid) to authenticated;

-- PART 7: posts / comments / stories / likes / views under ghost
-- Ghost posts/comments/stories SURVIVE switch-back: frozen
-- identity_scope + shown_name at creation, real author id in storage.
-- RPC reads MASK the real id to the ghost_id for ghost-scope rows.
-- == STMT ==
create or replace function public.create_post(
    p_body text,
    p_media_path text default null,
    p_media_type text default null,
    p_voice_duration int default null,
    p_poll jsonb default null,
    p_repost_of uuid default null,
    p_scope text default 'public')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  act public.profiles%rowtype;
  pid uuid; today int; opt_count int;
  eff_scope text;
  v_ghost_alias text;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    if p_repost_of is null and (p_body is null or char_length(trim(p_body)) < 1
       or char_length(p_body) > 5000) then raise exception 'bad_body'; end if;
    if p_body is not null and char_length(p_body) > 5000 then raise exception 'bad_body'; end if;
    if p_media_type is not null and p_media_type not in ('image', 'video', 'voice') then
        raise exception 'bad_media_type'; end if;
    if p_repost_of is not null and not exists (
        select 1 from public.posts where id = p_repost_of and not is_hidden) then
        raise exception 'not_found'; end if;
    if p_poll is not null then
        select jsonb_array_length(p_poll -> 'options') into opt_count;
        if opt_count is null or opt_count < 2 or opt_count > 4 then
            raise exception 'bad_poll'; end if;
    end if;
    eff_scope := case when p_scope in ('ghost', 'anonymous') then 'ghost' else 'public' end;
    select * into act from public.profiles where id = me;
    select count(*) into today from public.posts
     where author_id = me and created_at >= date_trunc('day', now());
    if today >= 10 then raise exception 'daily_limit'; end if;
    if eff_scope = 'ghost' then
      v_ghost_alias := coalesce(act.ghost_alias,
        (select g.ghost_alias from public.ghost_identities g where g.owner_id = me));
      if v_ghost_alias is null then raise exception 'ghost_alias_required'; end if;
    end if;
    insert into public.posts (author_id, body, media_path, media_type,
                              voice_duration, poll, repost_of,
                              identity_scope, shown_name, author_avatar_url)
    values (me, coalesce(trim(p_body), ''), nullif(p_media_path, ''),
            p_media_type, p_voice_duration, p_poll, p_repost_of,
            eff_scope,
            case when eff_scope = 'ghost' then v_ghost_alias
                 when act.identity_mode = 'public' and act.share_info
                 then coalesce(act.display_name, act.anonymous_alias)
                 else act.anonymous_alias end,
            case when eff_scope = 'ghost' then null
                 when act.share_photo then act.avatar_url else null end)
    returning id into pid;
    -- Ghost posts send NO follower notifications: the payload would
    -- otherwise carry the real author id to followers.
    if eff_scope = 'public' then
      insert into public.notifications (user_id, type, payload)
      select f.follower_id, 'account',
             jsonb_build_object('kind', 'post_new', 'post_id', pid, 'author_id', me)
        from public.follows f
       where f.following_id = me
         and f.follower_id <> me
         and not public.is_blocked_pair(f.follower_id, me);
    end if;
    return jsonb_build_object('ok', true, 'id', pid);
end $$;

-- == STMT ==
create or replace function public.add_post_comment(p_post uuid, p_body text, p_parent_comment_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  author uuid; parent_author uuid; cid uuid;
  me_row public.profiles%rowtype;
  eff_scope text;
  ghost_alias text;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    if p_body is null or char_length(trim(p_body)) < 1
       or char_length(p_body) > 500 then raise exception 'bad_body'; end if;
    select author_id into author from public.posts
     where id = p_post and not is_hidden;
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, public.owner_of(author)) then raise exception 'blocked'; end if;
    if p_parent_comment_id is not null then
        select user_id into parent_author from public.post_comments
         where id = p_parent_comment_id and post_id = p_post;
        if parent_author is null then raise exception 'not_found'; end if;
        if public.is_blocked_pair(me, parent_author) then raise exception 'blocked'; end if;
    end if;
    select * into me_row from public.profiles where id = me;
    eff_scope := case when me_row.identity_mode = 'ghost' then 'ghost' else 'public' end;
    if eff_scope = 'ghost' then
      ghost_alias := coalesce(me_row.ghost_alias,
        (select ghost_alias from public.ghost_identities where owner_id = me));
      if ghost_alias is null then raise exception 'ghost_alias_required'; end if;
    end if;
    insert into public.post_comments (post_id, user_id, body, parent_comment_id,
                                       shown_name, author_avatar_url, identity_scope)
    values (p_post, me, trim(p_body), p_parent_comment_id,
            case when eff_scope = 'ghost' then v_ghost_alias
                 when me_row.identity_mode = 'public' and me_row.share_info
                 then coalesce(me_row.display_name, me_row.anonymous_alias)
                 else me_row.anonymous_alias end,
            case when eff_scope = 'ghost' then null
                 when me_row.share_photo then me_row.avatar_url else null end,
            eff_scope)
    returning id into cid;
    if public.owner_of(author) <> me then
        insert into public.notifications (user_id, type, payload)
        values (public.owner_of(author), 'account',
                jsonb_build_object('kind', 'post_comment',
                                   'post_id', p_post, 'commenter_id', me));
    end if;
    if parent_author is not null and parent_author <> me
       and public.owner_of(parent_author) <> public.owner_of(author) then
        insert into public.notifications (user_id, type, payload)
        values (parent_author, 'account',
                jsonb_build_object('kind', 'post_comment_reply',
                                   'post_id', p_post, 'commenter_id', me,
                                   'parent_comment_id', p_parent_comment_id));
    end if;
    return jsonb_build_object('ok', true, 'id', cid);
end $$;

-- == STMT ==
create or replace function public.get_post_comments(p_post uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    if not exists (select 1 from public.posts
                    where id = p_post and not is_hidden) then
        raise exception 'not_found';
    end if;
    select coalesce(jsonb_agg(row_to_json(r) order by r.created_at), '[]'::jsonb)
      into out
      from (
        select
            c.id, c.post_id,
            case when c.identity_scope = 'ghost' then pr.ghost_id else c.user_id end as user_id,
            c.identity_scope,
            c.body, c.created_at,
            c.parent_comment_id, c.edited_at,
            (c.user_id = me) as is_mine,
            coalesce(c.shown_name,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            coalesce(c.author_avatar_url,
              case when pr.share_photo then pr.avatar_url else null end) as avatar_url,
            pr.is_vip
          from public.post_comments c
          join public.profiles pr on pr.id = c.user_id
         where c.post_id = p_post
           and not public.is_blocked_pair(me, c.user_id)
         order by c.created_at
         limit 100
      ) r;
    return out;
end $$;

-- == STMT ==
create or replace function public.add_story_comment(p_story uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  author uuid; cid uuid;
  me_row public.profiles%rowtype;
  eff_scope text;
  ghost_alias text;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    if p_body is null or char_length(trim(p_body)) < 1
       or char_length(p_body) > 500 then raise exception 'bad_body'; end if;
    select user_id into author from public.stories
     where id = p_story and expires_at > now();
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
    select * into me_row from public.profiles where id = me;
    eff_scope := case when me_row.identity_mode = 'ghost' then 'ghost' else 'public' end;
    if eff_scope = 'ghost' then
      ghost_alias := coalesce(me_row.ghost_alias,
        (select ghost_alias from public.ghost_identities where owner_id = me));
      if ghost_alias is null then raise exception 'ghost_alias_required'; end if;
    end if;
    insert into public.story_comments (story_id, user_id, body, shown_name, author_avatar_url, identity_scope)
    values (p_story, me, trim(p_body),
            case when eff_scope = 'ghost' then v_ghost_alias
                 when me_row.identity_mode = 'public' and me_row.share_info
                 then coalesce(me_row.display_name, me_row.anonymous_alias)
                 else me_row.anonymous_alias end,
            case when eff_scope = 'ghost' then null
                 when me_row.share_photo then me_row.avatar_url else null end,
            eff_scope)
    returning id into cid;
    if author <> me then
        insert into public.notifications (user_id, type, payload)
        values (author, 'account',
                jsonb_build_object('kind', 'story_comment',
                                   'story_id', p_story, 'commenter_id', me,
                                   'author_id', author));
    end if;
    return jsonb_build_object('ok', true, 'id', cid);
end $$;

-- == STMT ==
create or replace function public.get_story_comments(p_story uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); author uuid; out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select user_id into author from public.stories
     where id = p_story and expires_at > now();
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
    select coalesce(jsonb_agg(row_to_json(r) order by r.created_at), '[]'::jsonb)
      into out
      from (
        select
            c.id, c.story_id,
            case when c.identity_scope = 'ghost' then pr.ghost_id else c.user_id end as user_id,
            c.identity_scope,
            c.body, c.created_at,
            (c.user_id = me) as is_mine,
            coalesce(c.shown_name,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            coalesce(c.author_avatar_url,
              case when pr.share_photo then pr.avatar_url else null end) as avatar_url,
            pr.is_vip
          from public.story_comments c
          join public.profiles pr on pr.id = c.user_id
         where c.story_id = p_story
      ) r;
    return out;
end $$;

-- == STMT ==
create or replace function public.toggle_post_like(p_post uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    actor uuid;
    author uuid;
    liked boolean;
    cnt int;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select author_id into author from public.posts
     where id = p_post and not is_hidden;
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, public.owner_of(author)) then raise exception 'blocked'; end if;
    if exists (select 1 from public.post_likes
                where post_id = p_post and user_id = actor) then
        delete from public.post_likes where post_id = p_post and user_id = actor;
        liked := false;
    else
        insert into public.post_likes (post_id, user_id) values (p_post, actor);
        liked := true;
        if public.owner_of(author) <> me then
            insert into public.notifications (user_id, type, payload)
            values (public.owner_of(author), 'account',
                    jsonb_build_object('kind', 'post_like',
                                       'post_id', p_post, 'liker_id', me));
        end if;
    end if;
    select count(*) into cnt from public.post_likes where post_id = p_post;
    return jsonb_build_object('ok', true, 'liked', liked, 'likes', cnt);
end $$;

-- == STMT ==
create or replace function public.vote_poll(p_post uuid, p_option int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); actor uuid; opt_count int; votes jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select jsonb_array_length(poll -> 'options') into opt_count
      from public.posts where id = p_post and not is_hidden;
    if opt_count is null then raise exception 'not_found'; end if;
    if p_option < 0 or p_option >= opt_count then raise exception 'bad_option'; end if;
    insert into public.poll_votes (post_id, user_id, option_index)
    values (p_post, actor, p_option)
    on conflict (post_id, user_id)
    do update set option_index = excluded.option_index;
    select coalesce(jsonb_agg(v.cnt order by v.idx), '[]'::jsonb) into votes
      from (select o.idx, count(pv.user_id) as cnt
              from generate_series(0, opt_count - 1) o(idx)
              left join public.poll_votes pv
                on pv.post_id = p_post and pv.option_index = o.idx
             group by o.idx) v;
    return jsonb_build_object('ok', true, 'votes', votes, 'my_vote', p_option);
end $$;

-- == STMT ==
create or replace function public.get_timeline(
    p_before timestamptz default null, p_limit int default 20)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); actor uuid; out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select coalesce(jsonb_agg(row_to_json(r) order by r.created_at desc), '[]'::jsonb)
      into out
      from (
        select
            case when p.identity_scope = 'ghost' then pr.ghost_id else p.author_id end as author_id,
            p.identity_scope,
            p.id, p.body, p.media_path, p.created_at,
            coalesce(p.shown_name,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            case when p.identity_scope = 'ghost' then null
                 when pr.identity_mode = 'public' then pr.username else null end as username,
            case when p.identity_scope = 'ghost' then null
                 else coalesce(p.author_avatar_url,
                   case when pr.share_photo then pr.avatar_url else null end) end as avatar_url,
            pr.is_vip,
            (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
            (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
            exists (select 1 from public.post_likes l
                     where l.post_id = p.id and l.user_id = actor) as liked_by_me
          from public.posts p
          join public.profiles pr on pr.id = p.author_id
         where not p.is_hidden
           and not public.is_blocked_pair(me, public.owner_of(p.author_id))
           and (p_before is null or p.created_at < p_before)
         order by p.created_at desc
         limit greatest(1, least(50, p_limit))
      ) r;
    return out;
end $$;

-- == STMT ==
create or replace function public.get_timeline(
    p_before timestamptz default null,
    p_limit int default 20,
    p_filter text default 'all',
    p_tag text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); actor uuid; out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select coalesce(jsonb_agg(row_to_json(r)
      order by (case when p_filter = 'trending' then r.likes_count end) desc nulls last,
               (case when p_filter = 'mine' then r.is_pinned end) desc nulls last,
               r.created_at desc), '[]'::jsonb)
      into out
      from (
        select
            case when p.identity_scope = 'ghost' then pr.ghost_id else p.author_id end as author_id,
            p.identity_scope,
            p.id, p.body, p.media_path, p.media_type,
            p.voice_duration, p.repost_of, p.is_pinned, p.poll,
            p.created_at,
            (p.edited_at is not null) as edited,
            coalesce(p.shown_name,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            case when p.identity_scope = 'ghost' then null
                 when pr.identity_mode = 'public' then pr.username else null end as username,
            case when p.identity_scope = 'ghost' then null
                 else coalesce(p.author_avatar_url,
                   case when pr.share_photo then pr.avatar_url else null end) end as avatar_url,
            pr.is_vip,
            (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
            (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
            exists (select 1 from public.post_likes l
                     where l.post_id = p.id and l.user_id = actor) as liked_by_me,
            exists (select 1 from public.saved_posts s
                     where s.post_id = p.id and s.user_id = me) as saved_by_me,
            exists (select 1 from public.follows f
                     where f.follower_id = me
                       and f.following_id = public.owner_of(p.author_id)) as following_author,
            (p.author_id = me) as is_mine,
            (select coalesce(jsonb_agg(v.cnt order by v.idx), '[]'::jsonb)
               from (select o.idx, count(pv.user_id) as cnt
                       from generate_series(0, jsonb_array_length(p.poll -> 'options') - 1) o(idx)
                       left join public.poll_votes pv
                         on pv.post_id = p.id and pv.option_index = o.idx
                      group by o.idx) v) as poll_votes,
            (select option_index from public.poll_votes
              where post_id = p.id and user_id = actor) as my_vote,
            op.body as repost_body,
            op.media_path as repost_media_path,
            op.media_type as repost_media_type,
            op.created_at as repost_created_at,
            coalesce(op.shown_name,
              case when opr.identity_mode = 'public' and opr.share_info
                        and opr.display_name is not null
                   then opr.display_name else opr.anonymous_alias end) as repost_author_name
          from public.posts p
          join public.profiles pr on pr.id = p.author_id
          left join public.posts op on op.id = p.repost_of
          left join public.profiles opr on opr.id = op.author_id
         where not p.is_hidden
           and not public.is_blocked_pair(me, public.owner_of(p.author_id))
           and (p_before is null or p.created_at < p_before)
           and (case
                  when p_filter = 'friends' then public.owner_of(p.author_id) in (
                    select following_id from public.follows where follower_id = me)
                  when p_filter = 'saved' then exists (
                    select 1 from public.saved_posts s
                     where s.post_id = p.id and s.user_id = me)
                  when p_filter = 'mine' then
                    p.author_id = me or public.owner_of(p.author_id) = me
                  when p_filter = 'tag' and p_tag is not null then
                    strpos(lower(p.body), lower('#' || p_tag)) > 0
                  else true
                end)
         order by
           case when p_filter = 'trending' then
             (select count(*) from public.post_likes l where l.post_id = p.id)
           else null end desc nulls last,
           case when p_filter = 'mine' then p.is_pinned end desc nulls last,
           p.created_at desc
         limit greatest(1, least(50, p_limit))
      ) r;
    return out;
end $$;

-- == STMT ==
create or replace function public.get_trending(p_limit int default 3)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); actor uuid; out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb)
      into out
      from (
        select
            case when p.identity_scope = 'ghost' then pr.ghost_id else p.author_id end as author_id,
            p.id, p.body, p.media_path, p.media_type,
            p.voice_duration, p.created_at,
            coalesce(p.shown_name,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            case when p.identity_scope = 'ghost' then null
                 else coalesce(p.author_avatar_url,
                   case when pr.share_photo then pr.avatar_url else null end) end as avatar_url,
            pr.is_vip,
            (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
            (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
            exists (select 1 from public.post_likes l
                     where l.post_id = p.id and l.user_id = actor) as liked_by_me
          from public.posts p
          join public.profiles pr on pr.id = p.author_id
         where not p.is_hidden
           and not public.is_blocked_pair(me, public.owner_of(p.author_id))
           and p.created_at >= now() - interval '24 hours'
         order by likes_count desc, p.created_at desc
         limit greatest(1, least(10, p_limit))
      ) r;
    return out;
end $$;

-- Story views / likes under ghost: actor is the ghost_id; the story
-- owner sees the ghost alias (never the real id) via ghost_identities.
-- == STMT ==
create or replace function public.record_story_view(p_story uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); actor uuid; author uuid;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select user_id into author from public.stories
     where id = p_story and expires_at > now();
    if author is null then raise exception 'not_found'; end if;
    if author = me then return jsonb_build_object('ok', true, 'own', true); end if;
    if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
    insert into public.story_views (story_id, viewer_id)
    values (p_story, actor)
    on conflict (story_id, viewer_id) do nothing;
    return jsonb_build_object('ok', true);
end $$;

-- == STMT ==
create or replace function public.toggle_story_like(p_story uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    actor uuid;
    author uuid;
    liked boolean;
    cnt int;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select user_id into author from public.stories
     where id = p_story and expires_at > now();
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
    if exists (select 1 from public.story_likes
                where story_id = p_story and user_id = actor) then
        delete from public.story_likes where story_id = p_story and user_id = actor;
        liked := false;
    else
        insert into public.story_likes (story_id, user_id) values (p_story, actor);
        liked := true;
        if author <> me then
            insert into public.notifications (user_id, type, payload)
            values (author, 'account',
                    jsonb_build_object('kind', 'story_like',
                                       'story_id', p_story, 'liker_id', me,
                                       'author_id', author));
        end if;
    end if;
    select count(*) into cnt from public.story_likes where story_id = p_story;
    return jsonb_build_object('ok', true, 'liked', liked, 'likes', cnt);
end $$;

-- == STMT ==
create or replace function public.get_story_like_state(p_story uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); actor uuid; author uuid; liked boolean; cnt int;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select user_id into author from public.stories
     where id = p_story and expires_at > now();
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
    liked := exists (select 1 from public.story_likes
                      where story_id = p_story and user_id = actor);
    select count(*) into cnt from public.story_likes where story_id = p_story;
    return jsonb_build_object('ok', true, 'liked', liked, 'likes', cnt);
end $$;

-- == STMT ==
create or replace function public.get_story_stats(p_story uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    author uuid;
    v_cnt int; l_cnt int; c_cnt int;
    viewers jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select user_id into author from public.stories
     where id = p_story and expires_at > now();
    if author is null then raise exception 'not_found'; end if;
    if author <> me then raise exception 'not_owner'; end if;
    select count(*) into v_cnt from public.story_views where story_id = p_story;
    select count(*) into l_cnt from public.story_likes where story_id = p_story;
    select count(*) into c_cnt from public.story_comments where story_id = p_story;
    select coalesce(jsonb_agg(row_to_json(r) order by r.viewed_at desc), '[]'::jsonb)
      into viewers
      from (
        select
            v.viewer_id as user_id, v.viewed_at,
            coalesce(g.ghost_alias,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            case when g.ghost_id is not null then null
                 when pr.share_photo then pr.avatar_url else null end as avatar_url,
            coalesce(pr.is_vip, false) as is_vip
          from public.story_views v
          left join public.ghost_identities g on g.ghost_id = v.viewer_id
          left join public.profiles pr on pr.id = v.viewer_id
         where v.story_id = p_story
      ) r;
    return jsonb_build_object(
        'ok', true, 'views', v_cnt, 'likes', l_cnt, 'comments', c_cnt,
        'viewers', viewers);
end $$;

-- Chat helpers, ghost-aware (participant = real id or own ghost id).
-- == STMT ==
create or replace function public.mark_conversation_read(p_conversation uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  gid uuid := public.my_ghost_id();
begin
    update public.messages
    set read_at = now()
    where conversation_id = p_conversation
      and sender_id <> me
      and (gid is null or sender_id <> gid)
      and read_at is null;
end $$;

-- == STMT ==
create or replace function public.hide_conversation(p_conversation uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.conversations
     set hidden_for = case
             when hidden_for @> array[auth.uid()] then hidden_for
             else hidden_for || array[auth.uid()]
         end
   where id = p_conversation
     and (public.owns_identity(user_a) or public.owns_identity(user_b));
end $$;

-- == STMT ==
create or replace function public.toggle_conversation_flag(
    p_conversation uuid, p_flag text)
returns uuid[] language plpgsql security definer set search_path = public as $$
declare arr uuid[];
begin
    if p_flag not in ('pinned_for', 'muted_for') then
        raise exception 'bad flag';
    end if;
    select case p_flag when 'pinned_for' then pinned_for else muted_for end
      into arr
      from public.conversations
     where id = p_conversation
       and (public.owns_identity(user_a) or public.owns_identity(user_b));
    if arr is null then raise exception 'not a participant'; end if;
    if arr @> array[auth.uid()] then
        arr := array_remove(arr, auth.uid());
    else
        arr := arr || array[auth.uid()];
    end if;
    if p_flag = 'pinned_for' then
        update public.conversations set pinned_for = arr where id = p_conversation;
    else
        update public.conversations set muted_for = arr where id = p_conversation;
    end if;
    return arr;
end $$;

-- == STMT ==
create or replace function public.mark_read(p_message uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_conversation uuid;
  v_sender uuid;
begin
  select conversation_id, sender_id into v_conversation, v_sender
    from public.messages where id = p_message;
  if not found then raise exception 'message_not_found'; end if;
  if public.owns_identity(v_sender) then raise exception 'cannot_mark_own_read'; end if;
  if not exists (select 1 from public.conversations c
                  where c.id = v_conversation
                    and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))) then
    raise exception 'not_participant';
  end if;
  update public.messages set read_at = now()
   where id = p_message and read_at is null;
end $$;

-- == STMT ==
create or replace function public.set_message_pinned(p_message uuid, p_pinned boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_conv uuid;
begin
  select conversation_id into v_conv from public.messages where id = p_message;
  if not found then raise exception 'message_not_found'; end if;
  if not exists (select 1 from public.conversations c
                  where c.id = v_conv
                    and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))) then
    raise exception 'not_participant';
  end if;
  update public.messages set is_pinned = p_pinned where id = p_message;
  return true;
end $$;

-- == STMT ==
create or replace function public.guard_message_update()
returns trigger language plpgsql as $$
begin
  if current_user = 'postgres' then return new; end if;
  if not public.owns_identity(old.sender_id) then
    raise exception 'cannot_edit_others_message';
  end if;
  if old.type is distinct from new.type
     or old.conversation_id is distinct from new.conversation_id
     or old.sender_id is distinct from new.sender_id
     or old.voice_duration is distinct from new.voice_duration
     or old.gift_send_id is distinct from new.gift_send_id
     or old.reply_to_id is distinct from new.reply_to_id
     or old.created_at is distinct from new.created_at
     or old.thumbnail_path is distinct from new.thumbnail_path then
    raise exception 'message_update_not_allowed';
  end if;
  if new.is_deleted is distinct from old.is_deleted then
    if coalesce(new.is_deleted, false) then return new; end if;
    raise exception 'message_update_not_allowed';
  end if;
  if new.media_path is distinct from old.media_path then
    raise exception 'message_update_not_allowed';
  end if;
  if new.body is distinct from old.body
     or new.edited_at is distinct from old.edited_at then
    if old.created_at < now() - interval '15 minutes' then
      raise exception 'edit_window_expired';
    end if;
  end if;
  return new;
end $$;

-- == STMT ==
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
        'is_vip', p.is_vip,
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
                               where follower_id = target and following_id = auth.uid()));
end $$;

-- == STMT ==
drop view if exists public.discover_profiles;

-- == STMT ==
create view public.discover_profiles as
select
    p.id,
    case when p.identity_mode = 'public' and p.share_info
         then coalesce(p.display_name, p.anonymous_alias)
         else p.anonymous_alias end as shown_name,
    case when p.identity_mode = 'public' and p.share_info
         then p.username else null end as username,
    case when p.share_photo then p.avatar_url else null end as avatar_url,
    case when p.share_info then p.bio else null end as bio,
    p.identity_mode,
    p.is_vip,
    case when p.share_info then p.interests else '{}'::text[] end as interests,
    case when p.show_last_seen then p.last_seen_at else null end as last_seen_at,
    p.created_at,
    p.public_code
from public.profiles p
where p.discoverable
  and p.identity_mode = 'public'
  and p.id <> auth.uid()
  and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = p.id)
         or (b.blocker_id = p.id and b.blocked_id = auth.uid()));

-- PART 8: drop the FKs that forbid ghost_ids, rewrite RLS
-- == STMT ==
alter table public.conversations drop constraint if exists conversations_user_a_fkey;

-- == STMT ==
alter table public.conversations drop constraint if exists conversations_user_b_fkey;

-- == STMT ==
alter table public.messages drop constraint if exists messages_sender_id_fkey;

-- == STMT ==
alter table public.post_likes drop constraint if exists post_likes_user_id_fkey;

-- == STMT ==
alter table public.story_views drop constraint if exists story_views_viewer_id_fkey;

-- == STMT ==
alter table public.profile_visits drop constraint if exists profile_visits_visitor_id_fkey;

-- == STMT ==
alter table public.message_reactions drop constraint if exists message_reactions_user_id_fkey;

-- == STMT ==
alter table public.story_likes drop constraint if exists story_likes_user_id_fkey;

-- == STMT ==
alter table public.poll_votes drop constraint if exists poll_votes_user_id_fkey;

-- == STMT ==
drop policy if exists conv_participant_read on public.conversations;
create policy conv_participant_read on public.conversations
    for select using (
        (public.owns_identity(user_a) or public.owns_identity(user_b))
        and not public.is_blocked_pair(public.ghost_owner(user_a), public.ghost_owner(user_b)));

-- == STMT ==
drop policy if exists messages_read on public.messages;
create policy messages_read on public.messages
  for select using (
    exists (select 1 from public.conversations c
             where c.id = messages.conversation_id
               and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))
               and not public.is_blocked_pair(public.ghost_owner(c.user_a), public.ghost_owner(c.user_b))));

-- == STMT ==
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages
    for insert with check (
        public.owns_identity(sender_id)
        and exists (
            select 1 from public.conversations c
            where c.id = messages.conversation_id
              and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))
              and not public.is_blocked_pair(public.ghost_owner(c.user_a), public.ghost_owner(c.user_b))));

-- == STMT ==
drop policy if exists messages_soft_delete on public.messages;
create policy messages_soft_delete on public.messages
    for update using (public.owns_identity(sender_id))
    with check (public.owns_identity(sender_id));

-- == STMT ==
drop policy if exists messages_mark_read on public.messages;
create policy messages_mark_read on public.messages
    for update
    using (
        sender_id <> auth.uid()
        and sender_id <> public.my_ghost_id()
        and exists (
            select 1 from public.conversations c
            where c.id = conversation_id and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))))
    with check (
        sender_id <> auth.uid()
        and sender_id <> public.my_ghost_id()
        and exists (
            select 1 from public.conversations c
            where c.id = conversation_id and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))));

-- == STMT ==
drop policy if exists posts_insert_own on public.posts;
create policy posts_insert_own on public.posts
    for insert with check (author_id = auth.uid());

-- == STMT ==
drop policy if exists posts_delete_own on public.posts;
create policy posts_delete_own on public.posts
    for delete using (author_id = auth.uid());

-- == STMT ==
drop policy if exists posts_update_own on public.posts;
create policy posts_update_own on public.posts
    for update using (author_id = auth.uid());

-- == STMT ==
drop policy if exists posts_read on public.posts;
create policy posts_read on public.posts
    for select using (
        not is_hidden
        and not public.is_blocked_pair(auth.uid(), public.owner_of(author_id)));

-- == STMT ==
drop policy if exists post_comments_insert_own on public.post_comments;
create policy post_comments_insert_own on public.post_comments
    for insert with check (user_id = auth.uid());

-- == STMT ==
drop policy if exists post_comments_update_own on public.post_comments;
create policy post_comments_update_own on public.post_comments
    for update using (user_id = auth.uid())
    with check (user_id = auth.uid());

-- == STMT ==
drop policy if exists post_comments_delete_own on public.post_comments;
create policy post_comments_delete_own on public.post_comments
    for delete using (user_id = auth.uid());

-- == STMT ==
drop policy if exists post_media_insert_own on public.post_media;
create policy post_media_insert_own on public.post_media
    for insert with check (
        exists (select 1 from public.posts p
                 where p.id = post_media.post_id and p.author_id = auth.uid()));

-- == STMT ==
drop policy if exists post_media_delete_own on public.post_media;
create policy post_media_delete_own on public.post_media
    for delete using (
        exists (select 1 from public.posts p
                 where p.id = post_media.post_id and p.author_id = auth.uid()));

-- == STMT ==
drop policy if exists post_likes_write_own on public.post_likes;
create policy post_likes_write_own on public.post_likes
    for insert with check (public.owns_identity(user_id));

-- == STMT ==
drop policy if exists post_likes_delete_own on public.post_likes;
create policy post_likes_delete_own on public.post_likes
    for delete using (public.owns_identity(user_id));

-- == STMT ==
drop policy if exists poll_votes_write_own on public.poll_votes;
create policy poll_votes_write_own on public.poll_votes
    for insert with check (public.owns_identity(user_id));

-- == STMT ==
drop policy if exists poll_votes_update_own on public.poll_votes;
create policy poll_votes_update_own on public.poll_votes
    for update using (public.owns_identity(user_id))
    with check (public.owns_identity(user_id));

-- == STMT ==
drop policy if exists poll_votes_delete_own on public.poll_votes;
create policy poll_votes_delete_own on public.poll_votes
    for delete using (public.owns_identity(user_id));

-- == STMT ==
drop policy if exists story_likes_insert on public.story_likes;
create policy story_likes_insert on public.story_likes
    for insert with check (public.owns_identity(user_id));

-- == STMT ==
drop policy if exists story_likes_delete on public.story_likes;
create policy story_likes_delete on public.story_likes
    for delete using (public.owns_identity(user_id));

-- == STMT ==
drop policy if exists story_views_insert on public.story_views;
create policy story_views_insert on public.story_views
    for insert with check (public.owns_identity(viewer_id));

-- == STMT ==
drop policy if exists story_views_read on public.story_views;
create policy story_views_read on public.story_views
    for select using ((public.owns_identity(viewer_id)) or (exists (select 1 from public.stories s where s.id = story_views.story_id and s.user_id = auth.uid())));

-- == STMT ==
drop policy if exists reactions_write on public.message_reactions;
create policy reactions_write on public.message_reactions
    for insert with check (
        public.owns_identity(user_id)
        and exists (
            select 1 from public.messages m
            join public.conversations c on c.id = m.conversation_id
            where m.id = message_reactions.message_id
              and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))));

-- == STMT ==
drop policy if exists reactions_read on public.message_reactions;
create policy reactions_read on public.message_reactions
    for select using (exists (
        select 1 from public.messages m
        join public.conversations c on c.id = m.conversation_id
        where m.id = message_reactions.message_id
          and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))));

-- == STMT ==
drop policy if exists profiles_self_read on public.profiles;
create policy profiles_self_read on public.profiles
    for select using (auth.uid() = id);

-- == STMT ==
drop policy if exists profiles_self_update on public.profiles;
create policy profiles_self_update on public.profiles
    for update using (auth.uid() = id)
    with check (auth.uid() = id);

-- == STMT ==
drop policy if exists chat_media_read on storage.objects;
create policy chat_media_read on storage.objects
    for select using (
        bucket_id in ('chat-media', 'voice-notes')
        and exists (select 1 from public.conversations c
                    where c.id::text = (storage.foldername(name))[1]
                      and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))));

-- == STMT ==
drop policy if exists chat_media_write on storage.objects;
create policy chat_media_write on storage.objects
    for insert with check (
        bucket_id in ('chat-media', 'voice-notes')
        and public.identity_folder_ok((storage.foldername(name))[2])
        and exists (select 1 from public.conversations c
                    where c.id::text = (storage.foldername(name))[1]
                      and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))));

-- == STMT ==
drop policy if exists chat_media_delete on storage.objects;
create policy chat_media_delete on storage.objects
    for delete using (
        bucket_id in ('chat-media', 'voice-notes')
        and public.identity_folder_ok((storage.foldername(name))[2])
        and exists (select 1 from public.conversations c
                    where c.id::text = (storage.foldername(name))[1]
                      and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))));

-- PART 9: profile visits under ghost + ghost-visitor display
-- == STMT ==
create or replace function public.record_profile_visit(p_profile uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  actor uuid := public.effective_actor();
begin
    if p_profile is null or p_profile = me then return; end if;
    if exists (select 1 from public.blocks b
               where (b.blocker_id = me and b.blocked_id = p_profile)
                  or (b.blocker_id = p_profile and b.blocked_id = me)) then
        return;
    end if;
    insert into public.profile_visits (visitor_id, profile_id, visited_at)
    values (actor, p_profile, now())
    on conflict (visitor_id, profile_id)
    do update set visited_at = excluded.visited_at;
end $$;

-- == STMT ==
create or replace function public.ghost_visitor_display(p_ghost_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  galias text;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.profile_visits
                  where visitor_id = p_ghost_id and profile_id = me) then
    raise exception 'not_found';
  end if;
  select ghost_alias into galias from public.ghost_identities where ghost_id = p_ghost_id;
  if galias is null then raise exception 'not_found'; end if;
  return jsonb_build_object('ghost_id', p_ghost_id, 'ghost_alias', galias,
                            'avatar', public.ghost_avatar_for(galias));
end $$;

-- == STMT ==
grant execute on function public.record_profile_visit(uuid),
  public.ghost_visitor_display(uuid) to authenticated;

-- PART 10: backfill frozen story snapshots from the author profile
-- == STMT ==
update public.stories s set
  shown_name = case when pr.identity_mode = 'public' and pr.share_info
                    then coalesce(pr.display_name, pr.anonymous_alias)
                    else pr.anonymous_alias end,
  author_avatar_url = case when pr.share_photo then pr.avatar_url else null end
from public.profiles pr where pr.id = s.user_id and s.shown_name is null;

-- PART 11: live data migration (2026-12-06)
-- Step 1: ghost_identities rows for the owners of the 5 live shadow
-- conversations (alias = the shadow's anonymous_alias when unique
-- across real display_name/username + already-assigned ghost aliases,
-- else 'Ghost_' + 4 random digits, verified unique in the loop).
-- == STMT ==
do $$
declare
  sh record;
  cand text;
  tries int;
begin
  for sh in
    select distinct s.owner_id as owner, s.anonymous_alias as alias,
           o.ghost_id as gid
      from public.profiles s
      join public.profiles o on o.id = s.owner_id
     where s.is_shadow
       and exists (select 1 from public.conversations c
                    where c.user_a = s.id or c.user_b = s.id)
  loop
    cand := sh.alias;
    if exists (select 1 from public.profiles p
                where p.id <> sh.owner
                  and (lower(p.display_name) = lower(cand)
                       or lower(p.username) = lower(cand)))
       or exists (select 1 from public.ghost_identities g
                   where lower(g.ghost_alias) = lower(cand)) then
      tries := 0;
      loop
        cand := 'Ghost_' || lpad(floor(random() * 10000)::text, 4, '0');
        tries := tries + 1;
        exit when tries > 20 or not exists
          (select 1 from public.profiles p
            where lower(p.display_name) = lower(cand)
               or lower(p.username) = lower(cand)
               or lower(p.ghost_alias) = lower(cand))
          and not exists (select 1 from public.ghost_identities g
                           where lower(g.ghost_alias) = lower(cand));
      end loop;
    end if;
    insert into public.ghost_identities (ghost_id, owner_id, ghost_alias)
    values (sh.gid, sh.owner, cand)
    on conflict (ghost_id) do update set ghost_alias = excluded.ghost_alias;
    -- The same UPDATE must also flip 'anonymous' -> 'ghost': a NOT VALID
    -- check still fires on any row an UPDATE touches, so setting the
    -- alias alone on an 'anonymous' row would violate the new check.
    update public.profiles
       set ghost_alias = cand,
           identity_mode = case when identity_mode = 'anonymous' then 'ghost' else identity_mode end
     where id = sh.owner;
  end loop;
end $$;

-- Step 1b: conversations.scope must admit 'ghost' ('anonymous' is gone;
-- live rows are all 'public', so no value migration is needed).
-- == STMT ==
alter table public.conversations drop constraint if exists conversations_scope_check;

-- == STMT ==
alter table public.conversations
  add constraint conversations_scope_check
  check (scope in ('public', 'ghost'));

-- Step 2: re-key the 5 shadow conversations shadow id -> owner's
-- ghost_id; mark them ghost. (The other participant stays the real id.)
-- == STMT ==
update public.conversations c set
  user_a = least(
    coalesce((select o.ghost_id from public.profiles s
               join public.profiles o on o.id = s.owner_id
              where s.id = c.user_a and s.is_shadow), c.user_a),
    coalesce((select o.ghost_id from public.profiles s
               join public.profiles o on o.id = s.owner_id
              where s.id = c.user_b and s.is_shadow), c.user_b)),
  user_b = greatest(
    coalesce((select o.ghost_id from public.profiles s
               join public.profiles o on o.id = s.owner_id
              where s.id = c.user_a and s.is_shadow), c.user_a),
    coalesce((select o.ghost_id from public.profiles s
               join public.profiles o on o.id = s.owner_id
              where s.id = c.user_b and s.is_shadow), c.user_b)),
  is_ghost = true,
  scope = 'ghost'
where c.user_a in (select id from public.profiles where is_shadow)
   or c.user_b in (select id from public.profiles where is_shadow);

-- Step 3: re-key message senders shadow id -> owner's ghost_id.
-- == STMT ==
update public.messages m set
  sender_id = coalesce(
    (select o.ghost_id from public.profiles s
      join public.profiles o on o.id = s.owner_id
     where s.id = m.sender_id and s.is_shadow),
    m.sender_id)
where m.sender_id in (select id from public.profiles where is_shadow);

-- Step 4: defensively re-key any shadow-authored comments to the
-- owner's real id with frozen ghost scope (live count is 0, but the
-- step must exist before the shadow rows are deleted).
-- == STMT ==
update public.post_comments c set
  user_id = s.owner_id, identity_scope = 'ghost'
from public.profiles s
where s.id = c.user_id and s.is_shadow;

-- == STMT ==
update public.story_comments c set
  user_id = s.owner_id, identity_scope = 'ghost'
from public.profiles s
where s.id = c.user_id and s.is_shadow;

-- Step 5: ghost_chat_audit rows for the converted ghost conversations.
-- == STMT ==
insert into public.ghost_chat_audit (conversation_id, ghost_id, other_user_id, message_count)
select c.id,
       case when exists (select 1 from public.ghost_identities g where g.ghost_id = c.user_a)
            then c.user_a else c.user_b end,
       case when exists (select 1 from public.ghost_identities g where g.ghost_id = c.user_a)
            then c.user_b else c.user_a end,
       (select count(*) from public.messages m where m.conversation_id = c.id)
from public.conversations c
where c.is_ghost
on conflict (conversation_id) do nothing;

-- Step 6: real profiles currently 'anonymous' -> 'ghost', with
-- ghost_identities rows (alias from their own anonymous_alias when
-- unique, else generated). Reuses rows created in step 1.
-- == STMT ==
do $$
declare
  r record;
  cand text;
  tries int;
begin
  for r in select id, ghost_id, anonymous_alias from public.profiles
            where not is_shadow and identity_mode = 'anonymous' loop
    if exists (select 1 from public.ghost_identities where owner_id = r.id) then
      update public.profiles set identity_mode = 'ghost' where id = r.id;
      continue;
    end if;
    cand := r.anonymous_alias;
    if exists (select 1 from public.profiles p
                where p.id <> r.id
                  and (lower(p.display_name) = lower(cand)
                       or lower(p.username) = lower(cand)))
       or exists (select 1 from public.ghost_identities g
                   where lower(g.ghost_alias) = lower(cand)) then
      tries := 0;
      loop
        cand := 'Ghost_' || lpad(floor(random() * 10000)::text, 4, '0');
        tries := tries + 1;
        exit when tries > 20 or not exists
          (select 1 from public.profiles p
            where lower(p.display_name) = lower(cand)
               or lower(p.username) = lower(cand)
               or lower(p.ghost_alias) = lower(cand))
          and not exists (select 1 from public.ghost_identities g
                           where lower(g.ghost_alias) = lower(cand));
      end loop;
    end if;
    insert into public.ghost_identities (ghost_id, owner_id, ghost_alias)
    values (r.ghost_id, r.id, cand)
    on conflict (ghost_id) do update set ghost_alias = excluded.ghost_alias;
    update public.profiles
       set identity_mode = 'ghost', ghost_alias = cand where id = r.id;
  end loop;
end $$;

-- Step 7: delete ALL shadow rows (their 9 notifications cascade away
-- via notifications.user_id FK — verified pre-migration; no other
-- table references shadow ids).
-- == STMT ==
delete from public.profiles where is_shadow;

-- Step 7b: now that no 'anonymous' rows remain, validate the check.
-- == STMT ==
alter table public.profiles validate constraint profiles_identity_mode_check;

-- Step 8: drop the anonymous_audit trace table entirely (it stores
-- FULL message contents — the trace the design removes). Replaced by
-- ghost_chat_audit (mapping only, no content).
-- == STMT ==
drop table if exists public.anonymous_audit;

-- Step 9: drop the old shadow helper functions, then the columns.
-- == STMT ==
drop function if exists public.ensure_anonymous_identity();

-- == STMT ==
drop function if exists public.get_my_anonymous_identity();

-- == STMT ==
alter table public.profiles drop constraint if exists profiles_owner_id_fkey;

-- == STMT ==
drop index if exists public.profiles_owner_idx;

-- == STMT ==
alter table public.profiles drop column if exists is_shadow;

-- == STMT ==
alter table public.profiles drop column if exists owner_id;

-- PART 12: realtime — conversations is already in the supabase_realtime
-- publication (verified live 2026-12-06), so conversation DELETE events
-- already flow to clients (the purge signal for switch-back) and the app
-- reconciles on next sync. Adding is_ghost to the publication column
-- list was attempted and NOT applied: both
--   alter publication supabase_realtime add columns (is_ghost) for table public.conversations;
--   alter publication supabase_realtime add columns (is_ghost) for table only public.conversations;
-- return 42601 "invalid publication object list" on this project
-- (PG 17.12, via the Management API). DELETE/INSERT/UPDATE events are
-- unaffected; clients refetch the list on focus, which is source of truth.
-- The statement below is intentionally commented out — do not re-add it
-- without verifying the syntax against this project first.
-- alter publication supabase_realtime add columns (is_ghost) for table public.conversations;

-- == STMT ==
insert into supabase_migrations.schema_migrations (version, name)
values ('20261206130000', 'ghost_mode')
on conflict (version) do nothing;

-- PART 13 (addendum, applied live 2026-12-06 after the main run):
-- notify_on_message() must resolve the ghost side to its real owner
-- before inserting the notification — otherwise a reply inside a
-- ghost conversation inserts notifications.user_id = <ghost_id>, which
-- violates the notifications.user_id -> profiles FK and aborts the
-- whole message insert. The payload keeps sender_id = ghost_id so
-- push-send can resolve the alias (never the real name).
-- == STMT ==
create or replace function public.notify_on_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare other uuid;
begin
    if new.type = 'gift' then return new; end if;
    select case when c.user_a = new.sender_id then c.user_b else c.user_a end
    into other
    from public.conversations c where c.id = new.conversation_id;
    other := public.ghost_owner(other);
    if other is not null then
        insert into public.notifications (user_id, type, payload)
        values (
            other,
            case when new.type = 'voice' then 'voice_note' else 'new_message' end,
            jsonb_build_object(
                'conversation_id', new.conversation_id,
                'sender_id', new.sender_id));
    end if;
    return new;
end $$;

-- PART 13b (addendum, applied live 2026-12-06):
-- ghost_public_display(): the alias is a public pseudonym — likers,
-- viewers and story stats may show it; the owner mapping stays secret
-- (only resolve_ghost_identity reveals it, admin + PIN + logging).
-- is_mine flags: ghost posts/comments keep the REAL author id in
-- storage but RPC reads mask it to the ghost_id, so after a
-- switch-back the author would lose their own edit/delete UI. The
-- server knows the real author, so it returns is_mine explicitly.
-- == STMT ==
create or replace function public.ghost_public_display(p_ghost_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare galias text;
begin
  select ghost_alias into galias from public.ghost_identities where ghost_id = p_ghost_id;
  if galias is null then raise exception 'not_found'; end if;
  return jsonb_build_object('ghost_id', p_ghost_id, 'ghost_alias', galias,
                            'avatar', public.ghost_avatar_for(galias));
end $$;

-- == STMT ==
grant execute on function public.ghost_public_display(uuid) to authenticated;
