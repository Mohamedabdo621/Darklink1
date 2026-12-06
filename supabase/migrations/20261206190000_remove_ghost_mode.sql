-- DARKLINK — حذف وضع الشبح (Ghost mode) بالكامل — 2026-12-06
-- تنفيذ بموافقة Alex 2026-12-06 19:14 EET. بدون أي نسخة احتياطية لبيانات الشبح (حسب التعليمات).
--
-- يحذف مباشرة (بدون نسخ احتياطي):
--   * محادثات الشبح (5) + رسائلها (6، عبر ON DELETE CASCADE) + سجل التدقيق ghost_chat_audit (5)
--   * مفاتيح E2EE الخاصة بهويات الشبح (2) + مفتاح admin_ghost_pin_hash من app_config
--   * جداول ghost_identities / ghost_chat_audit / ghost_storage_cleanup
--   * أعمدة الشبح: profiles.ghost_alias, ghost_alias_changed_at, ghost_id
--     و conversations.scope, is_ghost و identity_scope من posts/stories/post_comments/story_comments
--   * دوال الشبح (17): my_ghost_id, ghost_owner, switch_to_public, set_ghost_alias,
--     resolve_ghost_identity, list_ghost_conversations, fetch_ghost_messages,
--     get_my_ghost_identity, check_ghost_alias_available, ghost_alias_of,
--     ghost_avatar_for, ghost_peer_display, ghost_public_display,
--     ghost_visitor_display, conversation_peer_identity, ghost_audit_on_message
--     (+ التريجر ghost_audit_on_message_trg)
--   * 4 ملفات profiles كانت identity_mode='ghost' رجعت 'public'،
--     وقيد identity_mode بقى 'public' فقط، وقيد المحادثة بقى UNIQUE(user_a, user_b)
--
-- يعيد كتابة الدوال العامة التي كانت تعتمد على الشبح بنسخ عامة فقط، مع الحفاظ
-- على نفس التوقيعات والقيم الافتراضية و SECURITY DEFINER حتى لا ينكسر التطبيق العام:
--   owns_identity (أصبحت p_id = auth.uid())، owner_of (أصبحت p_id نفسه)،
--   effective_actor (auth.uid())، identity_folder_ok (مجلد المستخدم نفسه)،
--   is_team_identity، mark_conversation_read، notify_on_message،
--   get_or_create_conversation، create_post، add_post_comment، add_story_comment،
--   get_post_comments، get_story_comments، get_story_stats، get_timeline (×2)،
--   get_trending، get_public_profile، switch_identity (يقبل 'public' فقط).
--   و 4 سياسات RLS أُعيدت كتابتها بدون ghost_owner/my_ghost_id
--   (conv_participant_read, messages_insert, messages_mark_read, messages_read).
--   دوال get_* ما زالت ترجع 'public' كقيمة identity_scope للحفاظ على شكل الإخراج.
--
-- ملاحظة: كلمة 'Ghost' الوحيدة الباقية في قاعدة البيانات هي كلمة في قائمة كلمات
-- مولّد الأسماء المستعارة المجهولة generate_alias — ليست جزءًا من وضع الشبح.
--

DROP POLICY IF EXISTS conv_participant_read ON public.conversations;
CREATE POLICY conv_participant_read ON public.conversations FOR SELECT
USING ((public.owns_identity(user_a) OR public.owns_identity(user_b)) AND NOT public.is_blocked_pair(user_a, user_b));

DROP POLICY IF EXISTS messages_insert ON public.messages;
CREATE POLICY messages_insert ON public.messages FOR INSERT
WITH CHECK ((public.owns_identity(sender_id) AND (EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = messages.conversation_id AND (public.owns_identity(c.user_a) OR public.owns_identity(c.user_b)) AND (NOT public.is_blocked_pair(c.user_a, c.user_b))))));

DROP POLICY IF EXISTS messages_mark_read ON public.messages;
CREATE POLICY messages_mark_read ON public.messages FOR UPDATE
USING ((sender_id <> auth.uid()) AND (EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = messages.conversation_id AND (public.owns_identity(c.user_a) OR public.owns_identity(c.user_b)))))
WITH CHECK ((sender_id <> auth.uid()) AND (EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = messages.conversation_id AND (public.owns_identity(c.user_a) OR public.owns_identity(c.user_b)))));

