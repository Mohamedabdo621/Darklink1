-- Final release hardening (prepared 2027-01-02; not deployed by the audit).
-- Safe/idempotent: privilege tightening, missing indexes, Signal realtime,
-- and presence threshold alignment with the client's 3-minute heartbeat.

-- TRUNCATE/REFERENCES/TRIGGER are not governed by RLS. The app never needs
-- them, but Supabase default grants currently give them to authenticated
-- users on most public tables.
revoke truncate, references, trigger
  on all tables in schema public
  from public, anon, authenticated;

-- Future objects created by the migration role should not silently regain
-- those table privileges or public/anon function execution.
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon;

-- Trigger functions do not need direct execution by API roles.
do $$
begin
  if to_regprocedure('public.accept_request_on_reply()') is not null then
    revoke all on function public.accept_request_on_reply()
      from public, anon, authenticated;
  end if;
end $$;

-- Signal envelopes are subscribed to with postgres_changes in the app, but
-- the table was never added to the Realtime publication. Without this,
-- encrypted messages only arrive on the next manual fetch/app open.
do $$
begin
  if to_regclass('public.signal_envelopes') is not null
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'signal_envelopes'
     ) then
    alter publication supabase_realtime add table public.signal_envelopes;
  end if;
end $$;

-- Presence heartbeat is every 180 seconds. A 90-second online threshold
-- makes active users flicker offline between beats; 240 seconds aligns
-- the server with the heartbeat without increasing write load.
create or replace function public.presence_for(viewer uuid, target uuid)
returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  tp public.profiles%rowtype;
  vp public.profiles%rowtype;
  friend boolean;
  online boolean;
begin
  if viewer is null or target is null then
    return jsonb_build_object('online', false, 'last_seen_at', null, 'last_seen_label', null);
  end if;

  select * into tp from public.profiles where id = target;
  select * into vp from public.profiles where id = viewer;
  if tp.id is null then
    return jsonb_build_object('online', false, 'last_seen_at', null, 'last_seen_label', null);
  end if;

  if viewer = target then
    return jsonb_build_object(
      'online', tp.last_seen_at > now() - interval '240 seconds',
      'last_seen_at', tp.last_seen_at,
      'last_seen_label', null
    );
  end if;

  friend := public.is_friend(viewer, target);

  if tp.last_seen_audience = 'none'
     or (tp.last_seen_audience = 'friends' and not friend) then
    online := tp.online_audience = 'all'
      and tp.last_seen_at > now() - interval '240 seconds';
    if vp.last_seen_audience = 'none'
       or (vp.last_seen_audience = 'friends' and not friend) then
      online := false;
    end if;
    return jsonb_build_object(
      'online', coalesce(online, false),
      'last_seen_at', null,
      'last_seen_label', null
    );
  end if;

  if vp.last_seen_audience = 'none'
     or (vp.last_seen_audience = 'friends' and not friend) then
    return jsonb_build_object('online', false, 'last_seen_at', null, 'last_seen_label', null);
  end if;

  online := tp.last_seen_at > now() - interval '240 seconds'
    and (tp.online_audience = 'all' or tp.last_seen_audience = 'all' or friend);

  if friend then
    return jsonb_build_object(
      'online', coalesce(online, false),
      'last_seen_at', tp.last_seen_at,
      'last_seen_label', null
    );
  end if;

  return jsonb_build_object(
    'online', coalesce(online, false),
    'last_seen_at', null,
    'last_seen_label', case
      when tp.last_seen_at is null then null
      when tp.last_seen_at > now() - interval '1 day' then 'recently'
      when tp.last_seen_at > now() - interval '7 days' then 'within_week'
      when tp.last_seen_at > now() - interval '30 days' then 'within_month'
      else 'long_ago'
    end
  );
end $$;

revoke all on function public.presence_for(uuid, uuid) from public, anon;
grant execute on function public.presence_for(uuid, uuid) to authenticated;

-- Missing indexes found by the live audit. These are small-table-safe now
-- and prevent delete/update scans as the tables grow.
create index if not exists feed_sessions_expires_at_idx
  on public.feed_sessions (expires_at);
