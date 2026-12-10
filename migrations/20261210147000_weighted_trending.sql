-- DARKLINK — item 49 (batch 2026-12-09): restore the weighted trending formula
-- 2026-12-10 — score = repost*3 + comment*2 + like*1 + save*1, decayed with
-- a 12h half-life (power(0.5, age_hours / 12)); weights read from app_config
-- (trending_repost_weight / trending_comment_weight / trending_like_weight /
-- trending_save_weight / trending_half_life_hours), same 24h window and same
-- limit behavior as the live function. The score itself is NEVER returned
-- (internal only, per Alex's rule) — output columns are identical to the
-- live function. Adapted from the original weighted body in
-- 20261128160000_repost_counter_trending.sql into the CURRENT post-Ghost
-- shape (effective_actor(), blocked-pair filter via owner_of()); the old
-- file was NOT pasted verbatim.
create or replace function public.get_trending(p_limit int default 10)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    actor uuid;
    out jsonb;
    w_repost numeric;
    w_comment numeric;
    w_like numeric;
    w_save numeric;
    w_half_life numeric;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    select coalesce((select value::numeric from public.app_config where key = 'trending_repost_weight'), 3),
           coalesce((select value::numeric from public.app_config where key = 'trending_comment_weight'), 2),
           coalesce((select value::numeric from public.app_config where key = 'trending_like_weight'), 1),
           coalesce((select value::numeric from public.app_config where key = 'trending_save_weight'), 1),
           coalesce((select value::numeric from public.app_config where key = 'trending_half_life_hours'), 12)
      into w_repost, w_comment, w_like, w_save, w_half_life;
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
         order by
           ((select count(*) from public.post_reposts rp where rp.post_id = p.id) * w_repost
            + (select count(*) from public.post_comments c where c.post_id = p.id) * w_comment
            + (select count(*) from public.post_likes l where l.post_id = p.id) * w_like
            + (select count(*) from public.saved_posts s where s.post_id = p.id) * w_save)
           * power(0.5, extract(epoch from (now() - p.created_at)) / 3600 / w_half_life) desc,
           p.created_at desc
         limit greatest(1, least(10, p_limit))
      ) r;
    return out;
end $$;
