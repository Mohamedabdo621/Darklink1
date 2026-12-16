-- Privacy items 2-7 (Alex approved models 2026-12-16)
begin;

-- 2/3/4/5/6/7 profile columns
alter table public.profiles
  add column if not exists is_private boolean not null default false,
  add column if not exists discoverability text not null default 'direct'
    check (discoverability in ('all','direct','none')),
  add column if not exists last_seen_audience text not null default 'friends'
    check (last_seen_audience in ('all','friends','none')),
  add column if not exists online_audience text not null default 'same'
    check (online_audience in ('same','all')),
  add column if not exists read_receipts boolean not null default true,
  add column if not exists show_visitors boolean not null default false,
  add column if not exists close_friends uuid[] not null default '{}';

-- migrate existing choices (only first run: rows still at defaults get mapped)
update public.profiles set discoverability = case when discoverable then 'all' else 'direct' end;
update public.profiles set last_seen_audience = case when show_last_seen then 'all' else 'none' end;
-- under-18 already known: private
update public.profiles set is_private = true
 where birthdate is not null and birthdate > (current_date - interval '18 years');

-- calmer defaults for NEW users
alter table public.profiles alter column discoverability set default 'direct';
alter table public.profiles alter column last_seen_audience set default 'friends';
alter table public.profiles alter column show_last_seen set default true;
alter table public.profiles alter column discoverable set default false;

-- sync legacy booleans + under-18 force-private + private->public accepts pending
create or replace function public.privacy_profile_sync() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.birthdate is not null and new.birthdate > (current_date - interval '18 years') then
    new.is_private := true;
  end if;
  new.discoverable := (new.discoverability = 'all');
  new.show_last_seen := (new.last_seen_audience <> 'none');
  return new;
end $$;
drop trigger if exists privacy_profile_sync_trg on public.profiles;
create trigger privacy_profile_sync_trg before insert or update on public.profiles
  for each row execute function public.privacy_profile_sync();

