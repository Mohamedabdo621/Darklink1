-- ============================================================
-- DARKLINK — anonymous shadow identity
-- 20261205130000_anonymous_shadow_identity.sql
-- Approved by Alex 2026-12-05 ~20:58 EET (anonymous-identity redesign, DB part).
--
-- What this does
--   * profiles gains is_shadow + owner_id. Every real account owns one
--     "shadow" row (same anonymous_alias/avatar as the owner) that stands
--     in for them in anonymous conversations and anonymous posts, so a
--     flip to public can never retroactively rename old content.
--   * ensure_anonymous_identity() / get_my_anonymous_identity():
--     lazily create/return the caller's shadow row.
--   * anonymous_audit: service_role-only table. switch_identity('public')
--     archives each deleted anonymous conversation here (owner, anon id,
--     other party, message count + full message JSON) before deleting it.
--   * conversations/messages/posts now key on IDENTITY ids (real id when
--     public, shadow id when anonymous); get_or_create_conversation,
--     send_gift, create_post, get_public_profile, discover_profiles and
--     switch_identity implement the mapping; owner_of()/owns_identity()
--     map any identity id back to its real owner wherever a block check
--     or an ownership check needs a real profile id.
--   * posts / post_comments / story_comments freeze shown_name +
--     author_avatar_url at insert time (backfilled for existing rows);
--     get_timeline / get_trending / get_post_comments / get_story_comments
--     prefer the frozen snapshot and fall back to the live computation.
--   * handle_new_user is unchanged (shadow rows are created lazily).
--
-- Dropped constraints (required, not optional)
--   * profiles_id_fkey (profiles.id -> auth.users(id)): shadow rows have
--     ids that are not auth users, so the FK would forbid their existence.
--     Consequence: deleting an auth user no longer cascades to profiles;
--     account deletion must delete the profile row explicitly (service role).
--   * profiles_anonymous_alias_key (UNIQUE on anonymous_alias): a shadow
--     row MUST carry the same alias as its owner, which UNIQUE would
--     reject. Alias uniqueness for real accounts is still enforced at
--     creation by generate_alias().
--
-- Other deviations / extensions vs the contract (all deliberate)
--   * get_or_create_conversation creates the OTHER party's shadow row on
--     demand if they never went anonymous (e.g. accounts created after
--     this migration); otherwise an anonymous chat with a new user would
--     fail with a NULL participant.
--   * Shadow rows copy the owner's email (profiles.email is NOT NULL).
--   * gift_sends.conversation_id is ON DELETE SET NULL (verified live),
--     so switch_identity deletes need no extra handling.
--   * mark_read / set_message_pinned / guard_message_update and the
--     message_reactions + chat-media storage policies were updated with
--     the same owns_identity() rule as the named policies, or anonymous
--     threads could not be read/pinned/soft-deleted and anonymous media
--     uploads (folder = shadow id) would be rejected.
--   * delete_post / edit_post / toggle_pin_post / toggle_post_like /
--     add_post_comment notify and compare via owner_of(), so the owner of
--     an anonymous post can still manage it and like/comment alerts reach
--     their real inbox instead of the shadow id.
--   * get_timeline 'mine'/'friends' filters and following_author are
--     owner-aware, so your own anonymous posts still show under "mine".
--   * Stories table itself got NO snapshot columns: stories have no
--     server-side insert RPC (direct RLS insert) and author names resolve
--     client-side via get_public_profile, so the frozen-snapshot pattern
--     does not apply there. See the coordinator report for file/line refs.
--   * AMENDMENT 1 (app worker): get_public_profile returns is_shadow in
--     BOTH branches (true for shadow rows, false for real profiles);
--     user/[id].tsx shadow gating reads u.is_shadow.
--   * OVERLOAD DEVIATION (verified live, PGRST203): the contract's
--     3-arg create_post(p_body, p_media_path, p_scope) was created first
--     and then REMOVED again — PostgREST cannot choose between it and
--     the 7-arg overload even on an exact 3-param call (PGRST203,
--     observed 2026-12-05 ~19:17 EET), so the documented simple form
--     could never be called. Only the 7-arg overload (p_scope 7th,
--     default 'public') remains; its defaults cover simple posts, and
--     the app calls it with all 7 params (timeline.ts:83). Same fix for
--     add_post_comment: the 2-arg overload was dropped, only the 3-arg
--     (parent default null) remains — the 2-arg/3-arg pair also 203'd
--     on an exact 2-param call, which broke the app's top-level
--     addPostComment (timeline.ts:160, broken since 20261205120002 added
--     the 3-arg overload). get_timeline keeps both overloads: the app
--     calls it with all 4 params, which resolves unambiguously.
--   * AMENDMENT 2 (app worker): post_comments insert/update/delete RLS
--     accepts the owner's shadow ids via owns_identity(user_id), like
--     messages_insert — the comment-reply fallback in post/[id].tsx
--     inserts with user_id = active identity id, and comment edit is a
--     direct .update() through post_comments_update_own (edit UI gated
--     by isMyIdentityId). No delete flow for comments exists in the app
--     today; the delete policy was widened anyway for consistency.
--   * AMENDMENT 3 — STORIES: deliberately NOT touched. Reasons: (a) no
--     frozen-snapshot pattern applies — fetchStories() reads the stories
--     table directly and author names resolve via get_public_profile at
--     view time (which already returns alias-only for shadow ids); there
--     is no server-side insert RPC to set snapshots. (b) Story creation
--     is keyed to the REAL profile id today (story-new.tsx:32,54 passes
--     me.id; stories.ts createTextStory/createImageStory insert
--     user_id: myId, storage path ${myId}/...). Letting stories be
--     created under the shadow id is a new anonymous-stories feature,
--     not in the approved redesign contract — it needs the app to pass
--     the active identity id plus coordinated RLS changes (insert/delete/
--     read + block checks via owner_of). (c) A DB-only half-step would be
--     worse: widening only stories_insert would create stories the owner
--     cannot delete (stories_delete is user_id = auth.uid()) and that
--     blocked users could read (stories_read checks blocks against the
--     raw user_id, which would be a shadow id that never appears in
--     blocks). If anonymous stories are approved later, the viewer path
--     already works (get_public_profile on a shadow id is alias-only);
--     only the stories insert/delete/read policies + stories storage
--     policies would need the owns_identity()/owner_of() widening.
--   * edit_post still enforces the old 500-char limit (pre-existing
--     inconsistency: create_post was raised to 5000 but edit_post was
--     never updated). Left untouched per contract scope.
-- ============================================================


