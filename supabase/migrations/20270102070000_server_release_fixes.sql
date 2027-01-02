-- Server release fixes (2027-01-02, authorized by Alex: fix all risks).
-- Atomic idempotent Signal send, unread aggregate RPC (client already calls
-- get_unread_counts and falls back to a capped client count), media upload
-- ledger so the media-sign daily quota actually enforces, exact message_id
-- in message notifications, push idempotency columns, retention cleanup,
-- feed candidate window + session cooldown, supporting indexes.
-- Idempotent where practical; safe to re-run.

-- ---------- media upload ledger (media-sign quota was failing open) ----------
create table if not exists public.media_upload_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  bucket text not null,
  size_bytes bigint not null check (size_bytes > 0),
  created_at timestamptz not null default now()
);
create index if not exists media_upload_ledger_user_created_idx
  on public.media_upload_ledger (user_id, created_at desc);
alter table public.media_upload_ledger enable row level security;
revoke all on table public.media_upload_ledger from public, anon, authenticated;
-- No policies: only the service role (media-sign Edge Function) touches it.

-- ---------- push idempotency ----------
alter table public.notifications
  add column if not exists push_sent_at timestamptz,
  add column if not exists push_attempts integer not null default 0;

-- ---------- exact message in notification payload ----------
create or replace function public.notify_on_message()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare other uuid;
begin
  if new.type = 'gift' then return new; end if;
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
        'sender_id', new.sender_id,
        'message_id', new.id));
  end if;
  return new;
end
$function$;
revoke all on function public.notify_on_message() from public, anon, authenticated;

-- ---------- unread aggregate (mirrors client semantics exactly) ----------
-- Client rule: unread = sender <> me AND (my read marker exists
--   ? created_at > marker : read_at is null).
create or replace function public.get_unread_counts()
returns table (conversation_id uuid, unread_count bigint)
language sql
stable
security definer
set search_path = public
as $$
  select c.id,
         count(m.id)
    from public.conversations c
    left join public.messages m
      on m.conversation_id = c.id
     and m.sender_id <> auth.uid()
     and (case when c.user_a = auth.uid() then c.read_a_at else c.read_b_at end is null
            and m.read_at is null
          or case when c.user_a = auth.uid() then c.read_a_at else c.read_b_at end is not null
            and m.created_at > case when c.user_a = auth.uid() then c.read_a_at else c.read_b_at end)
   where auth.uid() is not null
     and (c.user_a = auth.uid() or c.user_b = auth.uid())
   group by c.id;
$$;
revoke all on function public.get_unread_counts() from public, anon;
grant execute on function public.get_unread_counts() to authenticated;