-- helpers
create or replace function public.is_friend(a uuid, b uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select a is not null and b is not null and a <> b
    and exists (select 1 from public.follows where follower_id=a and following_id=b)
    and exists (select 1 from public.follows where follower_id=b and following_id=a)
$$;

create or replace function public.can_view_account(viewer uuid, target uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select viewer is not null and target is not null and (
    viewer = target
    or not coalesce((select is_private from public.profiles where id=target), false)
    or exists (select 1 from public.follows where follower_id=viewer and following_id=target)
  ) and not public.is_blocked_pair(viewer, target)
$$;

-- presence with audience + reciprocity + approximate for non-friends
create or replace function public.presence_for(viewer uuid, target uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare tp public.profiles%rowtype; vp public.profiles%rowtype; friend boolean; online boolean;
begin
  if viewer is null or target is null then return jsonb_build_object('online',false,'last_seen_at',null,'last_seen_label',null); end if;
  select * into tp from public.profiles where id=target;
  select * into vp from public.profiles where id=viewer;
  if tp.id is null then return jsonb_build_object('online',false,'last_seen_at',null,'last_seen_label',null); end if;
  if viewer = target then
    return jsonb_build_object('online', tp.last_seen_at > now()-interval '90 seconds',
      'last_seen_at', tp.last_seen_at, 'last_seen_label', null);
  end if;
  friend := public.is_friend(viewer,target);
  -- target audience gate
  if tp.last_seen_audience='none' or (tp.last_seen_audience='friends' and not friend) then
    -- online may still be public if online_audience='all'
    online := tp.online_audience='all' and tp.last_seen_at > now()-interval '90 seconds';
    -- reciprocity: viewer hiding from target sees nothing
    if vp.last_seen_audience='none' or (vp.last_seen_audience='friends' and not friend) then online := false; end if;
    return jsonb_build_object('online', coalesce(online,false), 'last_seen_at', null, 'last_seen_label', null);
  end if;
  -- reciprocity
  if vp.last_seen_audience='none' or (vp.last_seen_audience='friends' and not friend) then
    return jsonb_build_object('online',false,'last_seen_at',null,'last_seen_label',null);
  end if;
  online := tp.last_seen_at > now()-interval '90 seconds'
    and (tp.online_audience='all' or tp.last_seen_audience='all' or friend);
  if friend then
    return jsonb_build_object('online', coalesce(online,false), 'last_seen_at', tp.last_seen_at, 'last_seen_label', null);
  else
    return jsonb_build_object('online', coalesce(online,false), 'last_seen_at', null,
      'last_seen_label', case
        when tp.last_seen_at is null then null
        when tp.last_seen_at > now()-interval '1 day' then 'recently'
        when tp.last_seen_at > now()-interval '7 days' then 'within_week'
        when tp.last_seen_at > now()-interval '30 days' then 'within_month'
        else 'long_ago' end);
  end if;
end $$;

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type = any (array['new_message','voice_note','gift_received','purchase_success',
                           'account','security','app_update','follow_request','follow_accepted']));

-- 3 follow requests
create table if not exists public.follow_requests (
  requester_id uuid not null references public.profiles(id) on delete cascade,
  target_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (requester_id, target_id)
);
alter table public.follow_requests enable row level security;
drop policy if exists follow_requests_read on public.follow_requests;
create policy follow_requests_read on public.follow_requests for select
  using (auth.uid() in (requester_id, target_id));

create or replace function public.toggle_follow(p_user uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid(); target_private boolean;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if p_user = me then raise exception 'bad_target'; end if;
  select is_private into target_private from public.profiles where id=p_user;
  if not found then raise exception 'not_found'; end if;
  if public.is_blocked_pair(me,p_user) then raise exception 'blocked'; end if;
  if exists (select 1 from public.follows where follower_id=me and following_id=p_user) then
    delete from public.follows where follower_id=me and following_id=p_user;
    return jsonb_build_object('ok',true,'following',false,'requested',false);
  end if;
  if target_private then
    if exists (select 1 from public.follow_requests where requester_id=me and target_id=p_user) then
      delete from public.follow_requests where requester_id=me and target_id=p_user;
      return jsonb_build_object('ok',true,'following',false,'requested',false);
    end if;
    insert into public.follow_requests(requester_id,target_id) values(me,p_user);
    insert into public.notifications(user_id,type,payload)
      values(p_user,'follow_request', jsonb_build_object('actor_id',me));
    return jsonb_build_object('ok',true,'following',false,'requested',true);
  end if;
  insert into public.follows(follower_id,following_id) values(me,p_user);
  return jsonb_build_object('ok',true,'following',true,'requested',false);
end $$;

create or replace function public.list_follow_requests() returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid(); out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', pr.id,
    'shown_name', case when pr.identity_mode='public' and pr.share_info and pr.display_name is not null then pr.display_name else pr.anonymous_alias end,
    'username', case when pr.identity_mode='public' then pr.username else null end,
    'avatar_url', case when pr.share_photo then pr.avatar_url else null end,
    'public_code', pr.public_code, 'created_at', fr.created_at) order by fr.created_at desc),'[]'::jsonb)
  into out from public.follow_requests fr join public.profiles pr on pr.id=fr.requester_id
  where fr.target_id=me and not public.is_blocked_pair(me,fr.requester_id);
  return out;
end $$;

create or replace function public.decide_follow_request(p_requester uuid, p_accept boolean) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.follow_requests where requester_id=p_requester and target_id=me) then
    raise exception 'not_found'; end if;
  delete from public.follow_requests where requester_id=p_requester and target_id=me;
  if p_accept then
    insert into public.follows(follower_id,following_id) values(p_requester,me) on conflict do nothing;
    insert into public.notifications(user_id,type,payload)
      values(p_requester,'follow_accepted', jsonb_build_object('actor_id',me));
  end if;
  return jsonb_build_object('ok',true,'accepted',p_accept);
end $$;

-- private -> public: accept pending (Instagram behaviour)
create or replace function public.privacy_accept_pending() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if old.is_private and not new.is_private then
    insert into public.follows(follower_id,following_id)
      select requester_id, target_id from public.follow_requests where target_id=new.id
      on conflict do nothing;
    delete from public.follow_requests where target_id=new.id;
  end if;
  return new;
end $$;
drop trigger if exists privacy_accept_pending_trg on public.profiles;
create trigger privacy_accept_pending_trg after update of is_private on public.profiles
  for each row execute function public.privacy_accept_pending();

