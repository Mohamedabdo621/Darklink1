-- DARKLINK edits batch follow-up: comment replies + edited marker, server side.
-- get_post_comments selected explicit columns without parent_comment_id/edited_at,
-- so replies would render flat and no "edited" label would show. add_post_comment
-- had no parent parameter, so replies inserted directly would skip the reply
-- notification. Both are fixed here, backward-compatible (new overload keeps the
-- old 2-arg function intact).

create or replace function public.add_post_comment(p_post uuid, p_body text, p_parent_comment_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); author uuid; parent_author uuid; cid uuid;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    if p_body is null or char_length(trim(p_body)) < 1
       or char_length(p_body) > 500 then raise exception 'bad_body'; end if;
    select author_id into author from public.posts
     where id = p_post and not is_hidden;
    if author is null then raise exception 'not_found'; end if;
    if public.is_blocked_pair(me, author) then raise exception 'blocked'; end if;
    if p_parent_comment_id is not null then
        select user_id into parent_author from public.post_comments
         where id = p_parent_comment_id and post_id = p_post;
        if parent_author is null then raise exception 'not_found'; end if;
        if public.is_blocked_pair(me, parent_author) then raise exception 'blocked'; end if;
    end if;
    insert into public.post_comments (post_id, user_id, body, parent_comment_id)
    values (p_post, me, trim(p_body), p_parent_comment_id) returning id into cid;
    if author <> me then
        insert into public.notifications (user_id, type, payload)
        values (author, 'account',
                jsonb_build_object('kind', 'post_comment',
                                   'post_id', p_post, 'commenter_id', me));
    end if;
    if parent_author is not null and parent_author <> me and parent_author <> author then
        insert into public.notifications (user_id, type, payload)
        values (parent_author, 'account',
                jsonb_build_object('kind', 'post_comment_reply',
                                   'post_id', p_post, 'commenter_id', me,
                                   'parent_comment_id', p_parent_comment_id));
    end if;
    return jsonb_build_object('ok', true, 'id', cid);
end $$;

create or replace function public.get_post_comments(p_post uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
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
            c.id, c.post_id, c.user_id, c.body, c.created_at,
            c.parent_comment_id, c.edited_at,
            case when pr.identity_mode = 'public' and pr.share_info
                      and pr.display_name is not null
                 then pr.display_name else pr.anonymous_alias end as shown_name,
            case when pr.share_photo then pr.avatar_url else null end as avatar_url,
            pr.is_vip
          from public.post_comments c
          join public.profiles pr on pr.id = c.user_id
         where c.post_id = p_post
           and not public.is_blocked_pair(me, c.user_id)
         order by c.created_at
         limit 100
      ) r;
    return out;
end $$;

-- ---------- register migration (established convention) ----------
insert into supabase_migrations.schema_migrations (version, name)
values ('20261205120002', 'comment_rpcs')
on conflict (version) do nothing;
