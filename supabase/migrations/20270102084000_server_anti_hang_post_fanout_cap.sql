-- تخفيف حمل السيرفر 2: سقف انتشار إشعار المنشور الجديد (200 + منع تكرار ساعة).
-- مبنية على تعريف create_post الحي وقت التطبيق؛ التراجع بإعادة التعريف السابق
-- المحفوظ في darklink-backup-release-2027-01-01/server-anti-hang/create_post-live-before.json

CREATE OR REPLACE FUNCTION public.create_post(p_body text, p_media_path text DEFAULT NULL::text, p_media_type text DEFAULT NULL::text, p_voice_duration integer DEFAULT NULL::integer, p_poll jsonb DEFAULT NULL::jsonb, p_repost_of uuid DEFAULT NULL::uuid, p_scope text DEFAULT 'public'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  -- تخفيف حمل: سقف 200 متابِع أحدث + لا تكرار لنفس المؤلف خلال ساعة
  -- (كل صف إشعار = استدعاء push-send، فالانتشار غير المحدود يهنج السيرفر)
  insert into public.notifications (user_id, type, payload)
  select f.follower_id, 'account',
         jsonb_build_object('kind', 'post_new', 'post_id', pid, 'author_id', me,
                            'sender_id', me)
    from public.follows f
   where f.following_id = me
     and f.follower_id <> me
     and not public.is_blocked_pair(f.follower_id, me)
     and not exists (
       select 1 from public.notifications n
        where n.user_id = f.follower_id
          and n.payload->>'kind' = 'post_new'
          and n.payload->>'author_id' = me::text
          and n.created_at > now() - interval '1 hour')
   order by f.created_at desc
   limit 200;
  return jsonb_build_object('ok', true, 'id', pid);
end
$function$;