-- gate lists
create or replace function public.get_followers(p_user uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid(); out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.can_view_account(me,p_user) then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('user_id',pr.id,
    'shown_name', case when pr.identity_mode='public' and pr.share_info and pr.display_name is not null then pr.display_name else pr.anonymous_alias end,
    'username', case when pr.identity_mode='public' then pr.username else null end,
    'avatar_url', case when pr.share_photo then pr.avatar_url else null end,
    'public_code', pr.public_code) order by f.created_at desc),'[]'::jsonb)
  into out from public.follows f join public.profiles pr on pr.id=f.follower_id
  where f.following_id=p_user and not public.is_blocked_pair(me,f.follower_id);
  return out;
end $$;

create or replace function public.get_following(p_user uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid(); out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.can_view_account(me,p_user) then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object('user_id',pr.id,
    'shown_name', case when pr.identity_mode='public' and pr.share_info and pr.display_name is not null then pr.display_name else pr.anonymous_alias end,
    'username', case when pr.identity_mode='public' then pr.username else null end,
    'avatar_url', case when pr.share_photo then pr.avatar_url else null end,
    'public_code', pr.public_code) order by f.created_at desc),'[]'::jsonb)
  into out from public.follows f join public.profiles pr on pr.id=f.following_id
  where f.follower_id=p_user and not public.is_blocked_pair(me,f.following_id);
  return out;
end $$;

