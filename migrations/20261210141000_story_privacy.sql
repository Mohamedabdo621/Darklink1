-- DARKLINK — item 8 (batch 2026-12-09): story privacy (audience)
-- 2026-12-10 — profiles.story_audience + except/only lists + can_view_story()
-- enforced in the stories_read RLS policy. Default 'all' = today's behavior.
-- 'friends' = mutual follows (both follow each other), labeled «أصدقائي» in UI.
-- No «جهات اتصال» wording anywhere: the graph is follows only.
alter table public.profiles
  add column if not exists story_audience text not null default 'all',
  add column if not exists story_audience_except uuid[] not null default '{}',
  add column if not exists story_audience_only uuid[] not null default '{}';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_story_audience_check'
  ) then
    alter table public.profiles
      add constraint profiles_story_audience_check
      check (story_audience in ('all', 'friends', 'except', 'only'));
  end if;
end $$;

-- Can this viewer see this author's stories? Author always sees own.
-- 'all' -> anyone; 'friends' -> mutual follows only;
-- 'except' -> mutual friends minus story_audience_except;
-- 'only' -> only users listed in story_audience_only.
create or replace function public.can_view_story(p_viewer uuid, p_author uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p_viewer is null then false
    when p_viewer = p_author then true
    else case (select story_audience from public.profiles where id = p_author)
      when 'all' then true
      when 'friends' then
        exists (select 1 from public.follows
                 where follower_id = p_viewer and following_id = p_author)
        and exists (select 1 from public.follows
                 where follower_id = p_author and following_id = p_viewer)
      when 'except' then
        exists (select 1 from public.follows
                 where follower_id = p_viewer and following_id = p_author)
        and exists (select 1 from public.follows
                 where follower_id = p_author and following_id = p_viewer)
        and not exists (select 1 from public.profiles
                         where id = p_author
                           and p_viewer = any (story_audience_except))
      when 'only' then
        exists (select 1 from public.profiles
                 where id = p_author
                   and p_viewer = any (story_audience_only))
      else true
    end
  end
$$;

grant execute on function public.can_view_story(uuid, uuid) to authenticated;

-- stories_read: keep expiry + blocked-pair checks, add the audience check.
drop policy if exists stories_read on public.stories;
create policy stories_read on public.stories
  for select using (
    auth.uid() is not null
    and expires_at > now()
    and not public.is_blocked_pair(auth.uid(), user_id)
    and public.can_view_story(auth.uid(), user_id)
  );
