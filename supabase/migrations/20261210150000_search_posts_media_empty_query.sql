-- DARKLINK — item 16 (batch 2026-12-09), contract alignment fix (Agent I)
-- 2026-12-10 — search_posts_media: an empty/blank p_q now returns recent
-- posts instead of []. The Discover «اكتشف المحتوى» section calls
-- searchPostsMedia('', 12) expecting a no-query explore feed.
--
-- Same row shape, same filters (not hidden, blocked-pair filtered,
-- p_media_only), same ordering (created_at desc), same limit handling.
-- Non-empty queries are unchanged (body substring match).

create or replace function public.search_posts_media(
    p_q text,
    p_limit int default 20,
    p_media_only boolean default false)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    me uuid := auth.uid();
    actor uuid;
    out jsonb;
    q text;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    actor := public.effective_actor();
    q := btrim(coalesce(p_q, ''));
    -- Empty/blank query: recent posts (explore feed), no body filter.
    -- Non-empty query: body substring match, as before.
    select coalesce(jsonb_agg(row_to_json(r)), '[]'::jsonb)
      into out
      from (
        select
            p.id,
            p.author_id,
            coalesce(p.shown_name,
              case when pr.identity_mode = 'public' and pr.share_info
                        and pr.display_name is not null
                   then pr.display_name else pr.anonymous_alias end) as shown_name,
            coalesce(p.author_avatar_url,
              case when pr.share_photo then pr.avatar_url else null end) as avatar_url,
            p.body,
            p.media_path,
            p.media_type,
            p.created_at,
            (select count(*) from public.post_likes l where l.post_id = p.id) as likes_count,
            (select count(*) from public.post_comments c where c.post_id = p.id) as comments_count,
            (select count(*) from public.post_reposts rp where rp.post_id = p.id) as reposts_count,
            exists (select 1 from public.post_likes l
                     where l.post_id = p.id and l.user_id = actor) as liked_by_me
          from public.posts p
          join public.profiles pr on pr.id = p.author_id
         where not p.is_hidden
           and not public.is_blocked_pair(me, public.owner_of(p.author_id))
           and (q = '' or strpos(lower(p.body), lower(q)) > 0)
           and (not p_media_only or p.media_path is not null)
         order by p.created_at desc
         limit greatest(1, least(50, p_limit))
      ) r;
    return out;
end $$;

grant execute on function public.search_posts_media(text, int, boolean) to authenticated;
