-- Remove the wallet + gifts systems entirely (Alex approved 2026-12-06).
-- Backup first: ~/workspace/goals/darklink-social-app/hidden_files/wallet-gifts-removal-backup-2026-12-06/
-- Drops 12 money tables, 27 money RPCs, the payment-proofs bucket is
-- deleted separately (it was empty), VIP columns leave profiles, and the
-- AI knowledge base loses its money rows. Levels/XP stay (user_xp keeps
-- messages/posts/likes terms only). Applied live in numbered steps.

-- step 01_delete_gift_messages
DELETE FROM public.messages WHERE gift_send_id IS NOT NULL RETURNING id;

-- step 02_delete_gift_notifications
DELETE FROM public.notifications WHERE type = 'gift_received' RETURNING id;

-- step 03_drop_money_tables
DROP TABLE IF EXISTS public.wallets, public.gem_packages, public.gem_transfers, public.gifts, public.gift_sends, public.payment_orders, public.promo_codes, public.promo_redemptions, public.quest_claims, public.referrals, public.transactions, public.daily_rewards CASCADE;

-- step 04_drop_money_functions
DROP FUNCTION IF EXISTS public.activate_vip(),
    public.activate_vip_tier(p_tier text),
    public.admin_award_contest(),
    public.admin_create_promo(p_code text, p_kind text, p_value integer, p_max_uses integer, p_expires_at timestamp with time zone),
    public.admin_grant_gems(p_user uuid, p_amount integer),
    public.admin_list_orders(p_status text),
    public.admin_list_promos(),
    public.admin_list_referrals(p_limit integer),
    public.admin_review_payment(p_order uuid, p_approve boolean, p_reason text),
    public.admin_set_promo_active(p_code text, p_active boolean),
    public.bind_referral(p_code text),
    public.claim_daily_reward(),
    public.claim_quest(p_key text),
    public.create_payment_order(p_package uuid, p_method text, p_sender_phone text, p_proof_path text),
    public.daily_status(),
    public.get_received_gifts(target uuid),
    public.gift_leaderboard(),
    public.my_referral_code(),
    public.my_referral_stats(),
    public.purchase_gems(p_package_id uuid, p_provider text, p_receipt text),
    public.quest_progress(p_key text, p_user uuid),
    public.quest_status(),
    public.redeem_promo(p_code text),
    public.reward_referral_on_purchase(),
    public.send_gift(p_receiver uuid, p_gift_id uuid),
    public.transfer_fee_pct(p_amount integer),
    public.transfer_gems(p_to uuid, p_amount integer),
    public.transfer_quote(p_amount integer);

