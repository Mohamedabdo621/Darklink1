-- DARKLINK edits batch follow-up: allow comment authors to edit their own comments.
-- (The batch migration added post_comments.edited_at but no UPDATE policy existed,
-- so direct updates by the author would be blocked by RLS. Body CHECK 1..500
-- already applies to updates as well.)

drop policy if exists post_comments_update_own on public.post_comments;
create policy post_comments_update_own on public.post_comments
    for update using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

-- ---------- register migration (established convention) ----------
insert into supabase_migrations.schema_migrations (version, name)
values ('20261205120001', 'post_comments_update_policy')
on conflict (version) do nothing;
