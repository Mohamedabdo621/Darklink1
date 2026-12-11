-- Edit-post limit 500 -> 5000 (match publish; posts table check is already 5000).
-- No UI text anywhere states the 5000 limit (Alex 2026-12-11): the compose
-- counter was removed and the edit input slices silently.
create or replace function public.edit_post(p_post uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); author uuid;
begin
    if me is null then raise exception 'not_authenticated'; end if;
    if p_body is null or char_length(trim(p_body)) < 1
       or char_length(p_body) > 5000 then raise exception 'bad_body'; end if;
    select author_id into author from public.posts where id = p_post;
    if author is null then raise exception 'not_found'; end if;
    if author <> me then raise exception 'forbidden'; end if;
    update public.posts set body = trim(p_body), edited_at = now() where id = p_post;
    return jsonb_build_object('ok', true);
end $$;
