-- تخفيف حمل السيرفر 1: إشعارات الستوري اختيارية فقط.
-- قبل كده مفيش إشعار عند نزول ستوري أصلًا؛ دلوقتي اللي يفعّل
-- التنبيه لشخص بعينه بس هو اللي يوصله، بسقف 200 ودون تكرار
-- لنفس المؤلف خلال 12 ساعة، ومع احترام الحظر وجمهور الستوري.
-- التراجع: 20270102083000_rollback.sql في مجلد النسخ الاحتياطية.

create table if not exists public.story_notify_optins (
  user_id uuid not null references public.profiles(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, author_id),
  check (user_id <> author_id)
);
create index if not exists story_notify_optins_author_idx
  on public.story_notify_optins (author_id, created_at);
alter table public.story_notify_optins enable row level security;
revoke all on public.story_notify_optins from public, anon, authenticated;

create or replace function public.set_story_notify(p_author uuid, p_on boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if p_author is null or p_author = me then raise exception 'bad_author'; end if;
  if not exists (select 1 from public.profiles where id = p_author) then
    raise exception 'not_found';
  end if;
  if p_on then
    if public.is_blocked_pair(me, p_author) then raise exception 'blocked'; end if;
    insert into public.story_notify_optins (user_id, author_id)
    values (me, p_author) on conflict do nothing;
    return true;
  end if;
  delete from public.story_notify_optins
   where user_id = me and author_id = p_author;
  return false;
end $$;

create or replace function public.get_story_notify(p_author uuid)
returns boolean language sql security definer set search_path = public as $$
  select auth.uid() is not null and exists (
    select 1 from public.story_notify_optins
     where user_id = auth.uid() and author_id = p_author);
$$;

revoke all on function public.set_story_notify(uuid, boolean) from public, anon;
revoke all on function public.get_story_notify(uuid) from public, anon;
grant execute on function public.set_story_notify(uuid, boolean) to authenticated;
grant execute on function public.get_story_notify(uuid) to authenticated;

create or replace function public.notify_story_optins()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (user_id, type, payload)
  select o.user_id, 'account',
         jsonb_build_object('kind', 'new_story', 'story_id', new.id,
                            'author_id', new.user_id,
                            'sender_id', new.user_id)
    from public.story_notify_optins o
   where o.author_id = new.user_id
     and o.user_id <> new.user_id
     and not public.is_blocked_pair(o.user_id, new.user_id)
     and public.can_view_account(o.user_id, new.user_id)
     and (coalesce(new.audience, 'all') = 'all'
          or o.user_id = any(coalesce(
               (select close_friends from public.profiles
                 where id = new.user_id), '{}'::uuid[])))
     and not exists (
       select 1 from public.notifications n
        where n.user_id = o.user_id
          and n.payload->>'kind' = 'new_story'
          and n.payload->>'author_id' = new.user_id::text
          and n.created_at > now() - interval '12 hours')
   order by o.created_at
   limit 200;
  return new;
end $$;
revoke all on function public.notify_story_optins() from public, anon, authenticated;

drop trigger if exists stories_notify_optins on public.stories;
create trigger stories_notify_optins
  after insert on public.stories
  for each row execute function public.notify_story_optins();
