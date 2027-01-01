-- خصوصية الستوري: صاحبها فقط يرى من أعجب/علّق والأعداد والقوائم.
-- غير المالك يقدر يعمل لايك/تعليق ويعرف حالة قلبه هو فقط،
-- من غير عدد إجمالي ولا هويات الآخرين — مفروض خادميًا مش واجهة بس.

-- قراءة صفوف اللايك: المالك، أو صفّي أنا فقط (لا تعداد للآخرين).
alter policy story_likes_read on public.story_likes
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.stories s
      where s.id = story_likes.story_id
        and s.user_id = auth.uid()
    )
  );

-- تعليقات الستوري للمالك فقط (تأكيد صريح لنفس القاعدة).
alter policy story_comments_read on public.story_comments
  using (
    exists (
      select 1 from public.stories s
      where s.id = story_comments.story_id
        and s.user_id = auth.uid()
    )
  );

create or replace function public.get_story_like_state(p_story uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); actor uuid; author uuid; liked boolean; cnt int;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select user_id into author from public.stories
     where id = p_story and expires_at > now();
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
    if not public.can_view_story(me, author) then raise exception 'not_found'; end if;
    liked := exists (select 1 from public.story_likes
                      where story_id = p_story and user_id = actor);
    -- العدد للمالك فقط؛ غيره ياخد null.
    if author = me then
      select count(*) into cnt from public.story_likes where story_id = p_story;
    else
      cnt := null;
    end if;
    return jsonb_build_object('ok', true, 'liked', liked, 'likes', cnt);
end $$;

create or replace function public.toggle_story_like(p_story uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    actor uuid;
    author uuid;
    liked boolean;
    cnt int;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select user_id into author from public.stories
     where id = p_story and expires_at > now();
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
    if not public.can_view_story(me, author) then raise exception 'not_found'; end if;
    if exists (select 1 from public.story_likes
                where story_id = p_story and user_id = actor) then
        delete from public.story_likes where story_id = p_story and user_id = actor;
        liked := false;
    else
        insert into public.story_likes (story_id, user_id) values (p_story, actor);
        liked := true;
        if author <> me then
            insert into public.notifications (user_id, type, payload)
            values (author, 'account',
                    jsonb_build_object('kind', 'story_like',
                                       'story_id', p_story, 'liker_id', me,
                                       'author_id', author));
        end if;
    end if;
    if author = me then
      select count(*) into cnt from public.story_likes where story_id = p_story;
    else
      cnt := null;
    end if;
    return jsonb_build_object('ok', true, 'liked', liked, 'likes', cnt);
end $$;

-- قائمة المعجبين للمالك فقط.
create or replace function public.get_story_likers(p_story uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); author uuid; out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select user_id into author from public.stories
   where id = p_story and expires_at > now();
  if author is null then raise exception 'not_found'; end if;
  if author <> me then raise exception 'not_owner'; end if;
  select coalesce(jsonb_agg(user_id order by created_at desc), '[]'::jsonb)
    into out
    from (select user_id, created_at from public.story_likes
           where story_id = p_story
           order by created_at desc limit 200) r;
  return out;
end $$;

revoke execute on function public.get_story_likers(uuid) from public, anon;
grant execute on function public.get_story_likers(uuid) to authenticated;
revoke execute on function public.get_story_like_state(uuid) from public, anon;
grant execute on function public.get_story_like_state(uuid) to authenticated;
revoke execute on function public.toggle_story_like(uuid) from public, anon;
grant execute on function public.toggle_story_like(uuid) to authenticated;