-- public profile with privacy fields + presence; code/username search respects discoverability=none
create or replace function public.get_public_profile(target uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare p public.profiles%rowtype; me uuid := auth.uid(); pres jsonb;
begin
  select * into p from public.profiles where id=target;
  if not found then return null; end if;
  if me is not null and public.is_blocked_pair(me,target) then return null; end if;
  pres := public.presence_for(me,target);
  return jsonb_build_object(
    'id',p.id,'is_shadow',false,
    'shown_name', case when p.identity_mode='public' and p.share_info then coalesce(p.display_name,p.anonymous_alias) else p.anonymous_alias end,
    'display_name', case when p.identity_mode='public' and p.share_info then p.display_name else null end,
    'anonymous_alias',p.anonymous_alias,
    'username', case when p.identity_mode='public' and p.share_info then p.username else null end,
    'avatar_url', case when p.identity_mode='public' and p.share_photo then p.avatar_url else null end,
    'bio', case when p.identity_mode='public' and p.share_info then p.bio else null end,
    'identity_mode',p.identity_mode,
    'interests', case when p.identity_mode='public' and p.share_info then p.interests else '{}'::text[] end,
    'last_seen_at', pres->'last_seen_at',
    'last_seen_label', pres->>'last_seen_label',
    'online', coalesce((pres->>'online')::boolean,false),
    'public_id',p.public_id,'public_code',p.public_code,'created_at',p.created_at,
    'is_private',p.is_private,
    'can_view', public.can_view_account(me,target),
    'follow_requested', exists(select 1 from public.follow_requests where requester_id=me and target_id=target),
    'read_receipts', p.read_receipts,
    'followers_count',(select count(*) from public.follows where following_id=target),
    'following_count',(select count(*) from public.follows where follower_id=target),
    'follows_me', exists(select 1 from public.follows where follower_id=target and following_id=me),
    'i_follow', exists(select 1 from public.follows where follower_id=me and following_id=target),
    'is_team',(p.email like '%+team%'));
end $$;

create or replace function public.get_public_profile_by_code(p_code text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare target uuid; disc text;
begin
  select id, discoverability into target, disc from public.profiles where public_code=upper(btrim(p_code));
  if not found then return null; end if;
  if disc='none' and target is distinct from auth.uid() then return null; end if;
  return public.get_public_profile(target);
end $$;

-- find_by_username respects none
do $$
declare d text;
begin
  select pg_get_functiondef(oid) into d from pg_proc
   where pronamespace='public'::regnamespace and proname='find_by_username';
  d := replace(d, 'and not public.is_blocked_pair(me, p.id)',
                  'and not public.is_blocked_pair(me, p.id) and (p.discoverability <> ''none'' or p.id = me)');
  execute d;
end $$;

-- timeline/post/search/trending: private-account gate + repost original gate
do $$
declare r record; d text;
begin
  for r in select oid from pg_proc where pronamespace='public'::regnamespace
             and proname in ('get_timeline','get_post','search_posts_media','get_trending')
  loop
    d := pg_get_functiondef(r.oid);
    if position('can_view_account' in d) = 0 then
      d := replace(d, 'not public.is_blocked_pair(me, public.owner_of(p.author_id))',
        'not public.is_blocked_pair(me, public.owner_of(p.author_id)) and public.can_view_account(me, public.owner_of(p.author_id))');
      d := replace(d, 'op.body as repost_body',
        'case when op.author_id is null or public.can_view_account(me, public.owner_of(op.author_id)) then op.body end as repost_body');
      d := replace(d, 'op.media_path as repost_media_path',
        'case when op.author_id is null or public.can_view_account(me, public.owner_of(op.author_id)) then op.media_path end as repost_media_path');
      d := replace(d, 'op.media_type as repost_media_type',
        'case when op.author_id is null or public.can_view_account(me, public.owner_of(op.author_id)) then op.media_type end as repost_media_type');
      execute d;
    end if;
  end loop;
end $$;

-- direct-read policies gate
drop policy if exists posts_read on public.posts;
create policy posts_read on public.posts for select
  using (not is_hidden and public.can_view_account(auth.uid(), public.owner_of(author_id)));
drop policy if exists post_likes_read on public.post_likes;
create policy post_likes_read on public.post_likes for select
  using (exists (select 1 from public.posts p where p.id=post_likes.post_id and not p.is_hidden
                 and public.can_view_account(auth.uid(), public.owner_of(p.author_id))));
drop policy if exists follows_read on public.follows;
create policy follows_read on public.follows for select
  using (auth.uid() in (follower_id, following_id)
         or public.can_view_account(auth.uid(), following_id));
drop policy if exists follows_write_own on public.follows;
create policy follows_write_own on public.follows for insert
  with check (auth.uid()=follower_id
    and not coalesce((select is_private from public.profiles where id=following_id),false));

-- discover view: discoverability=all only, presence gated, is_private exposed
create or replace view public.discover_profiles as
 select p.id,
   case when p.identity_mode='public' and p.share_info then coalesce(p.display_name,p.anonymous_alias) else p.anonymous_alias end as shown_name,
   case when p.identity_mode='public' and p.share_info then p.username else null end as username,
   case when p.share_photo then p.avatar_url else null end as avatar_url,
   case when p.share_info then p.bio else null end as bio,
   p.identity_mode,
   case when p.share_info then p.interests else '{}'::text[] end as interests,
   (public.presence_for(auth.uid(), p.id)->>'last_seen_at')::timestamptz as last_seen_at,
   p.created_at, p.public_code,
   (select count(*) from public.follows f where f.following_id=p.id) as followers_count,
   (select count(*) from public.profiles u
     where public.is_friend(auth.uid(),u.id) and public.is_friend(p.id,u.id)) as mutual_friends_count,
   (select coalesce(array_agg(u.avatar_url),'{}'::text[]) from (
      select u.avatar_url from public.profiles u
       where u.avatar_url is not null and u.share_photo
         and public.is_friend(auth.uid(),u.id) and public.is_friend(p.id,u.id)
       order by u.created_at limit 5) u) as mutual_friend_avatars,
   p.is_private,
   coalesce((public.presence_for(auth.uid(), p.id)->>'online')::boolean,false) as online,
   public.presence_for(auth.uid(), p.id)->>'last_seen_label' as last_seen_label
 from public.profiles p
 where p.discoverability='all' and p.identity_mode='public' and p.id <> auth.uid()
   and not public.is_blocked_pair(auth.uid(), p.id);

-- 5 close friends story audience (per-story) on top of existing profile audience
alter table public.stories add column if not exists audience text not null default 'all'
  check (audience in ('all','close_friends'));
drop policy if exists stories_read on public.stories;
create policy stories_read on public.stories for select
  using (auth.uid() is not null and expires_at > now()
    and public.can_view_account(auth.uid(), user_id)
    and public.can_view_story(auth.uid(), user_id)
    and (audience='all' or user_id=auth.uid()
         or auth.uid() = any(coalesce((select close_friends from public.profiles where id=user_id),'{}'::uuid[]))));

create or replace function public.set_close_friends(p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  update public.profiles set close_friends = coalesce(p_ids,'{}') where id=me;
  return jsonb_build_object('ok',true,'count',coalesce(array_length(p_ids,1),0));
end $$;

-- 5 message requests + media download block
alter table public.conversations
  add column if not exists request_state text not null default 'accepted'
    check (request_state in ('accepted','pending','declined')),
  add column if not exists requested_by uuid,
  add column if not exists media_download_blocked boolean not null default false,
  add column if not exists read_a_at timestamptz,
  add column if not exists read_b_at timestamptz;

create or replace function public.get_or_create_conversation(other uuid, p_scope text default 'public') returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid(); a uuid; b uuid; cid uuid; st text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if other = me then raise exception 'cannot chat with yourself'; end if;
  if public.is_blocked_pair(me,other) then raise exception 'blocked'; end if;
  a := least(me,other); b := greatest(me,other);
  select id, request_state into cid, st from public.conversations where user_a=a and user_b=b;
  if cid is null then
    insert into public.conversations(user_a,user_b,request_state,requested_by)
    values(a,b, case when public.is_friend(me,other) then 'accepted' else 'pending' end,
           case when public.is_friend(me,other) then null else me end)
    returning id into cid;
  elsif st='declined' and public.is_friend(me,other) then
    update public.conversations set request_state='accepted', requested_by=null where id=cid;
  end if;
  return cid;
end $$;

create or replace function public.decide_message_request(p_conversation uuid, p_accept boolean) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid(); c public.conversations%rowtype;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into c from public.conversations where id=p_conversation;
  if not found or me not in (c.user_a,c.user_b) then raise exception 'not_participant'; end if;
  if c.request_state <> 'pending' or c.requested_by = me then raise exception 'not_request'; end if;
  update public.conversations
     set request_state = case when p_accept then 'accepted' else 'declined' end
   where id=p_conversation;
  return jsonb_build_object('ok',true,'accepted',p_accept);
end $$;

create or replace function public.set_media_download_block(p_conversation uuid, p_blocked boolean) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  update public.conversations set media_download_blocked=p_blocked
   where id=p_conversation and me in (user_a,user_b);
  if not found then raise exception 'not_participant'; end if;
  return jsonb_build_object('ok',true,'blocked',p_blocked);
end $$;

-- pending: requester text-only, max 3, recipient cannot reply; declined: nobody sends
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert with check (
  public.owns_identity(sender_id)
  and exists (select 1 from public.conversations c
    where c.id=messages.conversation_id
      and (public.owns_identity(c.user_a) or public.owns_identity(c.user_b))
      and not public.is_blocked_pair(c.user_a,c.user_b)
      and (c.request_state='accepted'
           or (c.request_state='pending' and c.requested_by=auth.uid()
               and messages.type='text'
               and (select count(*) from public.messages m2
                     where m2.conversation_id=c.id and m2.sender_id=auth.uid()) < 3)))
);

-- read receipts: no receipt recorded while pending or either side opted out
create or replace function public.mark_conversation_read(p_conversation uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid(); c public.conversations%rowtype; peer uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into c from public.conversations where id=p_conversation;
  if not found or me not in (c.user_a,c.user_b) then raise exception 'not_participant'; end if;
  peer := case when c.user_a=me then c.user_b else c.user_a end;
  -- own unread marker always moves (badge), receipt below is the gated part
  update public.conversations
     set read_a_at = case when user_a=me then now() else read_a_at end,
         read_b_at = case when user_b=me then now() else read_b_at end
   where id=p_conversation;
  if c.request_state <> 'accepted' then return; end if;
  if not coalesce((select read_receipts from public.profiles where id=me),true)
     or not coalesce((select read_receipts from public.profiles where id=peer),true) then
    return;
  end if;
  update public.messages set read_at=now()
   where conversation_id=p_conversation and sender_id<>me and read_at is null;
end $$;

-- 6 visitors: both must opt in; delete pre-consent history
delete from public.profile_visits;
create or replace function public.record_profile_visit(p_profile uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare me uuid := auth.uid();
begin
  if p_profile is null or p_profile=me then return; end if;
  if public.is_blocked_pair(me,p_profile) then return; end if;
  if not coalesce((select show_visitors from public.profiles where id=me),false) then return; end if;
  if not coalesce((select show_visitors from public.profiles where id=p_profile),false) then return; end if;
  insert into public.profile_visits(visitor_id,profile_id,visited_at)
  values(me,p_profile,now())
  on conflict (visitor_id,profile_id) do update set visited_at=excluded.visited_at;
end $$;

commit;
