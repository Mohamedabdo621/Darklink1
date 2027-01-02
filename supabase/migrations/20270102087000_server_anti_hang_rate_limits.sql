-- تخفيف حمل السيرفر 5: حدود معدل سخية ضد السبام فقط
-- (قصص 30/يوم، تعليقات 120/ساعة، متابعات 100/ساعة) —
-- المستخدم الطبيعي لا يلمسها، والحساب المسيء لا يغرق السيرفر.
-- التراجع: rollback-rate-limits.sql في مجلد النسخ الاحتياطية.

create index if not exists post_comments_user_time_idx
  on public.post_comments (user_id, created_at desc);
create index if not exists follows_follower_time_idx
  on public.follows (follower_id, created_at desc);

create or replace function public.check_story_rate()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.stories
       where user_id = new.user_id
         and created_at > now() - interval '1 day') >= 30 then
    raise exception 'rate_limited';
  end if;
  return new;
end $$;

create or replace function public.check_comment_rate()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.post_comments
       where user_id = new.user_id
         and created_at > now() - interval '1 hour') >= 120 then
    raise exception 'rate_limited';
  end if;
  return new;
end $$;

create or replace function public.check_follow_rate()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.follows
       where follower_id = new.follower_id
         and created_at > now() - interval '1 hour') >= 100 then
    raise exception 'rate_limited';
  end if;
  return new;
end $$;

revoke all on function public.check_story_rate() from public, anon, authenticated;
revoke all on function public.check_comment_rate() from public, anon, authenticated;
revoke all on function public.check_follow_rate() from public, anon, authenticated;

drop trigger if exists stories_rate_cap on public.stories;
create trigger stories_rate_cap before insert on public.stories
  for each row execute function public.check_story_rate();
drop trigger if exists post_comments_rate_cap on public.post_comments;
create trigger post_comments_rate_cap before insert on public.post_comments
  for each row execute function public.check_comment_rate();
drop trigger if exists follows_rate_cap on public.follows;
create trigger follows_rate_cap before insert on public.follows
  for each row execute function public.check_follow_rate();
