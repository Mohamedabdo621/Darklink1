-- إعادة النشر من زر السهمين:
-- 1) toggle_repost على منشور إعادة نشر/اقتباس بيحلّ للأصلي
--    (وبيتتبع السلسلة لو فيه إعادة نشر لإعادة نشر قديمة)،
--    فمفيش عدّادات منفصلة للغلاف والأصلي.
-- 2) get_timeline/get_post: reposts_count وreposted_by_me
--    بيتحسبوا على الأصلي coalesce(repost_of, id)، فبطاقة
--    إعادة النشر بتعرض حالة وعدّاد الأصلي نفسه.
-- المفتاح الأساسي (post_id, user_id) في post_reposts بيمنع
-- أي تكرار على مستوى قاعدة البيانات.

create or replace function public.toggle_repost(p_post uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    target uuid := p_post;
    wrapper_author uuid;
    author uuid;
    next_target uuid;
    reposted boolean;
    cnt int;
    hops int := 0;
begin
    if me is null then raise exception 'not_authenticated'; end if;

    select author_id into wrapper_author
      from public.posts
     where id = p_post and not is_hidden;
    if wrapper_author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, wrapper_author) then
        raise exception 'blocked';
    end if;

    -- حلّ سلسلة إعادة النشر لحد المنشور الأصلي (سقف أمان ضد دورة)
    loop
        select repost_of into next_target
          from public.posts
         where id = target and not is_hidden;
        exit when next_target is null or hops >= 10;
        target := next_target;
        hops := hops + 1;
    end loop;

    select author_id into author
      from public.posts
     where id = target and not is_hidden;
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;

    if exists (select 1 from public.post_reposts
                where post_id = target and user_id = me) then
        delete from public.post_reposts
         where post_id = target and user_id = me;
        reposted := false;
    else
        insert into public.post_reposts (post_id, user_id)
        values (target, me)
        on conflict do nothing;
        reposted := true;
    end if;

    select count(*) into cnt
      from public.post_reposts
     where post_id = target;

    return jsonb_build_object(
        'ok', true,
        'reposted', reposted,
        'reposts_count', cnt,
        'target_id', target
    );
end $$;

revoke execute on function public.toggle_repost(uuid) from public, anon;
grant execute on function public.toggle_repost(uuid) to authenticated;

-- عدّاد وحالة إعادة النشر على الأصلي في الفييد والتفاصيل.
-- بنعدّل تعريف الدالتين الحاليين في مكانهما باستبدال دقيق،
-- من غير نسخ جسميهما الكبيرين هنا (مصدر انحراف).
do $$
declare
    fn regprocedure;
    def text;
    patched text;
begin
    foreach fn in array array[
        'public.get_timeline(timestamp with time zone, integer, text, text)'::regprocedure,
        'public.get_post(uuid)'::regprocedure
    ]
    loop
        def := pg_get_functiondef(fn);
        patched := replace(
            def,
            'rp.post_id = p.id',
            'rp.post_id = coalesce(p.repost_of, p.id)'
        );
        if patched = def then
            raise exception 'repost count patch did not match %', fn;
        end if;
        execute patched;
    end loop;
end $$;
