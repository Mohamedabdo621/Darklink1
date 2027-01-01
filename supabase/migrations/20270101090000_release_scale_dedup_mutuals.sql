-- نسخة النشر: منع تكرار الرسائل، بحث سريع، أصدقاء مشتركون بطلب واحد.
-- كلها إضافية وآمنة على البيانات الحالية.

-- 1) معرّف ثابت من الموبايل لكل رسالة: إعادة المحاولة بعد ضياع الرد
--    ما تعملش نسخة تانية (قيد فريد لكل مرسل).
alter table public.messages add column if not exists client_id text;
create unique index if not exists messages_sender_client_id_uidx
  on public.messages (sender_id, client_id)
  where client_id is not null;

-- 2) بحث الأشخاص بالاسم/اسم المستخدم يفضل سريع مع آلاف الحسابات.
create extension if not exists pg_trgm;
create index if not exists profiles_display_name_trgm_idx
  on public.profiles using gin (lower(display_name) gin_trgm_ops);
create index if not exists profiles_username_trgm_idx
  on public.profiles using gin (lower(username) gin_trgm_ops);

-- 3) الأصدقاء المشتركون لقائمة أشخاص في طلب واحد بدل طلب لكل شخص.
--    الحساب الخاص اللي مش بتتابعه: صفر مشتركين (نفس سلوك العميل).
create or replace function public.get_mutuals(p_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  result jsonb;
begin
  if me is null then
    return '[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(row_to_json(t)), '[]'::jsonb) into result
  from (
    select
      target.id as user_id,
      exists (
        select 1 from follows f
        where f.follower_id = me and f.following_id = target.id
      ) as i_follow,
      case
        when target.is_private and not exists (
          select 1 from follows f
          where f.follower_id = me and f.following_id = target.id
        ) then 0
        else (
          select count(*)::int
          from follows mine
          join follows theirs
            on theirs.follower_id = mine.following_id
           and theirs.following_id = target.id
          where mine.follower_id = me
            and mine.following_id <> me
            and mine.following_id <> target.id
        )
      end as total,
      case
        when target.is_private and not exists (
          select 1 from follows f
          where f.follower_id = me and f.following_id = target.id
        ) then '[]'::jsonb
        else coalesce((
          select jsonb_agg(row_to_json(m))
          from (
            select
              p.id as user_id,
              p.display_name as shown_name,
              p.username,
              p.avatar_url,
              p.public_code
            from follows mine
            join follows theirs
              on theirs.follower_id = mine.following_id
             and theirs.following_id = target.id
            join profiles p on p.id = mine.following_id
            where mine.follower_id = me
              and mine.following_id <> me
              and mine.following_id <> target.id
            order by p.display_name
            limit 3
          ) m
        ), '[]'::jsonb)
      end as mutuals
    from profiles target
    where target.id = any (p_ids[1:50])
      and target.id <> me
  ) t;
  return result;
end;
$$;

revoke all on function public.get_mutuals(uuid[]) from public, anon;
grant execute on function public.get_mutuals(uuid[]) to authenticated;

notify pgrst, 'reload schema';