-- ---------- atomic idempotent Signal send ----------
-- One transaction: validate participant/block/request rules (mirroring the
-- messages_insert RLS policy), insert the enc_version=3 message row and all
-- envelopes, or nothing. Retry with the same client_id returns the existing
-- row (duplicate=true) and inserts any missing envelopes, never duplicates.
create or replace function public.send_signal_message(
  p_conversation_id uuid,
  p_client_id text,
  p_type text,
  p_envelopes jsonb,
  p_reply_to_id uuid default null,
  p_story_id uuid default null,
  p_shared_post_id uuid default null,
  p_media_path text default null,
  p_thumbnail_path text default null,
  p_voice_duration integer default null,
  p_waveform jsonb default null,
  p_view_once boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  c public.conversations%rowtype;
  peer uuid;
  msg public.messages%rowtype;
  env jsonb;
  inserted boolean := false;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if p_client_id is null or char_length(p_client_id) not between 1 and 128 then
    raise exception 'bad_client_id';
  end if;
  if p_type is null or p_type not in ('text','voice','image','post') then
    raise exception 'bad_type';
  end if;
  if p_envelopes is null or jsonb_typeof(p_envelopes) <> 'array'
     or jsonb_array_length(p_envelopes) not between 1 and 16 then
    raise exception 'bad_envelopes';
  end if;

  select * into c from public.conversations where id = p_conversation_id for update;
  if not found or me not in (c.user_a, c.user_b) then
    raise exception 'not_participant';
  end if;
  peer := case when c.user_a = me then c.user_b else c.user_a end;
  if public.is_blocked_pair(c.user_a, c.user_b) then
    raise exception 'blocked';
  end if;
  if c.request_state = 'pending' and c.requested_by = me then
    if p_type not in ('text','post')
       or public.pending_request_message_count(c.id, me) >= 3 then
      raise exception 'request_limit';
    end if;
  elsif c.request_state not in ('accepted','pending') then
    raise exception 'request_state';
  end if;
  if p_type = 'post' and p_shared_post_id is null then
    raise exception 'shared_post_required';
  end if;
  if p_shared_post_id is not null and not exists (
    select 1 from public.posts p
     where p.id = p_shared_post_id and not p.is_hidden
       and public.can_view_account(me, public.owner_of(p.author_id))
       and not public.is_blocked_pair(me, public.owner_of(p.author_id))
  ) then
    raise exception 'shared_post_not_visible';
  end if;

  insert into public.messages (
    conversation_id, sender_id, type, body, enc_version, client_id,
    reply_to_id, story_id, shared_post_id, media_path, thumbnail_path,
    voice_duration, waveform, view_once)
  values (
    p_conversation_id, me, p_type, null, 3, p_client_id,
    p_reply_to_id, p_story_id, p_shared_post_id, p_media_path,
    p_thumbnail_path, p_voice_duration, p_waveform, coalesce(p_view_once,false))
  on conflict (sender_id, client_id) where client_id is not null do nothing
  returning * into msg;
  inserted := found;
  if not inserted then
    select * into msg from public.messages
     where sender_id = me and client_id = p_client_id;
    if msg.conversation_id <> p_conversation_id then
      raise exception 'client_id_conflict';
    end if;
  end if;

  for env in select * from jsonb_array_elements(p_envelopes) loop
    if (env->>'target_user_id')::uuid is distinct from peer
       or not exists (
         select 1 from public.signal_identities si
          where si.user_id = peer
            and si.device_id = (env->>'target_device_id')::int)
       or char_length(coalesce(env->>'ciphertext','')) not between 1 and 1000000 then
      raise exception 'bad_envelope';
    end if;
    insert into public.signal_envelopes (
      target_user_id, target_device_id, sender_user_id, sender_device_id,
      ciphertext, message_type, delivery_class, content_kind,
      client_message_id, envelope_timestamp)
    values (
      peer,
      (env->>'target_device_id')::int,
      me,
      coalesce((env->>'sender_device_id')::int, 1),
      env->>'ciphertext',
      coalesce(nullif(env->>'message_type',''), 'prekey'),
      env->>'delivery_class',
      env->>'content_kind',
      coalesce(nullif(env->>'client_message_id',''), p_client_id),
      coalesce(nullif(env->>'envelope_timestamp','')::bigint,
               (extract(epoch from clock_timestamp()) * 1000)::bigint))
    on conflict (sender_user_id, client_message_id)
      where client_message_id is not null do nothing;
  end loop;

  return to_jsonb(msg) || jsonb_build_object('duplicate', not inserted);
end;
$$;
revoke all on function public.send_signal_message(uuid,text,text,jsonb,uuid,uuid,uuid,text,text,integer,jsonb,boolean)
  from public, anon;
grant execute on function public.send_signal_message(uuid,text,text,jsonb,uuid,uuid,uuid,text,text,integer,jsonb,boolean)
  to authenticated;

-- ---------- retention cleanup (conservative windows) ----------
create or replace function public.cleanup_retention()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  n_feed bigint; n_notif bigint; n_err bigint; n_views bigint;
  n_visits bigint; n_tokens bigint; n_env bigint; n_ledger bigint; n_ai bigint;
begin
  delete from public.feed_session_items
   where session_id in (select id from public.feed_sessions
                         where expires_at < now() - interval '7 days');
  delete from public.feed_sessions where expires_at < now() - interval '7 days';
  get diagnostics n_feed = row_count;

  delete from public.notifications
   where is_read and created_at < now() - interval '180 days';
  get diagnostics n_notif = row_count;

  delete from public.error_logs where created_at < now() - interval '90 days';
  get diagnostics n_err = row_count;

  delete from public.post_views where last_seen_at < now() - interval '180 days';
  get diagnostics n_views = row_count;

  delete from public.profile_visits where visited_at < now() - interval '180 days';
  get diagnostics n_visits = row_count;

  delete from public.push_tokens where updated_at < now() - interval '180 days';
  get diagnostics n_tokens = row_count;

  delete from public.signal_envelopes where created_at < now() - interval '90 days';
  get diagnostics n_env = row_count;

  delete from public.media_upload_ledger where created_at < now() - interval '7 days';
  get diagnostics n_ledger = row_count;

  delete from public.ai_messages where created_at < now() - interval '365 days';
  get diagnostics n_ai = row_count;

  return jsonb_build_object(
    'feed_sessions', n_feed, 'notifications', n_notif, 'error_logs', n_err,
    'post_views', n_views, 'profile_visits', n_visits, 'push_tokens', n_tokens,
    'signal_envelopes', n_env, 'media_ledger', n_ledger, 'ai_messages', n_ai);
end;
$$;
revoke all on function public.cleanup_retention() from public, anon, authenticated;

-- Daily 01:30 UTC = 03:30 Africa/Cairo (EET, UTC+2).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'cleanup-retention-daily') then
      perform cron.unschedule('cleanup-retention-daily');
    end if;
    perform cron.schedule('cleanup-retention-daily', '30 1 * * *',
      'select public.cleanup_retention()');
  end if;
