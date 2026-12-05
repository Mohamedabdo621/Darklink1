-- ============================================================
-- DARKLINK — Phase 2 backend: Message Requests (2026-12-05)
--
-- DESIGN CHOICE — new columns on conversations (not a status table,
-- not a members flag):
--   * Least invasive: one status column + one "requested_by" column,
--     default 'accepted', so every existing 1:1 conversation and
--     every group chat behaves exactly as before with zero data
--     migration and zero changes to existing queries.
--   * A separate status table would add a join to every inbox query
--     and a second source of truth for "is this thread visible";
--     a members flag cannot work because 1:1 conversations have no
--     members rows (membership lives in user_a/user_b).
--   * Rule: a BRAND-NEW 1:1 thread starts 'pending' (requested_by =
--     initiator) unless the recipient already follows the initiator
--     — then it starts 'accepted'. Existing threads stay 'accepted'.
--   * While 'pending' the recipient can READ the thread (preview)
--     but cannot reply — enforced by the messages_request_guard
--     trigger; the initiator may keep writing in the request thread.
--     'declined' blocks all new messages; the recipient may still
--     accept later via respond_message_request.
--   * The recipient's inbox must filter request_status = 'accepted'
--     (client-side; UI agent) and show pending threads under
--     Requests via get_message_requests().
--   * Notifications still fire for request messages (the recipient
--     needs to know a request arrived); the client routes them to
--     Requests by the conversation's request_status.
--   * team-auto-reply is UNTOUCHED: a DM to a team account from a
--     non-follower becomes 'pending', but the trigger does not read
--     request_status, so the auto-reply still lands in the same
--     thread and becomes visible to the requester after acceptance.
--
-- Prerequisite (verified 2026-12-05): fresh backup at
--   ~/workspace/goals/darklink-social-app/hidden_files/weekly-backups/2026-12-05/
--   (44 tables, 1,257 rows, 38 storage objects).
-- Rollback: drop the guard trigger + functions, drop the two columns
--   (all existing rows are 'accepted' by default, so dropping the
--   columns loses no user-visible state) and restore the previous
--   get_or_create_conversation body (20261201090000_caller_scope).
-- ============================================================

alter table public.conversations
  add column if not exists request_status text not null default 'accepted',
  add column if not exists requested_by uuid references public.profiles (id) on delete set null;

alter table public.conversations drop constraint if exists conversations_request_status_check;
alter table public.conversations
  add constraint conversations_request_status_check
  check (request_status in ('pending', 'accepted', 'declined'));

-- Requests apply to 1:1 threads only; groups are always 'accepted'.
alter table public.conversations drop constraint if exists conversations_request_shape_check;
alter table public.conversations
  add constraint conversations_request_shape_check
  check (kind = 'dm' or request_status = 'accepted');

create index if not exists conversations_request_idx
    on public.conversations (requested_by, request_status);

-- ---------- get_or_create_conversation: new threads start pending ----------
-- Same STRICT caller-scope rule as 20261201090000 (caller's identity
-- only), plus the request rule for brand-new threads.
create or replace function public.get_or_create_conversation(other uuid, p_scope text default 'public')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  a uuid; b uuid; cid uuid;
  eff_scope text;
  is_new boolean := false;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if other = me then raise exception 'cannot chat with yourself'; end if;
  if public.is_blocked_pair(me, other) then raise exception 'blocked'; end if;
  -- STRICT: the scope is exactly the caller's identity — no inference
  -- from the other party's identity.
  eff_scope := case when p_scope = 'anonymous' then 'anonymous' else 'public' end;
  a := least(me, other); b := greatest(me, other);
  insert into public.conversations (user_a, user_b, scope) values (a, b, eff_scope)
    on conflict (user_a, user_b, scope) do nothing
    returning id into cid;
  if cid is null then
    select id into cid from public.conversations
     where user_a = a and user_b = b and scope = eff_scope;
  else
    is_new := true;
  end if;
  if is_new then
    -- New thread: 'pending' until accepted, unless the recipient
    -- already follows the initiator (known contact — no request).
    update public.conversations
       set request_status = case when exists (
               select 1 from public.follows f
                where f.follower_id = other and f.following_id = me)
             then 'accepted' else 'pending' end,
           requested_by = me
     where id = cid;
  end if;
  return cid;
end $$;

-- ---------- guard: only the requester may write while pending ----------
create or replace function public.guard_message_request()
returns trigger language plpgsql security definer set search_path = public as $$
declare
    st text;
    req_by uuid;
begin
    select request_status, requested_by into st, req_by
      from public.conversations where id = new.conversation_id;
    if st = 'pending' and new.sender_id <> req_by then
        raise exception 'request_pending';
    end if;
    if st = 'declined' then
        raise exception 'request_declined';
    end if;
    return new;
end $$;
drop trigger if exists messages_request_guard on public.messages;
create trigger messages_request_guard before insert on public.messages
    for each row execute function public.guard_message_request();

-- ---------- accept / decline a request (recipient only) ----------
create or replace function public.respond_message_request(p_conversation uuid, p_accept boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    st text;
    req_by uuid;
    new_status text;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select request_status, requested_by into st, req_by
      from public.conversations where id = p_conversation;
    if st is null then raise exception 'not_found'; end if;
    if req_by is null or req_by = me then raise exception 'not_recipient'; end if;
    if not public.is_conversation_member(p_conversation) then
        raise exception 'not_participant';
    end if;
    if st = 'accepted' and not p_accept then
        raise exception 'already_accepted';
    end if;
    new_status := case when p_accept then 'accepted' else 'declined' end;
    update public.conversations set request_status = new_status
     where id = p_conversation;
    return jsonb_build_object('ok', true, 'request_status', new_status);
end $$;

-- ---------- list my pending requests (recipient view, with preview) ----------
-- The last-message preview is intentional: the recipient judges the
-- request by its first message(s), like Instagram. Deleted messages
-- are never previewed. Peer identity follows get_public_profile
-- rules (anonymous peer → alias only).
create or replace function public.get_message_requests(p_limit int default 20)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select coalesce(jsonb_agg(row_to_json(r) order by r.last_message_at desc), '[]'::jsonb)
      into out
      from (
        select
            c.id as conversation_id,
            c.scope,
            c.created_at,
            c.last_message_at,
            peer.id as peer_id,
            case when peer.identity_mode = 'public' and peer.share_info
                      and peer.display_name is not null
                 then peer.display_name else peer.anonymous_alias end as shown_name,
            case when peer.identity_mode = 'public' then peer.username else null end as username,
            case when peer.share_photo then peer.avatar_url else null end as avatar_url,
            peer.is_vip,
            (select m.body from public.messages m
              where m.conversation_id = c.id and not coalesce(m.is_deleted, false)
              order by m.created_at desc limit 1) as last_message_preview,
            (select m.type from public.messages m
              where m.conversation_id = c.id and not coalesce(m.is_deleted, false)
              order by m.created_at desc limit 1) as last_message_type
          from public.conversations c
          join public.profiles peer
            on peer.id = case when c.user_a = me then c.user_b else c.user_a end
         where c.kind = 'dm'
           and c.request_status = 'pending'
           and c.requested_by <> me
           and me in (c.user_a, c.user_b)
           and not public.is_blocked_pair(me, peer.id)
         order by c.last_message_at desc
         limit greatest(1, least(50, coalesce(p_limit, 20)))
      ) r;
    return out;
end $$;
