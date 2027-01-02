-- Timeline interactions: post reactions + not-interested signal.
-- Reversible: drop tables post_reactions, post_not_interested.
create table if not exists public.post_reactions (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null check (emoji in ('❤️','😂','😮','😢','👍','🔥')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists post_reactions_post_idx on public.post_reactions(post_id, created_at desc);
alter table public.post_reactions enable row level security;
drop policy if exists post_reactions_read on public.post_reactions;
create policy post_reactions_read on public.post_reactions for select using (
  exists (select 1 from public.posts p where p.id = post_reactions.post_id and not p.is_hidden
    and not public.is_blocked_pair(auth.uid(), p.author_id)));
drop policy if exists post_reactions_write_own on public.post_reactions;
create policy post_reactions_write_own on public.post_reactions for insert with check (auth.uid() = user_id);
drop policy if exists post_reactions_update_own on public.post_reactions;
create policy post_reactions_update_own on public.post_reactions for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists post_reactions_delete_own on public.post_reactions;
create policy post_reactions_delete_own on public.post_reactions for delete using (auth.uid() = user_id);
revoke all on public.post_reactions from anon;
grant select, insert, update, delete on public.post_reactions to authenticated;

create table if not exists public.post_not_interested (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists post_not_interested_user_idx on public.post_not_interested(user_id, created_at desc);
alter table public.post_not_interested enable row level security;
drop policy if exists post_not_interested_own on public.post_not_interested;
create policy post_not_interested_own on public.post_not_interested for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke all on public.post_not_interested from anon;
grant select, insert, update, delete on public.post_not_interested to authenticated;