end $$;

-- ---------- feed: candidate window + 60s session cooldown ----------
-- Patch the live definition in place (large body). Window: last 90 days,
-- unless fewer than 200 visible posts exist in the window (small/young
-- community keeps the full pool). Cooldown: a session started <60s ago is
-- reused when no just-published post must be forced in.
do $$
declare
  def text;
  window_cond text := ' and (p.created_at > now() - interval ''90 days'''
    || ' or p.id = p_just_published_post_id'
    || ' or (select count(*) from public.posts wp where not wp.is_hidden'
    || ' and wp.created_at > now() - interval ''90 days'') < 200)';
begin
  def := pg_get_functiondef('public.start_feed_session(uuid)'::regprocedure);
  if position('feed-window-90d' in def) = 0 then
    if position('where not p.is_hidden' in def) = 0 then
      raise exception 'start_feed_session anchor not found; refusing silent patch';
    end if;
    def := replace(def, 'where not p.is_hidden',
      'where not p.is_hidden /*feed-window-90d*/' || window_cond);
    -- cooldown reuse right after expired-session cleanup
    def := replace(def,
      'delete from public.feed_sessions' || E'\n   where user_id = me and expires_at < now();',
      'delete from public.feed_sessions' || E'\n   where user_id = me and expires_at < now();'
      || E'\n\n  if p_just_published_post_id is null then'
      || E'\n    select id into sid from public.feed_sessions'
      || E'\n     where user_id = me and expires_at > now()'
      || E'\n       and created_at > now() - interval ''60 seconds'''
      || E'\n     order by created_at desc limit 1;'
      || E'\n    if sid is not null then'
      || E'\n      return jsonb_build_object(''session_id'', sid,'
      || E'\n        ''total'', (select count(*) from public.feed_session_items where session_id = sid),'
      || E'\n        ''previous_last_visit_at'', prev_visit, ''reused'', true);'
      || E'\n    end if;'
      || E'\n  end if;');
    execute def;
  end if;
end $$;
revoke all on function public.start_feed_session(uuid) from public, anon;
grant execute on function public.start_feed_session(uuid) to authenticated;

-- ---------- supporting indexes ----------
create index if not exists messages_unread_idx
  on public.messages (conversation_id, created_at)
  where read_at is null;
create index if not exists signal_envelopes_created_idx
  on public.signal_envelopes (created_at);
create index if not exists push_tokens_updated_idx
  on public.push_tokens (updated_at);
create index if not exists feed_sessions_user_created_idx
  on public.feed_sessions (user_id, created_at desc);
create index if not exists notifications_read_created_idx
  on public.notifications (created_at) where is_read;
create index if not exists post_hashtags_post_idx
  on public.post_hashtags (post_id);

notify pgrst, 'reload schema';
