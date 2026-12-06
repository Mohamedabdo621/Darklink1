-- get_post: بوست واحد بنفس شكل صف get_timeline — لصفحة تفاصيل البوست.
-- get_timeline بترجع بس بوستات التايم لاين، فالبوست الأصلي من إعادة نشر
-- (أو أي بوست مش في التايم لاين بتاع المستخدم) مكنش بيتفتح من صفحة
-- التفاصيل. دي بتجيبه برقمه مباشرة. بترجع null لو البوست اتحذف أو
-- مخفي أو صاحبه محظور — والواجهة بتعرض حالة «البوست ده اتحذف».
create or replace function public.get_post(p_post uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); actor uuid; out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  actor := public.effective_actor();
  select row_to_json(r) into out
    from (
      select
          p.author_id,
          'public'::text as identity_scope,
          p.id, p.body, p.media_path, p.media_type,
          p.voice_duration, p.repost_of, p.is_pinned, p.poll,
          p.created_at,
          (p.edited_at is not null) as edited,
          coalesce(p.shown_name,
            case when pr.identity_mode = 'public' and pr.share_info
                      and pr.display_name is not null
                 then pr.display_name else pr.anonymous_alias end) as shown_name,
          case when pr.identity_mode = 'public' then pr.username else null end as username,
          coalesce(p.author_avatar_url,
            case when pr.share_photo then pr.avatar_url else null end) as avatar_url,
          p.author_avatar_url,
          (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
          (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
          exists (select 1 from public.post_likes l
                   where l.post_id = p.id and l.user_id = actor) as liked_by_me,
          exists (select 1 from public.saved_posts s
                   where s.post_id = p.id and s.user_id = me) as saved_by_me,
          exists (select 1 from public.follows f
                   where f.follower_id = me
                     and f.following_id = public.owner_of(p.author_id)) as following_author,
          (p.author_id = me) as is_mine,
          (select coalesce(jsonb_agg(v.cnt order by v.idx), '[]'::jsonb)
             from (select o.idx, count(pv.user_id) as cnt
                     from generate_series(0, jsonb_array_length(p.poll -> 'options') - 1) o(idx)
                     left join public.poll_votes pv
                       on pv.post_id = p.id and pv.option_index = o.idx
                    group by o.idx) v) as poll_votes,
          (select option_index from public.poll_votes
            where post_id = p.id and user_id = actor) as my_vote,
          op.body as repost_body,
          op.media_path as repost_media_path,
          op.media_type as repost_media_type,
          op.created_at as repost_created_at,
          coalesce(op.shown_name,
            case when opr.identity_mode = 'public' and opr.share_info
                      and opr.display_name is not null
                 then opr.display_name else opr.anonymous_alias end) as repost_author_name
        from public.posts p
        join public.profiles pr on pr.id = p.author_id
        left join public.posts op on op.id = p.repost_of
        left join public.profiles opr on opr.id = op.author_id
       where p.id = p_post
         and not p.is_hidden
         and not public.is_blocked_pair(me, public.owner_of(p.author_id))
    ) r;
  return out;
end $$;