DROP POLICY IF EXISTS messages_read ON public.messages;
CREATE POLICY messages_read ON public.messages FOR SELECT
USING ((EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = messages.conversation_id AND (public.owns_identity(c.user_a) OR public.owns_identity(c.user_b)) AND (NOT public.is_blocked_pair(c.user_a, c.user_b)))));

CREATE OR REPLACE FUNCTION public.owns_identity(p_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  select p_id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.owner_of(p_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  select p_id;
$$;

CREATE OR REPLACE FUNCTION public.effective_actor()
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  select auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.identity_folder_ok(p_folder text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  select p_folder = auth.uid()::text;
$$;

CREATE OR REPLACE FUNCTION public.is_team_identity(p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  select exists (
    select 1 from public.profiles p
    where p.id = p_id and p.email like '%+team%'
  );
$$;

CREATE OR REPLACE FUNCTION public.mark_conversation_read(p_conversation uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare
  me uuid := auth.uid();
begin
  update public.messages
  set read_at = now()
  where conversation_id = p_conversation
    and sender_id <> me
    and read_at is null;
end
$$;

CREATE OR REPLACE FUNCTION public.notify_on_message()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare other uuid;
begin
  if new.type = 'gift' then return new; end if;
  select case when c.user_a = new.sender_id then c.user_b else c.user_a end
  into other
  from public.conversations c where c.id = new.conversation_id;
  if other is not null then
    insert into public.notifications (user_id, type, payload)
    values (
      other,
      case when new.type = 'voice' then 'voice_note' else 'new_message' end,
      jsonb_build_object(
        'conversation_id', new.conversation_id,
        'sender_id', new.sender_id));
  end if;
  return new;
end
$$;

DROP FUNCTION IF EXISTS public.get_or_create_conversation(uuid, text);
CREATE OR REPLACE FUNCTION public.get_or_create_conversation(other uuid, p_scope text DEFAULT 'public')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare
  me uuid := auth.uid();
  a uuid; b uuid; cid uuid;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if other = me then raise exception 'cannot chat with yourself'; end if;
  if public.is_blocked_pair(me, other) then raise exception 'blocked'; end if;
  a := least(me, other); b := greatest(me, other);
  insert into public.conversations (user_a, user_b)
  values (a, b)
    on conflict (user_a, user_b) do nothing;
  select id into cid from public.conversations
   where user_a = a and user_b = b;
  return cid;
end
$$;

DROP FUNCTION IF EXISTS public.create_post(text, text, text, integer, jsonb, uuid, text);
CREATE OR REPLACE FUNCTION public.create_post(p_body text, p_media_path text DEFAULT NULL, p_media_type text DEFAULT NULL, p_voice_duration integer DEFAULT NULL, p_poll jsonb DEFAULT NULL, p_repost_of uuid DEFAULT NULL, p_scope text DEFAULT 'public')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare
  me uuid := auth.uid();
  act public.profiles%rowtype;
  pid uuid; today int; opt_count int;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if p_repost_of is null and (p_body is null or char_length(trim(p_body)) < 1
     or char_length(p_body) > 5000) then raise exception 'bad_body'; end if;
  if p_body is not null and char_length(p_body) > 5000 then raise exception 'bad_body'; end if;
  if p_media_type is not null and p_media_type not in ('image', 'video', 'voice') then
    raise exception 'bad_media_type'; end if;
  if p_repost_of is not null and not exists (
    select 1 from public.posts where id = p_repost_of and not is_hidden) then
    raise exception 'not_found'; end if;
  if p_poll is not null then
    select jsonb_array_length(p_poll -> 'options') into opt_count;
    if opt_count is null or opt_count < 2 or opt_count > 4 then
      raise exception 'bad_poll'; end if;
  end if;
  select * into act from public.profiles where id = me;
  select count(*) into today from public.posts
   where author_id = me and created_at >= date_trunc('day', now());
  if today >= 10 then raise exception 'daily_limit'; end if;
  insert into public.posts (author_id, body, media_path, media_type,
                            voice_duration, poll, repost_of,
                            shown_name, author_avatar_url)
  values (me, coalesce(trim(p_body), ''), nullif(p_media_path, ''),
          p_media_type, p_voice_duration, p_poll, p_repost_of,
          case when act.identity_mode = 'public' and act.share_info
               then coalesce(act.display_name, act.anonymous_alias)
               else act.anonymous_alias end,
          case when act.share_photo then act.avatar_url else null end)
  returning id into pid;
  insert into public.notifications (user_id, type, payload)
  select f.follower_id, 'account',
         jsonb_build_object('kind', 'post_new', 'post_id', pid, 'author_id', me)
    from public.follows f
   where f.following_id = me
     and f.follower_id <> me
     and not public.is_blocked_pair(f.follower_id, me);
  return jsonb_build_object('ok', true, 'id', pid);
end
$$;

DROP FUNCTION IF EXISTS public.add_post_comment(uuid, text, uuid);
CREATE OR REPLACE FUNCTION public.add_post_comment(p_post uuid, p_body text, p_parent_comment_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare
  me uuid := auth.uid();
  author uuid; parent_author uuid; cid uuid;
  me_row public.profiles%rowtype;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if p_body is null or char_length(trim(p_body)) < 1
     or char_length(p_body) > 500 then raise exception 'bad_body'; end if;
  select author_id into author from public.posts
   where id = p_post and not is_hidden;
  if author is null then raise exception 'not_found'; end if;
  if public.is_blocked_pair(me, public.owner_of(author)) then raise exception 'blocked'; end if;
  if p_parent_comment_id is not null then
    select user_id into parent_author from public.post_comments
     where id = p_parent_comment_id and post_id = p_post;
    if parent_author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, parent_author) then raise exception 'blocked'; end if;
  end if;
  select * into me_row from public.profiles where id = me;
  insert into public.post_comments (post_id, user_id, body, parent_comment_id,
                                     shown_name, author_avatar_url)
  values (p_post, me, trim(p_body), p_parent_comment_id,
          case when me_row.identity_mode = 'public' and me_row.share_info
               then coalesce(me_row.display_name, me_row.anonymous_alias)
               else me_row.anonymous_alias end,
          case when me_row.share_photo then me_row.avatar_url else null end)
  returning id into cid;
  if public.owner_of(author) <> me then
    insert into public.notifications (user_id, type, payload)
    values (public.owner_of(author), 'account',
            jsonb_build_object('kind', 'post_comment',
                               'post_id', p_post, 'commenter_id', me));
  end if;
  if parent_author is not null and parent_author <> me
     and public.owner_of(parent_author) <> public.owner_of(author) then
    insert into public.notifications (user_id, type, payload)
    values (parent_author, 'account',
            jsonb_build_object('kind', 'post_comment_reply',
                               'post_id', p_post, 'commenter_id', me,
                               'parent_comment_id', p_parent_comment_id));
  end if;
  return jsonb_build_object('ok', true, 'id', cid);
end
$$;

CREATE OR REPLACE FUNCTION public.add_story_comment(p_story uuid, p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare
  me uuid := auth.uid();
  author uuid; cid uuid;
  me_row public.profiles%rowtype;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if p_body is null or char_length(trim(p_body)) < 1
     or char_length(p_body) > 500 then raise exception 'bad_body'; end if;
  select user_id into author from public.stories
   where id = p_story and expires_at > now();
  if author is null then raise exception 'not_found'; end if;
  if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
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
end
$$;

CREATE OR REPLACE FUNCTION public.get_post_comments(p_post uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare me uuid := auth.uid(); out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.posts
                  where id = p_post and not is_hidden) then
    raise exception 'not_found';
  end if;
  select coalesce(jsonb_agg(row_to_json(r) order by r.created_at), '[]'::jsonb)
    into out
    from (
      select
          c.id, c.post_id,
          c.user_id,
          'public'::text as identity_scope,
          c.body, c.created_at,
          c.parent_comment_id, c.edited_at,
          (c.user_id = me) as is_mine,
          coalesce(c.shown_name,
            case when pr.identity_mode = 'public' and pr.share_info
                      and pr.display_name is not null
                 then pr.display_name else pr.anonymous_alias end) as shown_name,
          coalesce(c.author_avatar_url,
            case when pr.share_photo then pr.avatar_url else null end) as avatar_url
        from public.post_comments c
        join public.profiles pr on pr.id = c.user_id
       where c.post_id = p_post
         and not public.is_blocked_pair(me, c.user_id)
       order by c.created_at
       limit 100
    ) r;
  return out;
end
$$;

CREATE OR REPLACE FUNCTION public.get_story_comments(p_story uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare me uuid := auth.uid(); author uuid; out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select user_id into author from public.stories
   where id = p_story and expires_at > now();
  if author is null then raise exception 'not_found'; end if;
  if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
  select coalesce(jsonb_agg(row_to_json(r) order by r.created_at), '[]'::jsonb)
    into out
    from (
      select
          c.id, c.story_id,
          c.user_id,
          'public'::text as identity_scope,
          c.body, c.created_at,
          (c.user_id = me) as is_mine,
          coalesce(c.shown_name,
            case when pr.identity_mode = 'public' and pr.share_info
                      and pr.display_name is not null
                 then pr.display_name else pr.anonymous_alias end) as shown_name,
          coalesce(c.author_avatar_url,
            case when pr.share_photo then pr.avatar_url else null end) as avatar_url
        from public.story_comments c
        join public.profiles pr on pr.id = c.user_id
       where c.story_id = p_story
    ) r;
  return out;
end
$$;

CREATE OR REPLACE FUNCTION public.get_story_stats(p_story uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
    ) r;
  return jsonb_build_object(
      'ok', true, 'views', v_cnt, 'likes', l_cnt, 'comments', c_cnt,
      'viewers', viewers);
end
$$;

DROP FUNCTION IF EXISTS public.get_timeline(timestamp with time zone, integer);
CREATE OR REPLACE FUNCTION public.get_timeline(p_before timestamp with time zone DEFAULT NULL, p_limit integer DEFAULT 20)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare me uuid := auth.uid(); actor uuid; out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  actor := public.effective_actor();
  select coalesce(jsonb_agg(row_to_json(r) order by r.created_at desc), '[]'::jsonb)
    into out
    from (
      select
          p.author_id,
          'public'::text as identity_scope,
          p.id, p.body, p.media_path, p.created_at,
          coalesce(p.shown_name,
            case when pr.identity_mode = 'public' and pr.share_info
                      and pr.display_name is not null
                 then pr.display_name else pr.anonymous_alias end) as shown_name,
          case when pr.identity_mode = 'public' then pr.username else null end as username,
          coalesce(p.author_avatar_url,
            case when pr.share_photo then pr.avatar_url else null end) as avatar_url,
          (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
          (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
          exists (select 1 from public.post_likes l
                   where l.post_id = p.id and l.user_id = actor) as liked_by_me
        from public.posts p
        join public.profiles pr on pr.id = p.author_id
       where not p.is_hidden
         and not public.is_blocked_pair(me, public.owner_of(p.author_id))
         and (p_before is null or p.created_at < p_before)
       order by p.created_at desc
       limit greatest(1, least(50, p_limit))
    ) r;
  return out;
end
$$;

DROP FUNCTION IF EXISTS public.get_timeline(timestamp with time zone, integer, text, text);
CREATE OR REPLACE FUNCTION public.get_timeline(p_before timestamp with time zone DEFAULT NULL, p_limit integer DEFAULT 20, p_filter text DEFAULT 'all', p_tag text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare me uuid := auth.uid(); actor uuid; out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  actor := public.effective_actor();
  select coalesce(jsonb_agg(row_to_json(r)
    order by (case when p_filter = 'trending' then r.likes_count end) desc nulls last,
             (case when p_filter = 'mine' then r.is_pinned end) desc nulls last,
             r.created_at desc), '[]'::jsonb)
    into out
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
       where not p.is_hidden
         and not public.is_blocked_pair(me, public.owner_of(p.author_id))
         and (p_before is null or p.created_at < p_before)
         and (case
                when p_filter = 'friends' then public.owner_of(p.author_id) in (
                  select following_id from public.follows where follower_id = me)
                when p_filter = 'saved' then exists (
                  select 1 from public.saved_posts s
                   where s.post_id = p.id and s.user_id = me)
                when p_filter = 'mine' then
                  p.author_id = me or public.owner_of(p.author_id) = me
                when p_filter = 'tag' and p_tag is not null then
                  strpos(lower(p.body), lower('#' || p_tag)) > 0
                else true
              end)
       order by
         case when p_filter = 'trending' then
           (select count(*) from public.post_likes l where l.post_id = p.id)
         else null end desc nulls last,
         case when p_filter = 'mine' then p.is_pinned end desc nulls last,
         p.created_at desc
       limit greatest(1, least(50, p_limit))
    ) r;
  return out;
end
$$;

DROP FUNCTION IF EXISTS public.get_trending(integer);
CREATE OR REPLACE FUNCTION public.get_trending(p_limit integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare me uuid := auth.uid(); actor uuid; out jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  actor := public.effective_actor();
  select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb)
    into out
    from (
      select
          p.author_id,
          p.id, p.body, p.media_path, p.media_type,
          p.voice_duration, p.created_at,
          coalesce(p.shown_name,
            case when pr.identity_mode = 'public' and pr.share_info
                      and pr.display_name is not null
                 then pr.display_name else pr.anonymous_alias end) as shown_name,
          coalesce(p.author_avatar_url,
            case when pr.share_photo then pr.avatar_url else null end) as avatar_url,
          (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
          (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
          exists (select 1 from public.post_likes l
                   where l.post_id = p.id and l.user_id = actor) as liked_by_me
        from public.posts p
        join public.profiles pr on pr.id = p.author_id
       where not p.is_hidden
         and not public.is_blocked_pair(me, public.owner_of(p.author_id))
         and p.created_at >= now() - interval '24 hours'
       order by likes_count desc, p.created_at desc
       limit greatest(1, least(10, p_limit))
    ) r;
  return out;
end
$$;

CREATE OR REPLACE FUNCTION public.get_public_profile(target uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare p public.profiles%rowtype;
begin
  select * into p from public.profiles where id = target;
  if not found then return null; end if;
  if exists (select 1 from public.blocks b
             where (b.blocker_id = auth.uid() and b.blocked_id = target)
                or (b.blocker_id = target and b.blocked_id = auth.uid())) then
    return null;
  end if;
  return jsonb_build_object(
      'id', p.id,
      'is_shadow', false,
      'shown_name', case when p.identity_mode = 'public' and p.share_info
                         then coalesce(p.display_name, p.anonymous_alias)
                         else p.anonymous_alias end,
      'display_name', case when p.identity_mode = 'public' and p.share_info
                           then p.display_name else null end,
      'anonymous_alias', p.anonymous_alias,
      'username', case when p.identity_mode = 'public' and p.share_info
                       then p.username else null end,
      'avatar_url', case when p.identity_mode = 'public' and p.share_photo
                         then p.avatar_url else null end,
      'bio', case when p.identity_mode = 'public' and p.share_info
                  then p.bio else null end,
      'identity_mode', p.identity_mode,
      'interests', case when p.identity_mode = 'public' and p.share_info
                        then p.interests else '{}'::text[] end,
      'last_seen_at', case when p.identity_mode = 'public' and p.show_last_seen
                           then p.last_seen_at else null end,
      'public_id', p.public_id,
      'public_code', p.public_code,
      'created_at', p.created_at,
      'followers_count', (select count(*) from public.follows where following_id = target),
      'following_count', (select count(*) from public.follows where follower_id = target),
      'follows_me', exists (select 1 from public.follows
                             where follower_id = target and following_id = auth.uid()),
      'is_team', (p.email like '%+team%'));
end
$$;

CREATE OR REPLACE FUNCTION public.switch_identity(p_mode text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if p_mode = 'public' then
    update public.profiles set identity_mode = 'public' where id = me;
    return jsonb_build_object('ok', true, 'deleted_conversations', 0,
                              'storage_paths', '[]'::jsonb);
  else
    raise exception 'bad_mode';
  end if;
end
$$;

WITH d AS (DELETE FROM public.ghost_chat_audit RETURNING 1) SELECT count(*) AS deleted_audit_rows FROM d;

WITH d AS (DELETE FROM public.conversations WHERE is_ghost RETURNING 1) SELECT count(*) AS deleted_ghost_conversations FROM d;

WITH d AS (DELETE FROM public.e2ee_keys WHERE identity_id IN (SELECT ghost_id FROM public.profiles WHERE ghost_id IS NOT NULL) RETURNING 1) SELECT count(*) AS deleted_ghost_e2ee_keys FROM d;

WITH d AS (DELETE FROM public.app_config WHERE key = 'admin_ghost_pin_hash' RETURNING 1) SELECT count(*) AS deleted_pin_key FROM d;

WITH u AS (UPDATE public.profiles SET identity_mode = 'public' WHERE identity_mode = 'ghost' RETURNING 1) SELECT count(*) AS profiles_reset_to_public FROM u;

DROP TRIGGER IF EXISTS ghost_audit_on_message_trg ON public.messages;
DROP FUNCTION IF EXISTS public.ghost_audit_on_message();

DROP FUNCTION IF EXISTS public.check_ghost_alias_available(text);

DROP FUNCTION IF EXISTS public.conversation_peer_identity(uuid);

DROP FUNCTION IF EXISTS public.fetch_ghost_messages(uuid);

DROP FUNCTION IF EXISTS public.get_my_ghost_identity();

DROP FUNCTION IF EXISTS public.ghost_alias_of(uuid);

DROP FUNCTION IF EXISTS public.ghost_avatar_for(text);

DROP FUNCTION IF EXISTS public.ghost_owner(uuid);

DROP FUNCTION IF EXISTS public.ghost_peer_display(uuid);

DROP FUNCTION IF EXISTS public.ghost_public_display(uuid);

DROP FUNCTION IF EXISTS public.ghost_visitor_display(uuid);

DROP FUNCTION IF EXISTS public.list_ghost_conversations();

DROP FUNCTION IF EXISTS public.my_ghost_id();

DROP FUNCTION IF EXISTS public.resolve_ghost_identity(uuid, text);

DROP FUNCTION IF EXISTS public.set_ghost_alias(text);

DROP FUNCTION IF EXISTS public.switch_to_public();

DROP TABLE IF EXISTS public.ghost_identities CASCADE;

DROP TABLE IF EXISTS public.ghost_chat_audit CASCADE;

DROP TABLE IF EXISTS public.ghost_storage_cleanup CASCADE;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_identity_mode_check;

ALTER TABLE public.profiles ADD CONSTRAINT profiles_identity_mode_check CHECK (identity_mode = 'public');

ALTER TABLE public.conversations DROP CONSTRAINT IF EXISTS conversations_scope_check;

ALTER TABLE public.conversations DROP CONSTRAINT IF EXISTS conversations_user_a_user_b_scope_key;

ALTER TABLE public.conversations DROP COLUMN IF EXISTS scope;

ALTER TABLE public.conversations DROP COLUMN IF EXISTS is_ghost;

ALTER TABLE public.conversations ADD CONSTRAINT conversations_user_a_user_b_key UNIQUE (user_a, user_b);

ALTER TABLE public.posts DROP CONSTRAINT IF EXISTS posts_identity_scope_check;

ALTER TABLE public.posts DROP COLUMN IF EXISTS identity_scope;

ALTER TABLE public.stories DROP CONSTRAINT IF EXISTS stories_identity_scope_check;

ALTER TABLE public.stories DROP COLUMN IF EXISTS identity_scope;

ALTER TABLE public.post_comments DROP CONSTRAINT IF EXISTS post_comments_identity_scope_check;

ALTER TABLE public.post_comments DROP COLUMN IF EXISTS identity_scope;

ALTER TABLE public.story_comments DROP CONSTRAINT IF EXISTS story_comments_identity_scope_check;

ALTER TABLE public.story_comments DROP COLUMN IF EXISTS identity_scope;

ALTER TABLE public.profiles DROP COLUMN IF EXISTS ghost_alias;

ALTER TABLE public.profiles DROP COLUMN IF EXISTS ghost_alias_changed_at;

ALTER TABLE public.profiles DROP COLUMN IF EXISTS ghost_id;
