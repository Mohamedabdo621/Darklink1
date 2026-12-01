-- DARKLINK — حزمة الخصوصية (تقني): سبب/مدة الحظر + سجل إجراءات الإدارة
-- + تذاكر الدعم + إخفاء منشورات المحظورين من التايملاين
-- (النصوص نفسها مسودات للعرض على أليكس — لا تُربط في legal.tsx هنا)

-- == 1) سبب الحظر ومدته على profiles ==
alter table public.profiles
  add column if not exists suspension_reason text,
  add column if not exists suspension_expires_at timestamptz;

-- == 2) هل الحساب موقوف فعليًا الآن؟ (مع احتساب انتهاء الإيقاف المؤقت) ==
create or replace function public.is_suspended_now(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when p_user is null then false
    else coalesce(
      (select pr.is_suspended
         and (pr.suspension_expires_at is null
              or pr.suspension_expires_at > now())
       from public.profiles pr where pr.id = p_user), false)
  end;
$$;

-- == 3) سجل إجراءات الإدارة (قراءة عبر RPC فقط — بلا سياسات مباشرة) ==
create table if not exists public.admin_actions (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles(id) on delete cascade,
  target_user_id uuid references public.profiles(id) on delete set null,
  action text not null,
  reason text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.admin_actions enable row level security;

create or replace function public.admin_list_actions(p_limit int default 50)
returns setof public.admin_actions
language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception 'forbidden'; end if;
    return query select * from public.admin_actions
      order by created_at desc
      limit greatest(1, least(200, coalesce(p_limit, 50)));
end $$;

-- == 4) إيقاف/فك إيقاف مع السبب والمدة + تسجيل الإجراء ==
-- (النسخة القديمة بمعاملين تُحذف أولاً لأن CREATE OR REPLACE ببصمة
-- مختلفة كان سيبقيها كنسخة ثانية يعمل بها النداء القديم دون تسجيل)
drop function if exists public.admin_set_suspended(uuid, boolean);
create or replace function public.admin_set_suspended(
    p_user uuid, p_suspended boolean,
    p_reason text default null,
    p_expires_at timestamptz default null)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception 'forbidden'; end if;
    if p_user = auth.uid() then raise exception 'cannot_suspend_self'; end if;
    if p_suspended then
        update public.profiles
           set is_suspended = true,
               suspension_reason = p_reason,
               suspension_expires_at = p_expires_at
         where id = p_user;
        insert into public.admin_actions
          (admin_id, target_user_id, action, reason,
           details)
        values
          (auth.uid(), p_user, 'suspend', p_reason,
           jsonb_build_object('expires_at', p_expires_at));
    else
        update public.profiles
           set is_suspended = false,
               suspension_reason = null,
               suspension_expires_at = null
         where id = p_user;
        insert into public.admin_actions
          (admin_id, target_user_id, action, reason, details)
        values
          (auth.uid(), p_user, 'unsuspend', p_reason, '{}'::jsonb);
    end if;
end $$;

-- == 5) تذاكر الدعم ==
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  category text not null check (category in
    ('technical', 'report', 'ban_appeal', 'suggestion', 'other')),
  body text not null check (char_length(body) between 1 and 2000),
  status text not null default 'open'
    check (status in ('open', 'answered', 'closed')),
  admin_reply text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.support_tickets enable row level security;
drop policy if exists support_tickets_insert on public.support_tickets;
create policy support_tickets_insert on public.support_tickets
  for insert with check (user_id = auth.uid());
drop policy if exists support_tickets_read on public.support_tickets;
create policy support_tickets_read on public.support_tickets
  for select using (user_id = auth.uid() or public.is_admin());
drop policy if exists support_tickets_update on public.support_tickets;
create policy support_tickets_update on public.support_tickets
  for update using (public.is_admin());

-- حد 5 تذاكر/يوم/مستخدم (دالة SECURITY DEFINER عشان RLS ميخفيش العد)
create or replace function public.check_support_ticket_rate()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  day_count int;
begin
  select count(*) into day_count from public.support_tickets
   where user_id = new.user_id
     and created_at > now() - interval '1 day';
  if day_count >= 5 then
    raise exception 'support_ticket_daily_limit: max 5 tickets per day';
  end if;
  return new;
end $$;
drop trigger if exists support_tickets_rate_cap on public.support_tickets;
create trigger support_tickets_rate_cap
  before insert on public.support_tickets
  for each row execute function public.check_support_ticket_rate();

create or replace function public.admin_list_tickets(
    p_status text default null, p_limit int default 50)
returns setof public.support_tickets
language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception 'forbidden'; end if;
    return query select * from public.support_tickets
      where (p_status is null or status = p_status)
      order by created_at desc
      limit greatest(1, least(200, coalesce(p_limit, 50)));
end $$;

create or replace function public.admin_reply_ticket(
    p_ticket uuid, p_reply text)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception 'forbidden'; end if;
    update public.support_tickets
       set status = 'answered', admin_reply = p_reply, updated_at = now()
     where id = p_ticket;
    insert into public.admin_actions
      (admin_id, target_user_id, action, reason, details)
    select auth.uid(), user_id, 'ticket_reply', null,
           jsonb_build_object('ticket_id', p_ticket)
      from public.support_tickets where id = p_ticket;
