-- إعادة النشر بتعليق: لما يتنشر بوست فيه p_repost_of، سجّل صف في
-- post_reposts للبوست الأصلي — العدّاد (reposts_count) وreposted_by_me
-- بيتحسبوا من الجدول ده في get_timeline، فالعدّاد بيزيد والزرار
-- بيتلوّن من غير ما الواجهة تنادي toggle_repost.
-- on conflict do nothing: لو المستخدم كان عامل إعادة نشر للبوست ده
-- قبل كده (من النظام التلقائي أو غيره) مفيش صف مكرر.
-- باقي الدالة نسخة طبق الأصل من 20261206190000_remove_ghost_mode.sql.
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
  if p_repost_of is not null then
    insert into public.post_reposts (post_id, user_id)
    values (p_repost_of, me)
    on conflict do nothing;
  end if;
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