-- DARKLINK — anonymous shadow identity (2026-12-05, approved by Alex)
-- Migration 20261205130000_anonymous_shadow_identity
-- PART 1: profiles columns + identity helpers + anonymous_audit
-- NOTE on dropped constraints (see also header in the final file):
--  * profiles_id_fkey (profiles.id -> auth.users(id)) is DROPPED: shadow rows
--    have ids that are not auth users, so the FK would forbid their existence.
--    Consequence: deleting an auth user no longer cascades to profiles;
--    account deletion must delete the profile row explicitly (service role).
--  * profiles_anonymous_alias_key (UNIQUE on anonymous_alias) is DROPPED:
--    a shadow row MUST carry the same alias as its owner (contract item 2),
--    which a UNIQUE constraint would reject. Alias uniqueness for real
--    accounts is still enforced at creation by generate_alias().

-- == STMT ==
alter table public.profiles
  add column if not exists is_shadow boolean not null default false,
  add column if not exists owner_id uuid references public.profiles (id) on delete cascade;

-- == STMT ==
alter table public.profiles drop constraint if exists profiles_anonymous_alias_key;

-- == STMT ==
alter table public.profiles drop constraint if exists profiles_id_fkey;

-- == STMT ==
create index if not exists profiles_owner_idx on public.profiles (owner_id);