-- step 05_rewrite_user_xp
CREATE OR REPLACE FUNCTION public.user_xp(p_user uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    select (
        (select count(*) from public.messages where sender_id = p_user)
      + (select count(*) * 10 from public.posts where author_id = p_user)
      + (select count(*) from public.post_likes l
          join public.posts p on p.id = l.post_id
         where p.author_id = p_user))::int;
$function$;

-- step 05_rewrite_check_achievements
CREATE OR REPLACE FUNCTION public.check_achievements()
 RETURNS TABLE(key text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid();
begin
    return query
    with earned(key) as (
        select 'social_5'
         where (select count(*) from public.conversations c
                 where c.user_a = me or c.user_b = me) >= 5
    ),
    ins as (
        insert into public.achievements (user_id, key)
        select me, e.key from earned e
        on conflict do nothing
        returning achievements.key
    )
    select i.key from ins i;
end $function$;

-- step 05_rewrite_admin_stats
CREATE OR REPLACE FUNCTION public.admin_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare today_start timestamptz := date_trunc('day', now());
begin
    if not public.is_admin() then raise exception 'forbidden'; end if;
    return jsonb_build_object(
        'users_total', (select count(*) from public.profiles),
        'users_today', (select count(*) from public.profiles
                         where created_at >= today_start),
        'open_reports', (select count(*) from public.reports
                          where status = 'open'));
end $function$;

-- step 05_rewrite_admin_search_users
CREATE OR REPLACE FUNCTION public.admin_search_users(q text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    if not public.is_admin() then raise exception 'forbidden'; end if;
    return coalesce((
        select jsonb_agg(x) from (
            select p.id,
                   case when p.identity_mode = 'public' and p.share_info
                        then coalesce(p.display_name, p.anonymous_alias)
                        else p.anonymous_alias end as shown_name,
                   p.email, p.is_suspended, p.created_at
              from public.profiles p
             where q = '' or p.anonymous_alias ilike '%' || q || '%'
                or p.display_name ilike '%' || q || '%'
                or p.username ilike '%' || q || '%'
                or p.email ilike '%' || q || '%'
             order by p.created_at desc
             limit 30) x), '[]'::jsonb);
end $function$;

-- step 05_rewrite_handle_new_user
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
    insert into public.profiles (id, email, anonymous_alias)
    values (new.id, new.email, public.generate_alias());
    return new;
end $function$;

-- step 05_rewrite_guard_privileged_profile_columns
CREATE OR REPLACE FUNCTION public.guard_privileged_profile_columns()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin
  if current_user = 'postgres' then return new; end if;
  if old.is_admin is distinct from new.is_admin
     or old.is_suspended is distinct from new.is_suspended
     or old.public_code is distinct from new.public_code then
    raise exception 'privileged_profile_column: only server-side functions may change admin/code columns';
  end if;
  return new;
end $function$;

-- step 05_rewrite_get_public_profile
CREATE OR REPLACE FUNCTION public.get_public_profile(target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
        'shown_name', case when p.identity_mode = 'ghost'
                           then coalesce(p.ghost_alias, p.anonymous_alias)
                           when p.identity_mode = 'public' and p.share_info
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
                               where follower_id = target and following_id = auth.uid()));
end $function$;

-- step 05_rewrite_find_by_username
CREATE OR REPLACE FUNCTION public.find_by_username(p_username text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    select row_to_json(r) into out
      from (
        select p.id,
               case when p.identity_mode = 'public' and p.share_info
                         and p.display_name is not null
                    then p.display_name else p.anonymous_alias end as shown_name,
               case when p.identity_mode = 'public' then p.username else null end as username,
               case when p.share_photo then p.avatar_url else null end as avatar_url,
               p.public_code
          from public.profiles p
         where lower(p.username) = lower(p_username)
           and not public.is_blocked_pair(me, p.id)
         limit 1
      ) r;
    return coalesce(out, 'null'::jsonb);
end $function$;

-- step 05_rewrite_get_trending
CREATE OR REPLACE FUNCTION public.get_trending(p_limit integer DEFAULT 3)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); actor uuid; out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb)
      into out
      from (
        select
            case when p.identity_scope = 'ghost' then pr.ghost_id else p.author_id end as author_id,
            p.id, p.body, p.media_path, p.media_type,
            p.voice_duration, p.created_at,
            coalesce(p.shown_name,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            case when p.identity_scope = 'ghost' then null
                 else coalesce(p.author_avatar_url,
                   case when pr.share_photo then pr.avatar_url else null end) end as avatar_url,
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
end $function$;

-- step 05_rewrite_get_timeline_2arg
CREATE OR REPLACE FUNCTION public.get_timeline(p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); actor uuid; out jsonb;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select coalesce(jsonb_agg(row_to_json(r) order by r.created_at desc), '[]'::jsonb)
      into out
      from (
        select
            case when p.identity_scope = 'ghost' then pr.ghost_id else p.author_id end as author_id,
            p.identity_scope,
            p.id, p.body, p.media_path, p.created_at,
            coalesce(p.shown_name,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            case when p.identity_scope = 'ghost' then null
                 when pr.identity_mode = 'public' then pr.username else null end as username,
            case when p.identity_scope = 'ghost' then null
                 else coalesce(p.author_avatar_url,
                   case when pr.share_photo then pr.avatar_url else null end) end as avatar_url,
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
end $function$;

-- step 05_rewrite_get_timeline_4arg
CREATE OR REPLACE FUNCTION public.get_timeline(p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 20, p_filter text DEFAULT 'all'::text, p_tag text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
            case when p.identity_scope = 'ghost' then pr.ghost_id else p.author_id end as author_id,
            p.identity_scope,
            p.id, p.body, p.media_path, p.media_type,
            p.voice_duration, p.repost_of, p.is_pinned, p.poll,
            p.created_at,
            (p.edited_at is not null) as edited,
            coalesce(p.shown_name,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            case when p.identity_scope = 'ghost' then null
                 when pr.identity_mode = 'public' then pr.username else null end as username,
            case when p.identity_scope = 'ghost' then null
                 else coalesce(p.author_avatar_url,
                   case when pr.share_photo then pr.avatar_url else null end) end as avatar_url,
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
end $function$;

-- step 05_rewrite_get_post_comments
CREATE OR REPLACE FUNCTION public.get_post_comments(p_post uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
            case when c.identity_scope = 'ghost' then pr.ghost_id else c.user_id end as user_id,
            c.identity_scope,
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
end $function$;

-- step 05_rewrite_get_story_comments
CREATE OR REPLACE FUNCTION public.get_story_comments(p_story uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
            case when c.identity_scope = 'ghost' then pr.ghost_id else c.user_id end as user_id,
            c.identity_scope,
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
end $function$;

-- step 05_rewrite_get_story_stats
CREATE OR REPLACE FUNCTION public.get_story_stats(p_story uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
            coalesce(g.ghost_alias,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            case when g.ghost_id is not null then null
                 when pr.share_photo then pr.avatar_url else null end as avatar_url
          from public.story_views v
          left join public.ghost_identities g on g.ghost_id = v.viewer_id
          left join public.profiles pr on pr.id = v.viewer_id
         where v.story_id = p_story
      ) r;
    return jsonb_build_object(
        'ok', true, 'views', v_cnt, 'likes', l_cnt, 'comments', c_cnt,
        'viewers', viewers);
end $function$;

-- step 06a_drop_discover_profiles
DROP VIEW IF EXISTS public.discover_profiles;

-- step 06b_create_discover_profiles
CREATE VIEW public.discover_profiles AS
 SELECT id,
        CASE WHEN ((identity_mode = 'public'::text) AND share_info) THEN COALESCE(display_name, anonymous_alias) ELSE anonymous_alias END AS shown_name,
        CASE WHEN ((identity_mode = 'public'::text) AND share_info) THEN username ELSE NULL::text END AS username,
        CASE WHEN share_photo THEN avatar_url ELSE NULL::text END AS avatar_url,
        CASE WHEN share_info THEN bio ELSE NULL::text END AS bio,
    identity_mode,
        CASE WHEN share_info THEN interests ELSE '{}'::text[] END AS interests,
        CASE WHEN show_last_seen THEN last_seen_at ELSE NULL::timestamp with time zone END AS last_seen_at,
    created_at,
    public_code
   FROM profiles p
  WHERE (discoverable AND (identity_mode = 'public'::text) AND (id <> auth.uid()) AND (NOT (EXISTS ( SELECT 1
           FROM blocks b
          WHERE (((b.blocker_id = auth.uid()) AND (b.blocked_id = p.id)) OR ((b.blocker_id = p.id) AND (b.blocked_id = auth.uid())))))));

-- step 07_drop_vip_columns
ALTER TABLE public.profiles DROP COLUMN IF EXISTS is_vip, DROP COLUMN IF EXISTS vip_until, DROP COLUMN IF EXISTS vip_tier;

-- step 08_delete_app_config_keys
DELETE FROM public.app_config WHERE key IN ('contest_prize_gems','referral_daily_cap','referral_inviter_reward','referral_reward','referral_welcome_reward','vip_days');

-- step 09_delete_ai_money_rows
DELETE FROM public.ai_knowledge WHERE id IN ('967090bf-7b5d-476f-b773-3536f09eddea', 'f9a62922-4c5a-49d5-ad28-00aee007119c', '69919566-6671-41f5-bcca-77f4c843f7ef', 'ea00afa8-e873-4520-877a-73120d4e71ef', '2c8e716b-7da0-492a-8a17-40f526f61e7c', 'faa1827a-37c0-43e7-9458-6a82de223cfc', '86a8ea26-721f-41d5-8d21-84bd5fb253d5', 'b9e58f38-a08f-4428-af62-ff722cf9087f', 'e267306f-43ba-41b5-8c06-b7f6aebea3c7', 'c1f7d439-2c97-4836-970e-aefbbaa14e99', '41032ff6-47c6-4b21-aa5b-22ff579237f1', 'e1774dad-fa12-4b35-8587-8160427285db');

-- step 10_ai_rewrite_01
UPDATE public.ai_knowledge SET answer = 'Welcome to DARKLINK 🌌

Meet new people — as yourself or anonymously 💜
Instant chat, stories, posts and Ghost mode... all in one place.

The app launches on 1 December 🚀' WHERE id = '57e7055c-f2bb-491e-8324-342391af5e53';

-- step 10_ai_rewrite_02
UPDATE public.ai_knowledge SET answer = 'أهلاً بيك في DARKLINK 🌌

اتعرّف على ناس جديدة — بهويتك أو من غيرها 💜
شات فوري، ستوري، بوستات ووضع الشبح... كل ده في مكان واحد.

التطبيق هينزل يوم 1 ديسمبر 🚀' WHERE id = '2f40e2eb-6a80-42f2-88e5-983d29240f81';

-- step 10_ai_rewrite_03
UPDATE public.ai_knowledge SET answer = 'Invite friends 🤝
Share your invite link and they can join DARKLINK.
Your invite code is on your profile inside the app.' WHERE id = '22ec690f-9f2a-4a6e-8e3d-607f104d4d96';

-- step 10_ai_rewrite_04
UPDATE public.ai_knowledge SET answer = 'Your privacy is yours 👻
Show up with a nickname no one can trace, or with your public identity — and you can block or report anyone at any time; blocks apply in chat and Discover.' WHERE id = '8d2921fb-8df7-4038-97c2-b963f6ec3175';

-- step 10_ai_rewrite_05
UPDATE public.ai_knowledge SET answer = 'Yes, the app is free 🎉
Signing up and chatting are free.' WHERE id = 'a99e2d90-905f-4d59-b559-dd7434e6f30e';

-- step 10_ai_rewrite_06
UPDATE public.ai_knowledge SET answer = 'أيوه، التطبيق مجاني 🎉
التسجيل والشات ببلاش.' WHERE id = 'f2525af4-4183-400a-b412-861d5aed8d6e';

-- step 10_ai_rewrite_07
UPDATE public.ai_knowledge SET answer = 'In DARKLINK you can:
💬 Instant chat with voice notes
👻 Show up anonymous with a nickname or as yourself
📖 Stories and posts
👥 Discover new people' WHERE id = '18e0ab28-ceb5-4125-85a0-47cee7385adb';

-- step 10_ai_rewrite_08
UPDATE public.ai_knowledge SET answer = 'في DARKLINK تقدر:
💬 تشات فوري مع رسايل صوتية
👻 تظهر بهوية مجهولة باسم مستعار أو بهويتك العامة
📖 ستوري وبوستات' WHERE id = '2f63537f-3bbf-45b5-94e5-952eeffa5175';

-- step 10_ai_rewrite_09
UPDATE public.ai_knowledge SET answer = 'If someone bothers you:
• From their chat or profile, open the menu (⋮) and tap “Block” — they can''t message you or find you in Discover
• To report a bad post, use the post menu — 5 reports hide it automatically
• For help from the team, write here or on the Telegram channel:
https://t.me/darklink_app' WHERE id = 'bc367cfe-e936-499e-819c-39d444771572';
