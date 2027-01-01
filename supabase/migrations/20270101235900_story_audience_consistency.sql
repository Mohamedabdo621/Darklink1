-- اتساق خصوصية الستوري مع stories_read: جمهور القصة نفسها
-- (close_friends) والحساب الخاص (can_view_account) كانا مفروضين
-- في قراءة القصة بس، بينما RPCs التفاعل وسياسات الإدخال المباشر
-- اكتفت بـ can_view_story + الحظر + الانتهاء — فمن يعرف معرّف قصة
-- مقصورة على الأصدقاء المقربين (أو حساب خاص لا يتابعه) كان يقدر
-- يعمل لايك/تعليق/تسجيل مشاهدة ويعرف حالة قلبه. الهجرة دي بتطابق
-- كل مسارات التفاعل مع قاعدة القراءة، وبتعيد كتابة add_story_comment
-- وrecord_story_view وسياسات الإدخال بصيغتها الحية الكاملة
-- (فحص can_view_story كان حيًا بلا ملف هجرة) عشان الملفات تطابق live.
-- الأعداد والقوائم تفضل للمالك فقط كما في 20270101224700.

-- ---------- RPCs التفاعل: نفس بوابة stories_read ----------
create or replace function public.toggle_story_like(p_story uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    actor uuid;
    author uuid;
    aud text;
    liked boolean;
    cnt int;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select user_id, audience into author, aud from public.stories
     where id = p_story and expires_at > now();
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
    if not public.can_view_story(me, author)
       or not public.can_view_account(me, author)
       or not (aud = 'all' or author = me or me = any(coalesce(
             (select close_friends from public.profiles where id = author),
             '{}'::uuid[])))
    then raise exception 'not_found'; end if;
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
    -- العدد للمالك فقط؛ غيره ياخد null.
    if author = me then
      select count(*) into cnt from public.story_likes where story_id = p_story;
    else
      cnt := null;
    end if;
    return jsonb_build_object('ok', true, 'liked', liked, 'likes', cnt);
end $$;

create or replace function public.get_story_like_state(p_story uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); actor uuid; author uuid; aud text; liked boolean; cnt int;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select user_id, audience into author, aud from public.stories
     where id = p_story and expires_at > now();
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
    if not public.can_view_story(me, author)
       or not public.can_view_account(me, author)
       or not (aud = 'all' or author = me or me = any(coalesce(
             (select close_friends from public.profiles where id = author),
             '{}'::uuid[])))
    then raise exception 'not_found'; end if;
    liked := exists (select 1 from public.story_likes
                      where story_id = p_story and user_id = actor);
    if author = me then
      select count(*) into cnt from public.story_likes where story_id = p_story;
    else
      cnt := null;
    end if;
    return jsonb_build_object('ok', true, 'liked', liked, 'likes', cnt);
end $$;

create or replace function public.add_story_comment(p_story uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  author uuid; aud text; cid uuid;
  me_row public.profiles%rowtype;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if p_body is null or char_length(trim(p_body)) < 1
     or char_length(p_body) > 500 then raise exception 'bad_body'; end if;
  select user_id, audience into author, aud from public.stories
   where id = p_story and expires_at > now();
  if author is null then raise exception 'not_found'; end if;
  if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
  if not public.can_view_story(me, author)
     or not public.can_view_account(me, author)
     or not (aud = 'all' or author = me or me = any(coalesce(
           (select close_friends from public.profiles where id = author),
           '{}'::uuid[])))
  then raise exception 'not_found'; end if;
  select * into me_row from public.profiles where id = me;
  insert into public.story_comments (story_id, user_id, body, shown_name, author_avatar_url)
  values (p_story, me, trim(p_body),
          case when me_row.identity_mode = 'public' and me_row.share_info
               then coalesce(me_row.display_name, me_row.anonymous_alias)
               else me_row.anonymous_alias end,
          case when me_row.share_photo then me_row.avatar_url else null end)
  returning id into cid;
  if author <> me then
    insert into public.notifications (user_id, type, payload)
    values (author, 'account',
            jsonb_build_object('kind', 'story_comment',
                               'story_id', p_story, 'commenter_id', me,
                               'author_id', author));
  end if;
  return jsonb_build_object('ok', true, 'id', cid);
end $$;

create or replace function public.record_story_view(p_story uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); actor uuid; author uuid; aud text;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select user_id, audience into author, aud from public.stories
     where id = p_story and expires_at > now();
    if author is null then raise exception 'not_found'; end if;
    if author = me then return jsonb_build_object('ok', true, 'own', true); end if;
    if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
    if not public.can_view_story(me, author)
       or not public.can_view_account(me, author)
       or not (aud = 'all' or me = any(coalesce(
             (select close_friends from public.profiles where id = author),
             '{}'::uuid[])))
    then raise exception 'not_found'; end if;
    insert into public.story_views (story_id, viewer_id)
    values (p_story, actor)
    on conflict (story_id, viewer_id) do nothing;
    return jsonb_build_object('ok', true);
end $$;

-- إحصائيات المالك: قائمة المشاهدين بسقف ٢٠٠ زي قائمة المعجبين
-- (الأعداد نفسها كاملة) — من غيره قائمة بلا حد في رد واحد.
create or replace function public.get_story_stats(p_story uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  author uuid;
  v_cnt int; l_cnt int; c_cnt int;
  viewers jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select user_id into author from public.stories
   where id = p_story and expires_at > now();
  if author is null then raise exception 'not_found'; end if;
  if author <> me then raise exception 'not_owner'; end if;
  select count(*) into v_cnt from public.story_views where story_id = p_story;
  select count(*) into l_cnt from public.story_likes where story_id = p_story;
  select count(*) into c_cnt from public.story_comments where story_id = p_story;
  select coalesce(jsonb_agg(row_to_json(r) order by r.viewed_at desc), '[]'::jsonb)
    into viewers
    from (
      select
          v.viewer_id as user_id, v.viewed_at,
          coalesce(
            case when pr.identity_mode = 'public' and pr.share_info
                      and pr.display_name is not null
                 then pr.display_name else pr.anonymous_alias end) as shown_name,
          case when pr.share_photo then pr.avatar_url else null end as avatar_url
        from public.story_views v
        left join public.profiles pr on pr.id = v.viewer_id
       where v.story_id = p_story
       order by v.viewed_at desc
       limit 200
    ) r;
  return jsonb_build_object(
      'ok', true, 'views', v_cnt, 'likes', l_cnt, 'comments', c_cnt,
      'viewers', viewers);
end $$;

revoke execute on function public.toggle_story_like(uuid) from public, anon;
grant execute on function public.toggle_story_like(uuid) to authenticated;
revoke execute on function public.get_story_like_state(uuid) from public, anon;
grant execute on function public.get_story_like_state(uuid) to authenticated;
revoke execute on function public.add_story_comment(uuid, text) from public, anon;
grant execute on function public.add_story_comment(uuid, text) to authenticated;
revoke execute on function public.record_story_view(uuid) from public, anon;
grant execute on function public.record_story_view(uuid) to authenticated;
revoke execute on function public.get_story_stats(uuid) from public, anon;
grant execute on function public.get_story_stats(uuid) to authenticated;

-- ---------- سياسات الإدخال المباشر: نفس بوابة stories_read ----------
alter policy story_likes_insert on public.story_likes
  with check (
    public.owns_identity(user_id)
    and exists (
      select 1 from public.stories s
      where s.id = story_likes.story_id
        and s.expires_at > now()
        and not public.is_blocked_pair(auth.uid(), s.user_id)
        and public.can_view_story(auth.uid(), s.user_id)
        and public.can_view_account(auth.uid(), s.user_id)
        and (s.audience = 'all' or s.user_id = auth.uid()
             or auth.uid() = any(coalesce(
                  (select close_friends from public.profiles where id = s.user_id),
                  '{}'::uuid[])))
    )
  );

alter policy story_comments_insert on public.story_comments
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.stories s
      where s.id = story_comments.story_id
        and s.expires_at > now()
        and not public.is_blocked_pair(auth.uid(), s.user_id)
        and public.can_view_story(auth.uid(), s.user_id)
        and public.can_view_account(auth.uid(), s.user_id)
        and (s.audience = 'all' or s.user_id = auth.uid()
             or auth.uid() = any(coalesce(
                  (select close_friends from public.profiles where id = s.user_id),
                  '{}'::uuid[])))
    )
  );

alter policy story_views_insert on public.story_views
  with check (
    public.owns_identity(viewer_id)
    and exists (
      select 1 from public.stories s
      where s.id = story_views.story_id
        and s.expires_at > now()
        and not public.is_blocked_pair(auth.uid(), s.user_id)
        and public.can_view_story(auth.uid(), s.user_id)
        and public.can_view_account(auth.uid(), s.user_id)
        and (s.audience = 'all' or s.user_id = auth.uid()
             or auth.uid() = any(coalesce(
                  (select close_friends from public.profiles where id = s.user_id),
                  '{}'::uuid[])))
    )
  );

-- صلاحيات جداول لا يحتاجها التطبيق ولا يحكمها RLS (TRUNCATE)
-- تُسحب من authenticated على جداول الستوري؛ القراءة/الإدخال/الحذف
-- تفضل كما هي محكومة بالسياسات.
revoke truncate, references, trigger
  on public.stories, public.story_likes, public.story_comments, public.story_views
  from authenticated, anon, public;
