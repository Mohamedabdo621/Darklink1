-- طابور بلاغات كامل: أولوية، حالة، مين راجع وامتى.
-- البلاغات المفتوحة الأقدم والأعلى أولوية الأول (عدالة الطابور)،
-- وبلاغات البوستات بتتقفل بالمراجعة بدل ما تفضل ظاهرة للأبد.

alter table public.reports
  add column if not exists priority text not null default 'normal'
    check (priority in ('low', 'normal', 'high')),
  add column if not exists reviewed_by uuid references public.profiles (id) on delete set null,
  add column if not exists reviewed_at timestamptz;

-- بلاغ على رسالة أو سبب فيه تهديد/تحرش/انتحال = أولوية عالية
update public.reports
   set priority = 'high'
 where status = 'open'
   and (message_id is not null
        or reason ~* '(تهديد|تحرش|انتحال|ابتزاز|threat|harass|impersonat|blackmail)');

create index if not exists reports_queue_idx
  on public.reports (status, priority, created_at);

alter table public.post_reports
  add column if not exists reviewed_by uuid references public.profiles (id) on delete set null,
  add column if not exists reviewed_at timestamptz;

create index if not exists post_reports_queue_idx
  on public.post_reports (reviewed_at, created_at);

drop function if exists public.admin_list_reports();
create or replace function public.admin_list_reports(
  p_status text default 'open',
  p_limit int default 100)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception 'forbidden'; end if;
    if p_status is not null and p_status not in ('open', 'reviewed', 'actioned') then
        raise exception 'bad_status';
    end if;
    return coalesce((
        select jsonb_agg(x) from (
            select r.id, r.reporter_id, r.reported_user_id, r.message_id,
                   r.reason, r.status, r.priority, r.created_at,
                   r.reviewed_by, r.reviewed_at,
                   (select count(*) from public.reports r2
                     where r2.reported_user_id = r.reported_user_id
                       and r2.status = 'open') as open_against_user
              from public.reports r
             where (p_status is null or r.status = p_status)
             order by case r.priority when 'high' then 0 when 'normal' then 1 else 2 end,
                      r.created_at asc
             limit greatest(1, least(coalesce(p_limit, 100), 200))) x), '[]'::jsonb);
end $$;

create or replace function public.admin_set_report_status(
    p_report uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception 'forbidden'; end if;
    if p_status not in ('open', 'reviewed', 'actioned') then
        raise exception 'bad_status';
    end if;
    update public.reports
       set status = p_status,
           reviewed_by = case when p_status = 'open' then null else auth.uid() end,
           reviewed_at = case when p_status = 'open' then null else now() end
     where id = p_report;
    if not found then raise exception 'report_not_found'; end if;
end $$;

-- بلاغات البوستات: غير المراجعة بس، الأكتر بلاغات والأقدم الأول
create or replace function public.admin_list_post_reports(p_limit int default 50)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception 'forbidden'; end if;
    return coalesce((
        select jsonb_agg(x) from (
            select pr.post_id, pr.reporter_id, pr.reason, pr.created_at,
                   (select count(*) from public.post_reports x
                     where x.post_id = pr.post_id and x.reviewed_at is null) as reports_count,
                   (select p.body from public.posts p where p.id = pr.post_id) as post_body,
                   (select p.is_hidden from public.posts p where p.id = pr.post_id) as post_hidden,
                   coalesce((select case when prf.identity_mode = 'public'
                                          and prf.display_name is not null
                                         then prf.display_name
                                         else prf.anonymous_alias end
                               from public.profiles prf
                              where prf.id = pr.reporter_id), '') as reporter_name
              from public.post_reports pr
             where pr.reviewed_at is null
             order by reports_count desc, pr.created_at asc
             limit greatest(1, least(coalesce(p_limit, 50), 200))) x), '[]'::jsonb);
end $$;

create or replace function public.admin_review_post_reports(p_post uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
    if not public.is_admin() then raise exception 'forbidden'; end if;
    update public.post_reports
       set reviewed_by = auth.uid(), reviewed_at = now()
     where post_id = p_post and reviewed_at is null;
end $$;

revoke all on function public.admin_list_reports(text, int) from public, anon;
revoke all on function public.admin_set_report_status(uuid, text) from public, anon;
revoke all on function public.admin_list_post_reports(int) from public, anon;
revoke all on function public.admin_review_post_reports(uuid) from public, anon;
grant execute on function public.admin_list_reports(text, int) to authenticated;
grant execute on function public.admin_set_report_status(uuid, text) to authenticated;
grant execute on function public.admin_list_post_reports(int) to authenticated;
grant execute on function public.admin_review_post_reports(uuid) to authenticated;
