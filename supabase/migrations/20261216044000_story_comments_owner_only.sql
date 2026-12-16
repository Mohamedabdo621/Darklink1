-- قفل تعليقات الستوري خادمياً: صاحب الستوري بس اللي يشوف التعليقات.
-- الواجهة أصلاً ما بتطلبش التعليقات لغير الصاحب؛ الهجرة دي بتطابق
-- الخادم مع الوعد ده (نفس نمط get_story_stats).
-- الإدخال عبر add_story_comment / سياسة insert ما يتلمسش، فالتعليق
-- نفسه يفضل شغال للكل.

create or replace function public.get_story_comments(p_story uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare me uuid := auth.uid(); author uuid; out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select user_id into author from public.stories
   where id = p_story and expires_at > now();
  if author is null then raise exception 'not_found'; end if;
  if author <> me then raise exception 'not_owner'; end if;
  select coalesce(jsonb_agg(row_to_json(r) order by r.created_at), '[]'::jsonb)
    into out
    from (
      select
          c.id, c.story_id,
          c.user_id,
          'public'::text as identity_scope,
          c.body, c.created_at,
          (c.user_id = me) as is_mine,
          case when pr.identity_mode = 'public' and pr.share_info and pr.display_name is not null then pr.display_name else pr.anonymous_alias end as shown_name,
          case when pr.share_photo then pr.avatar_url else null end as avatar_url
        from public.story_comments c
        join public.profiles pr on pr.id = c.user_id
       where c.story_id = p_story
    ) r;
  return out;
end
$function$;

alter policy story_comments_read on public.story_comments
  using (
    exists (
      select 1 from public.stories s
      where s.id = story_comments.story_id
        and s.user_id = auth.uid()
    )
  );