create index if not exists admin_actions_admin_id_idx
  on public.admin_actions (admin_id);
create index if not exists admin_actions_target_user_id_idx
  on public.admin_actions (target_user_id);
create index if not exists blocks_blocked_id_idx
  on public.blocks (blocked_id);
create index if not exists error_logs_user_id_idx
  on public.error_logs (user_id);
create index if not exists feed_session_items_post_id_idx
  on public.feed_session_items (post_id);
create index if not exists messages_reply_to_id_idx
  on public.messages (reply_to_id);
create index if not exists post_reports_reporter_id_idx
  on public.post_reports (reporter_id);
create index if not exists post_views_post_id_idx
  on public.post_views (post_id);
create index if not exists reports_reported_user_id_idx
  on public.reports (reported_user_id);
create index if not exists reports_reporter_id_idx
  on public.reports (reporter_id);
create index if not exists stories_user_id_created_idx
  on public.stories (user_id, created_at desc);
create index if not exists story_comments_user_id_idx
  on public.story_comments (user_id);

-- Cap Storage objects at the Free-plan per-file ceiling when no explicit
-- bucket limit exists. This does not change existing objects or MIME rules.
update storage.buckets
set file_size_limit = 52428800
where file_size_limit is null;

-- Home feed repost state: get_feed_page omitted reposts_count and
-- reposted_by_me, so the client normalized both to zero/false. Patch the
-- live function definition in place to avoid copying its large body.
do $$
declare
  def text;
  anchor text := '(select count(*) from public.post_comments c where c.post_id = pg.id) as comments_count,';
  replacement text := anchor || E'\n             (select count(*) from public.post_reposts rp where rp.post_id = coalesce(pg.repost_of, pg.id)) as reposts_count,'
    || E'\n             exists (select 1 from public.post_reposts rp where rp.post_id = coalesce(pg.repost_of, pg.id) and rp.user_id = me) as reposted_by_me,';
begin
  def := pg_get_functiondef('public.get_feed_page(uuid, integer, integer)'::regprocedure);
  if position('as reposts_count' in def) = 0 then
    if position(anchor in def) = 0 then
      raise exception 'get_feed_page anchor not found; refusing silent patch';
    end if;
    execute replace(def, anchor, replacement);
  end if;
end $$;

revoke all on function public.get_feed_page(uuid, integer, integer)
  from public, anon;
grant execute on function public.get_feed_page(uuid, integer, integer)
  to authenticated;

-- Prekey claiming must only consume one-time keys. Signed and last-resort
-- keys are long-lived bundle material; allowing claim/delete of those types
-- lets any authenticated account break new Signal sessions for a victim.
create or replace function public.claim_signal_prekey(
  p_user_id uuid,
  p_device_id int,
  p_type text
)
returns table (key_id int, public_key text, signature text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or p_type not in ('ecPreKey', 'kemOneTimePreKey') then
    return;
  end if;

  return query
  delete from public.signal_prekeys
  where user_id = p_user_id
    and device_id = p_device_id
    and type = p_type
    and key_id = (
      select min(key_id)
      from public.signal_prekeys
      where user_id = p_user_id
        and device_id = p_device_id
        and type = p_type
    )
  returning signal_prekeys.key_id, signal_prekeys.public_key, signal_prekeys.signature;
end;
$$;

revoke all on function public.claim_signal_prekey(uuid, int, text)
  from public, anon;
grant execute on function public.claim_signal_prekey(uuid, int, text)
  to authenticated;

-- Envelope inserts must target a real Signal device, respect blocks, and
-- stay within a generous ciphertext bound. This does not make envelope +
-- message-row creation atomic; that still needs an idempotent server RPC.
drop policy if exists signal_envelopes_insert on public.signal_envelopes;
create policy signal_envelopes_insert on public.signal_envelopes
  for insert to authenticated
  with check (
    sender_user_id = auth.uid()
    and char_length(ciphertext) between 1 and 1000000
    and exists (
      select 1
      from public.signal_identities si
      where si.user_id = target_user_id
        and si.device_id = target_device_id
    )
    and not public.is_blocked_pair(sender_user_id, target_user_id)
  );

notify pgrst, 'reload schema';