end $$;

-- == 6) إخفاء منشورات المحظورين من التايملاين ==
-- (إعادة تعريف get_timeline كاملة — آخر نسخة من 20261128160000 —
-- مع فلتر is_suspended_now على الكاتب وعلى كاتب البوست الأصلي في
-- إعادة النشر؛ باقي المنطق والأوزان والفلاتر كما هي بالظبط)
create or replace function public.get_timeline(
    p_before timestamptz default null,
    p_limit int default 20,
    p_filter text default 'all',
    p_tag text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    out jsonb;
    w_repost numeric;
    w_comment numeric;
    w_like numeric;
    w_save numeric;
    w_half_life numeric;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select coalesce((select value::numeric from public.app_config where key = 'trending_repost_weight'), 3),
           coalesce((select value::numeric from public.app_config where key = 'trending_comment_weight'), 2),
           coalesce((select value::numeric from public.app_config where key = 'trending_like_weight'), 1),
           coalesce((select value::numeric from public.app_config where key = 'trending_save_weight'), 1),
           coalesce((select value::numeric from public.app_config where key = 'trending_half_life_hours'), 12)
      into w_repost, w_comment, w_like, w_save, w_half_life;
    select coalesce(jsonb_agg(row_to_json(r)
      order by (case when p_filter = 'trending' then
                   (r.reposts_count * w_repost + r.comments_count * w_comment
                    + r.likes_count * w_like
                    + (select count(*) from public.saved_posts s where s.post_id = r.id) * w_save)
                   * power(0.5, extract(epoch from (now() - r.created_at)) / 3600 / w_half_life)
                 end) desc nulls last,
               (case when p_filter = 'mine' then r.is_pinned end) desc nulls last,
               r.created_at desc), '[]'::jsonb)
      into out
      from (
        select
            p.id, p.author_id, p.body, p.media_path, p.media_type,
            p.voice_duration, p.repost_of, p.is_pinned, p.poll,
            p.created_at,
            (p.edited_at is not null) as edited,
            case when pr.identity_mode = 'public' and pr.share_info
                      and pr.display_name is not null
                 then pr.display_name else pr.anonymous_alias end as shown_name,
            case when pr.identity_mode = 'public' then pr.username else null end as username,
            case when pr.share_photo then pr.avatar_url else null end as avatar_url,
            pr.is_vip,
            (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
            (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
            (select count(*) from public.post_reposts rp where rp.post_id = p.id) as reposts_count,
            exists (select 1 from public.post_likes l
                     where l.post_id = p.id and l.user_id = me) as liked_by_me,
            exists (select 1 from public.post_reposts rp
                     where rp.post_id = p.id and rp.user_id = me) as reposted_by_me,
            exists (select 1 from public.saved_posts s
                     where s.post_id = p.id and s.user_id = me) as saved_by_me,
            exists (select 1 from public.follows f
                     where f.follower_id = me and f.following_id = p.author_id) as following_author,
            exists (select 1 from public.follows f
                     where f.follower_id = p.author_id and f.following_id = me) as follows_me,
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
            case when opr.identity_mode = 'public' and opr.share_info
                      and opr.display_name is not null
                 then opr.display_name else opr.anonymous_alias end as repost_author_name
          from public.posts p
          join public.profiles pr on pr.id = p.author_id
          left join public.posts op on op.id = p.repost_of
          left join public.profiles opr on opr.id = op.author_id
         where not p.is_hidden
           and not public.is_blocked_pair(me, p.author_id)
           and not public.is_suspended_now(p.author_id)
           and not public.is_suspended_now(op.author_id)
           and (p_before is null or p.created_at < p_before)
           and (case
                  when p_filter = 'friends' then p.author_id in (
                    select following_id from public.follows where follower_id = me)
                  when p_filter = 'saved' then exists (
                    select 1 from public.saved_posts s
                     where s.post_id = p.id and s.user_id = me)
                  when p_filter = 'mine' then p.author_id = me
                  when p_filter = 'tag' and p_tag is not null then
                    strpos(lower(p.body), lower('#' || p_tag)) > 0
                  else true
                end)
         order by
           case when p_filter = 'trending' then
             ((select count(*) from public.post_reposts rp where rp.post_id = p.id) * w_repost
              + (select count(*) from public.post_comments c where c.post_id = p.id) * w_comment
              + (select count(*) from public.post_likes l where l.post_id = p.id) * w_like
              + (select count(*) from public.saved_posts s where s.post_id = p.id) * w_save)
             * power(0.5, extract(epoch from (now() - p.created_at)) / 3600 / w_half_life)
           else null end desc nulls last,
           case when p_filter = 'mine' then p.is_pinned end desc nulls last,
           p.created_at desc
         limit greatest(1, least(50, p_limit))
      ) r;
    return out;
end $$;