-- == STMT ==
create or replace function public.owner_of(p_id uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce((select owner_id from public.profiles where id = p_id), p_id);
$$;

-- == STMT ==
create or replace function public.owns_identity(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_id = auth.uid()
     or exists (select 1 from public.profiles where id = p_id and owner_id = auth.uid());
$$;

-- == STMT ==
create or replace function public.identity_folder_ok(p_folder text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_folder = auth.uid()::text
     or exists (select 1 from public.profiles where id::text = p_folder and owner_id = auth.uid());
$$;

-- == STMT ==
create or replace function public.ensure_anonymous_identity()
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  me_row public.profiles%rowtype;
  shadow_id uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select id into shadow_id from public.profiles where owner_id = me;
  if shadow_id is not null then return shadow_id; end if;
  select * into me_row from public.profiles where id = me;
  if not found then raise exception 'profile_not_found'; end if;
  insert into public.profiles
    (id, email, anonymous_alias, avatar_url, is_shadow, owner_id,
     identity_mode, discoverable, share_photo, share_info)
  values
    (gen_random_uuid(), me_row.email, me_row.anonymous_alias, me_row.avatar_url,
     true, me, 'anonymous', false, false, false)
  returning id into shadow_id;
  return shadow_id;
end $$;

-- == STMT ==
create or replace function public.get_my_anonymous_identity()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  sid uuid;
  r public.profiles%rowtype;
begin
  sid := public.ensure_anonymous_identity();
  select * into r from public.profiles where id = sid;
  return jsonb_build_object('id', r.id, 'alias', r.anonymous_alias, 'avatar_url', r.avatar_url);
end $$;

-- == STMT ==
grant execute on function public.ensure_anonymous_identity(), public.get_my_anonymous_identity() to authenticated;

-- == STMT ==
create table if not exists public.anonymous_audit (
    id              uuid primary key default gen_random_uuid(),
    owner_id        uuid not null,
    anon_id         uuid not null,
    other_user_id   uuid not null,
    conversation_id uuid not null,
    message_count   int not null default 0,
    messages        jsonb not null default '[]'::jsonb,
    created_at      timestamptz default now(),
    deleted_at      timestamptz default now()
);

-- == STMT ==
alter table public.anonymous_audit enable row level security;

-- PART 2: conversation/gift/profile RPCs + discover view + switch_identity

-- == STMT ==
create or replace function public.get_or_create_conversation(other uuid, p_scope text default 'public')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  me_active uuid;
  other_active uuid;
  other_row public.profiles%rowtype;
  a uuid; b uuid; cid uuid;
  eff_scope text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if other = me then raise exception 'cannot chat with yourself'; end if;
  if public.is_blocked_pair(me, public.owner_of(other)) then raise exception 'blocked'; end if;
  eff_scope := case when p_scope = 'anonymous' then 'anonymous' else 'public' end;
  if eff_scope = 'anonymous' then
    me_active := public.ensure_anonymous_identity();
    -- The other party's shadow id. It always exists after the backfill, but
    -- a user created after the migration has none until they go anonymous
    -- themselves, so create it on demand here (same alias/avatar as theirs).
    select id into other_active from public.profiles where owner_id = other;
    if other_active is null then
      if exists (select 1 from public.profiles where id = other and is_shadow) then
        other_active := other;
      else
        select * into other_row from public.profiles where id = other;
        if not found then raise exception 'not_found'; end if;
        insert into public.profiles
          (id, email, anonymous_alias, avatar_url, is_shadow, owner_id,
           identity_mode, discoverable, share_photo, share_info)
        values
          (gen_random_uuid(), other_row.email, other_row.anonymous_alias,
           other_row.avatar_url, true, other, 'anonymous', false, false, false)
        returning id into other_active;
      end if;
    end if;
  else
    me_active := me;
    other_active := public.owner_of(other);
  end if;
  if me_active = other_active then raise exception 'cannot chat with yourself'; end if;
  a := least(me_active, other_active); b := greatest(me_active, other_active);
  insert into public.conversations (user_a, user_b, scope) values (a, b, eff_scope)
    on conflict (user_a, user_b, scope) do nothing;
  select id into cid from public.conversations where user_a = a and user_b = b and scope = eff_scope;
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

    select identity_mode into me_mode from public.profiles where id = me;
    me_active := case when me_mode = 'anonymous'
                      then public.ensure_anonymous_identity() else me end;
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
create or replace function public.get_public_profile(target uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.profiles%rowtype;
begin
    select * into p from public.profiles where id = target;
    if not found then return null; end if;
    if p.is_shadow then
        if exists (select 1 from public.blocks b
                   where (b.blocker_id = auth.uid() and b.blocked_id = p.owner_id)
                      or (b.blocker_id = p.owner_id and b.blocked_id = auth.uid())) then
            return null;
        end if;
        return jsonb_build_object(
            'id', p.id,
            'is_shadow', p.is_shadow,
            'shown_name', p.anonymous_alias,
            'username', null,
            'avatar_url', p.avatar_url,
            'bio', null,
            'identity_mode', 'anonymous',
            'is_vip', false,
            'created_at', p.created_at);
    end if;
    if exists (select 1 from public.blocks b
               where (b.blocker_id = auth.uid() and b.blocked_id = target)
                  or (b.blocker_id = target and b.blocked_id = auth.uid())) then
        return null;
    end if;
    return jsonb_build_object(
        'id', p.id,
        'is_shadow', p.is_shadow,
        'shown_name', case when p.identity_mode = 'public' and p.share_info
                           then coalesce(p.display_name, p.anonymous_alias)
                           else p.anonymous_alias end,
        'display_name', case when p.identity_mode = 'public' and p.share_info
                             then p.display_name else null end,
        'anonymous_alias', p.anonymous_alias,
        'username', case when p.identity_mode = 'public' and p.share_info
                         then p.username else null end,
        'avatar_url', case when p.share_photo then p.avatar_url else null end,
        'bio', case when p.share_info then p.bio else null end,
        'identity_mode', p.identity_mode,
        'is_vip', p.is_vip,
        'interests', case when p.share_info then p.interests else '{}'::text[] end,
        'last_seen_at', case when p.show_last_seen then p.last_seen_at else null end,
        'public_id', p.public_id,
        'public_code', p.public_code,
        'created_at', p.created_at,
        'followers_count', (select count(*) from public.follows where following_id = target),
        'following_count', (select count(*) from public.follows where follower_id = target),
        'follows_me', exists (select 1 from public.follows
                               where follower_id = target and following_id = auth.uid()));
end $$;

-- == STMT ==
create or replace view public.discover_profiles as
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
  and not p.is_shadow
  and p.identity_mode = 'public'
  and p.id <> auth.uid()
  and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = p.id)
         or (b.blocker_id = p.id and b.blocked_id = auth.uid()))
union all
select
    s.id,
    s.anonymous_alias as shown_name,
    null::text as username,
    s.avatar_url,
    null::text as bio,
    'anonymous'::text as identity_mode,
    false as is_vip,
    '{}'::text[] as interests,
    null::timestamptz as last_seen_at,
    s.created_at,
    null::text as public_code
from public.profiles s
join public.profiles o on o.id = s.owner_id
where s.is_shadow
  and o.discoverable
  and o.identity_mode = 'anonymous'
  and s.owner_id <> auth.uid()
  and not exists (
      select 1 from public.blocks b
      where (b.blocker_id = auth.uid() and b.blocked_id = s.owner_id)
         or (b.blocker_id = s.owner_id and b.blocked_id = auth.uid()));

-- == STMT ==
create or replace function public.switch_identity(p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  my_shadow uuid;
  r record;
  n int := 0;
  paths text[] := '{}';
  v_paths text[];
  msgs jsonb;
  cnt int;
  other_participant uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if p_mode = 'public' then
    my_shadow := public.ensure_anonymous_identity();
    for r in select c.id, c.user_a, c.user_b from public.conversations c
             where c.scope = 'anonymous'
               and (c.user_a = me or c.user_b = me
                    or c.user_a = my_shadow or c.user_b = my_shadow)
             order by c.created_at loop
      other_participant := case when r.user_a = me or r.user_a = my_shadow
                                then r.user_b else r.user_a end;
      select count(*),
             coalesce(jsonb_agg(jsonb_build_object(
                 'sender_id', m.sender_id,
                 'type', m.type,
                 'body', m.body,
                 'media_path', m.media_path,
                 'created_at', m.created_at) order by m.created_at), '[]'::jsonb)
        into cnt, msgs
        from public.messages m where m.conversation_id = r.id;
      insert into public.anonymous_audit
        (owner_id, anon_id, other_user_id, conversation_id, message_count, messages, deleted_at)
      values
        (me, my_shadow, public.owner_of(other_participant), r.id, cnt, msgs, now());
      select coalesce(array_agg(distinct m.media_path), '{}'::text[])
        into v_paths
        from public.messages m
       where m.conversation_id = r.id and m.media_path is not null;
      paths := paths || v_paths;
      delete from public.conversations where id = r.id;
      n := n + 1;
    end loop;
    update public.profiles set identity_mode = 'public' where id = me;
    return jsonb_build_object('ok', true, 'deleted_conversations', n,
                              'storage_paths', to_jsonb(paths));
  elsif p_mode = 'anonymous' then
    perform public.ensure_anonymous_identity();
    update public.profiles set identity_mode = 'anonymous' where id = me;
    return jsonb_build_object('ok', true, 'deleted_conversations', 0,
                              'storage_paths', '[]'::jsonb);
  else
    raise exception 'bad_mode';
  end if;
end $$;

-- == STMT ==
grant execute on function public.switch_identity(text) to authenticated;

-- PART 3: posts/comments/story-comments frozen snapshots + timeline + post RPCs

-- == STMT ==
alter table public.posts
  add column if not exists identity_scope text not null default 'public'
    check (identity_scope in ('public', 'anonymous')),
  add column if not exists shown_name text,
  add column if not exists author_avatar_url text;

-- == STMT ==
-- Single create_post overload only (see header): the 3-arg form is NOT
-- created — PostgREST cannot resolve it against the 7-arg form (PGRST203
-- even on an exact 3-param call, verified live), and the 7-arg form with
-- defaults covers simple posts too.
drop function if exists public.create_post(text, text);

-- == STMT ==
drop function if exists public.create_post(text, text, text);

-- == STMT ==
drop function if exists public.create_post(text, text, text, integer, jsonb, uuid);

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
  me_active uuid;
  act public.profiles%rowtype;
  pid uuid; today int; opt_count int;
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
    me_active := case when p_scope = 'anonymous'
                      then public.ensure_anonymous_identity() else me end;
    select * into act from public.profiles where id = me_active;
    select count(*) into today from public.posts
     where author_id = me_active and created_at >= date_trunc('day', now());
    if today >= 10 then raise exception 'daily_limit'; end if;
    insert into public.posts (author_id, body, media_path, media_type,
                              voice_duration, poll, repost_of,
                              identity_scope, shown_name, author_avatar_url)
    values (me_active, coalesce(trim(p_body), ''), nullif(p_media_path, ''),
            p_media_type, p_voice_duration, p_poll, p_repost_of,
            case when p_scope = 'anonymous' then 'anonymous' else 'public' end,
            case when p_scope = 'anonymous' then act.anonymous_alias
                 when act.identity_mode = 'public' and act.share_info
                 then coalesce(act.display_name, act.anonymous_alias)
                 else act.anonymous_alias end,
            case when p_scope = 'anonymous' then act.avatar_url
                 when act.share_photo then act.avatar_url else null end)
    returning id into pid;
    insert into public.notifications (user_id, type, payload)
    select f.follower_id, 'account',
           jsonb_build_object('kind', 'post_new', 'post_id', pid, 'author_id', me_active)
      from public.follows f
     where f.following_id = me
       and f.follower_id <> me
       and not public.is_blocked_pair(f.follower_id, me);
    return jsonb_build_object('ok', true, 'id', pid);
end $$;

-- == STMT ==
update public.posts p set
  identity_scope = 'public',
  shown_name = case when pr.identity_mode = 'public' and pr.share_info
                    then coalesce(pr.display_name, pr.anonymous_alias)
                    else pr.anonymous_alias end,
  author_avatar_url = case when pr.share_photo then pr.avatar_url else null end
from public.profiles pr where pr.id = p.author_id;

-- == STMT ==
alter table public.post_comments
  add column if not exists shown_name text,
  add column if not exists author_avatar_url text;

-- == STMT ==
update public.post_comments c set
  shown_name = case when pr.identity_mode = 'public' and pr.share_info
                    then coalesce(pr.display_name, pr.anonymous_alias)
                    else pr.anonymous_alias end,
  author_avatar_url = case when pr.share_photo then pr.avatar_url else null end
from public.profiles pr where pr.id = c.user_id;

-- == STMT ==
-- Single add_post_comment overload only (see header): the 2-arg form is
-- dropped — PostgREST cannot resolve it against the 3-arg form (PGRST203
-- even on an exact 2-param call, verified live), which broke the app's
-- top-level addPostComment (timeline.ts:160). The 3-arg form
-- (p_parent_comment_id default null) covers 2-param calls identically.
drop function if exists public.add_post_comment(uuid, text);

-- == STMT ==
create or replace function public.add_post_comment(p_post uuid, p_body text, p_parent_comment_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  author uuid; parent_author uuid; cid uuid;
  me_row public.profiles%rowtype;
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
    insert into public.post_comments (post_id, user_id, body, parent_comment_id, shown_name, author_avatar_url)
    values (p_post, me, trim(p_body), p_parent_comment_id,
            case when me_row.identity_mode = 'public' and me_row.share_info
                 then coalesce(me_row.display_name, me_row.anonymous_alias)
                 else me_row.anonymous_alias end,
            case when me_row.share_photo then me_row.avatar_url else null end)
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
            c.id, c.post_id, c.user_id, c.body, c.created_at,
            c.parent_comment_id, c.edited_at,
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
alter table public.story_comments
  add column if not exists shown_name text,
  add column if not exists author_avatar_url text;

-- == STMT ==
update public.story_comments c set
  shown_name = case when pr.identity_mode = 'public' and pr.share_info
                    then coalesce(pr.display_name, pr.anonymous_alias)
                    else pr.anonymous_alias end,
  author_avatar_url = case when pr.share_photo then pr.avatar_url else null end
from public.profiles pr where pr.id = c.user_id;

-- == STMT ==
create or replace function public.add_story_comment(p_story uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  author uuid; cid uuid;
  me_row public.profiles%rowtype;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    if p_body is null or char_length(trim(p_body)) < 1
       or char_length(p_body) > 500 then raise exception 'bad_body'; end if;
    select user_id into author from public.stories
     where id = p_story and expires_at > now();
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
    select * into me_row from public.profiles where id = me;
    insert into public.story_comments (story_id, user_id, body, shown_name, author_avatar_url)
    values (p_story, me, trim(p_body),
            case when me_row.identity_mode = 'public' and me_row.share_info
                 then coalesce(me_row.display_name, me_row.anonymous_alias)
                 else me_row.anonymous_alias end,
            case when me_row.share_photo then me_row.avatar_url else null end)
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
            c.id, c.story_id, c.user_id, c.body, c.created_at,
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
create or replace function public.get_timeline(
    p_before timestamptz default null, p_limit int default 20)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select coalesce(jsonb_agg(row_to_json(r) order by r.created_at desc), '[]'::jsonb)
      into out
      from (
        select
            p.id, p.author_id, p.body, p.media_path, p.created_at,
            coalesce(p.shown_name,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            case when pr.identity_mode = 'public' then pr.username else null end as username,
            coalesce(p.author_avatar_url,
              case when pr.share_photo then pr.avatar_url else null end) as avatar_url,
            pr.is_vip,
            (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
            (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
            exists (select 1 from public.post_likes l
                     where l.post_id = p.id and l.user_id = me) as liked_by_me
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
declare me uuid := auth.uid(); out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select coalesce(jsonb_agg(row_to_json(r)
      order by (case when p_filter = 'trending' then r.likes_count end) desc nulls last,
               (case when p_filter = 'mine' then r.is_pinned end) desc nulls last,
               r.created_at desc), '[]'::jsonb)
      into out
      from (
        select
            p.id, p.author_id, p.body, p.media_path, p.media_type,
            p.voice_duration, p.repost_of, p.is_pinned, p.poll,
            p.created_at,
            (p.edited_at is not null) as edited,
            coalesce(p.shown_name,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            case when pr.identity_mode = 'public' then pr.username else null end as username,
            coalesce(p.author_avatar_url,
              case when pr.share_photo then pr.avatar_url else null end) as avatar_url,
            pr.is_vip,
            (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
            (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
            exists (select 1 from public.post_likes l
                     where l.post_id = p.id and l.user_id = me) as liked_by_me,
            exists (select 1 from public.saved_posts s
                     where s.post_id = p.id and s.user_id = me) as saved_by_me,
            exists (select 1 from public.follows f
                     where f.follower_id = me
                       and f.following_id = public.owner_of(p.author_id)) as following_author,
            (select coalesce(jsonb_agg(v.cnt order by v.idx), '[]'::jsonb)
               from (select o.idx, count(pv.user_id) as cnt
                       from generate_series(0, jsonb_array_length(p.poll -> 'options') - 1) o(idx)
                       left join public.poll_votes pv
                         on pv.post_id = p.id and pv.option_index = o.idx
                      group by o.idx) v) as poll_votes,
            (select option_index from public.poll_votes
              where post_id = p.id and user_id = me) as my_vote,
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
declare me uuid := auth.uid(); out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb)
      into out
      from (
        select
            p.id, p.author_id, p.body, p.media_path, p.media_type,
            p.voice_duration, p.created_at,
            coalesce(p.shown_name,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            coalesce(p.author_avatar_url,
              case when pr.share_photo then pr.avatar_url else null end) as avatar_url,
            pr.is_vip,
            (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
            (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
            exists (select 1 from public.post_likes l
                     where l.post_id = p.id and l.user_id = me) as liked_by_me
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

-- == STMT ==
create or replace function public.delete_post(p_post uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); author uuid;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select author_id into author from public.posts where id = p_post;
    if author is null then raise exception 'not_found'; end if;
    if public.owner_of(author) <> me and not public.is_admin() then raise exception 'forbidden'; end if;
    delete from public.posts where id = p_post;
    return jsonb_build_object('ok', true);
end $$;

-- == STMT ==
create or replace function public.edit_post(p_post uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); author uuid;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    if p_body is null or char_length(trim(p_body)) < 1
       or char_length(p_body) > 500 then raise exception 'bad_body'; end if;
    select author_id into author from public.posts where id = p_post;
    if author is null then raise exception 'not_found'; end if;
    if public.owner_of(author) <> me then raise exception 'forbidden'; end if;
    update public.posts set body = trim(p_body), edited_at = now() where id = p_post;
    return jsonb_build_object('ok', true);
end $$;

-- == STMT ==
create or replace function public.toggle_pin_post(p_post uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); author uuid; pinned boolean;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select author_id, is_pinned into author, pinned from public.posts where id = p_post;
    if author is null then raise exception 'not_found'; end if;
    if public.owner_of(author) <> me then raise exception 'forbidden'; end if;
    if pinned then
        update public.posts set is_pinned = false where id = p_post;
        return jsonb_build_object('ok', true, 'pinned', false);
    end if;
    update public.posts set is_pinned = false
     where author_id = me or public.owner_of(author_id) = me;
    update public.posts set is_pinned = true where id = p_post;
    return jsonb_build_object('ok', true, 'pinned', true);
end $$;

-- == STMT ==
create or replace function public.toggle_post_like(p_post uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    author uuid;
    liked boolean;
    cnt int;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select author_id into author from public.posts
     where id = p_post and not is_hidden;
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, public.owner_of(author)) then raise exception 'blocked'; end if;
    if exists (select 1 from public.post_likes
                where post_id = p_post and user_id = me) then
        delete from public.post_likes where post_id = p_post and user_id = me;
        liked := false;
    else
        insert into public.post_likes (post_id, user_id) values (p_post, me);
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

-- PART 4: RLS policies (shadow-aware) + guard updates + one-time data migration
-- gift_sends.conversation_id FK is ON DELETE SET NULL (verified live), so
-- switch_identity conversation deletes do NOT block and need no handling.

-- == STMT ==
drop policy if exists conv_participant_read on public.conversations;
create policy conv_participant_read on public.conversations
    for select using (
        (public.owns_identity(user_a) or public.owns_identity(user_b))
        and not public.is_blocked_pair(public.owner_of(user_a), public.owner_of(user_b)));

-- == STMT ==
drop policy if exists messages_read on public.messages;
create policy messages_read on public.messages
  for select using (
    exists (select 1 from public.conversations c
             where c.id = messages.conversation_id
               and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))
               and not public.is_blocked_pair(public.owner_of(c.user_a), public.owner_of(c.user_b))));

-- == STMT ==
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages
    for insert with check (
        public.owns_identity(sender_id)
        and exists (
            select 1 from public.conversations c
            where c.id = messages.conversation_id
              and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))
              and not public.is_blocked_pair(public.owner_of(c.user_a), public.owner_of(c.user_b))));

-- == STMT ==
drop policy if exists messages_soft_delete on public.messages;
create policy messages_soft_delete on public.messages
    for update using (public.owns_identity(sender_id))
    with check (public.owns_identity(sender_id));

-- == STMT ==
drop policy if exists posts_insert_own on public.posts;
create policy posts_insert_own on public.posts
    for insert with check (public.owns_identity(author_id));

-- == STMT ==
drop policy if exists posts_delete_own on public.posts;
create policy posts_delete_own on public.posts
    for delete using (public.owns_identity(author_id));

-- == STMT ==
drop policy if exists posts_update_own on public.posts;
create policy posts_update_own on public.posts
    for update using (public.owns_identity(author_id));

-- == STMT ==
drop policy if exists posts_read on public.posts;
create policy posts_read on public.posts
    for select using (
        not is_hidden
        and not public.is_blocked_pair(auth.uid(), public.owner_of(author_id)));

-- == STMT ==
drop policy if exists post_likes_read on public.post_likes;
create policy post_likes_read on public.post_likes
    for select using (
        exists (select 1 from public.posts p
                 where p.id = post_likes.post_id and not p.is_hidden
                   and not public.is_blocked_pair(auth.uid(), public.owner_of(p.author_id))));

-- == STMT ==
drop policy if exists post_comments_read on public.post_comments;
create policy post_comments_read on public.post_comments
    for select using (
        exists (select 1 from public.posts p
                 where p.id = post_comments.post_id and not p.is_hidden
                   and not public.is_blocked_pair(auth.uid(), public.owner_of(p.author_id))));

-- == STMT ==
drop policy if exists post_media_read on public.post_media;
create policy post_media_read on public.post_media
    for select using (
        exists (select 1 from public.posts p
                 where p.id = post_media.post_id and not p.is_hidden
                   and not public.is_blocked_pair(auth.uid(), public.owner_of(p.author_id))));

-- == STMT ==
drop policy if exists poll_votes_read on public.poll_votes;
create policy poll_votes_read on public.poll_votes
    for select using (
        exists (select 1 from public.posts p
                 where p.id = poll_votes.post_id and not p.is_hidden
                   and not public.is_blocked_pair(auth.uid(), public.owner_of(p.author_id))));

-- == STMT ==
drop policy if exists post_reposts_read on public.post_reposts;
create policy post_reposts_read on public.post_reposts
    for select using (
        exists (select 1 from public.posts p
                 where p.id = post_reposts.post_id and not p.is_hidden
                   and not public.is_blocked_pair(auth.uid(), public.owner_of(p.author_id))));

-- == STMT ==
drop policy if exists post_comments_insert_own on public.post_comments;
create policy post_comments_insert_own on public.post_comments
    for insert with check (public.owns_identity(user_id));

-- == STMT ==
drop policy if exists post_comments_update_own on public.post_comments;
create policy post_comments_update_own on public.post_comments
    for update using (public.owns_identity(user_id))
    with check (public.owns_identity(user_id));

-- == STMT ==
drop policy if exists post_comments_delete_own on public.post_comments;
create policy post_comments_delete_own on public.post_comments
    for delete using (public.owns_identity(user_id));

-- == STMT ==
drop policy if exists post_media_insert_own on public.post_media;
create policy post_media_insert_own on public.post_media
    for insert with check (
        exists (select 1 from public.posts p
                 where p.id = post_media.post_id and public.owns_identity(p.author_id)));

-- == STMT ==
drop policy if exists post_media_delete_own on public.post_media;
create policy post_media_delete_own on public.post_media
    for delete using (
        exists (select 1 from public.posts p
                 where p.id = post_media.post_id and public.owns_identity(p.author_id)));

-- == STMT ==
drop policy if exists reactions_read on public.message_reactions;
create policy reactions_read on public.message_reactions
    for select using (exists (
        select 1 from public.messages m
        join public.conversations c on c.id = m.conversation_id
        where m.id = message_reactions.message_id
          and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))));

-- == STMT ==
drop policy if exists reactions_write on public.message_reactions;
create policy reactions_write on public.message_reactions
    for insert with check (
        user_id = auth.uid()
        and exists (
            select 1 from public.messages m
            join public.conversations c on c.id = m.conversation_id
            where m.id = message_reactions.message_id
              and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))));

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

-- == STMT ==
drop policy if exists profiles_self_read on public.profiles;
create policy profiles_self_read on public.profiles
    for select using (auth.uid() = id or owner_id = auth.uid());

-- == STMT ==
drop policy if exists profiles_self_update on public.profiles;
create policy profiles_self_update on public.profiles
    for update using (auth.uid() = id or owner_id = auth.uid())
    with check (auth.uid() = id or owner_id = auth.uid());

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
insert into public.profiles
  (id, email, anonymous_alias, avatar_url, is_shadow, owner_id,
   identity_mode, discoverable, share_photo, share_info)
select gen_random_uuid(), p.email, p.anonymous_alias, p.avatar_url,
       true, p.id, 'anonymous', false, false, false
from public.profiles p
where not p.is_shadow
  and not exists (select 1 from public.profiles s where s.owner_id = p.id);

-- == STMT ==
update public.conversations c set
  user_a = least(
    coalesce((select id from public.profiles s where s.is_shadow and s.owner_id = c.user_a), c.user_a),
    coalesce((select id from public.profiles s where s.is_shadow and s.owner_id = c.user_b), c.user_b)),
  user_b = greatest(
    coalesce((select id from public.profiles s where s.is_shadow and s.owner_id = c.user_a), c.user_a),
    coalesce((select id from public.profiles s where s.is_shadow and s.owner_id = c.user_b), c.user_b))
where c.scope = 'anonymous';

-- == STMT ==
update public.messages m set
  sender_id = coalesce(
    (select id from public.profiles s where s.is_shadow and s.owner_id = m.sender_id),
    m.sender_id)
where m.conversation_id in (select id from public.conversations where scope = 'anonymous');

-- == STMT ==
insert into supabase_migrations.schema_migrations (version, name)
values ('20261205130000', 'anonymous_shadow_identity')
on conflict (version) do nothing;
