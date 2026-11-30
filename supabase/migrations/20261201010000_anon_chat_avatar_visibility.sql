-- 20261201010000_anon_chat_avatar_visibility.sql
-- ITEM 1: identity-scoped conversations (anonymous chat).
--   A conversation is now keyed by (user_a, user_b, scope) so the same pair can
--   have a public thread AND an anonymous thread, each with its own history.
--   Existing rows become 'public'.
-- ITEM 2: avatar visibility fix.
--   avatars_read used an inline EXISTS against public.profiles, but that
--   subquery runs under the viewer's RLS (profiles_self_read = own row only),
--   so it was always false for anyone else's avatar and createSignedUrl
--   failed. A SECURITY DEFINER helper fixes the check.

-- ================= ITEM 1: conversations.scope =================
alter table public.conversations
  add column if not exists scope text not null default 'public';

alter table public.conversations drop constraint if exists conversations_scope_check;
alter table public.conversations
  add constraint conversations_scope_check check (scope in ('public', 'anonymous'));

alter table public.conversations drop constraint if exists conversations_user_a_user_b_key;
alter table public.conversations drop constraint if exists conversations_user_a_user_b_scope_key;
alter table public.conversations
  add constraint conversations_user_a_user_b_scope_key unique (user_a, user_b, scope);

-- Drop the old 1-arg overload: CREATE OR REPLACE with a new signature would
-- otherwise leave it behind, and calls with one argument would keep
-- resolving to the old scope-less version.
drop function if exists public.get_or_create_conversation(uuid);

-- Effective scope: 'anonymous' if EITHER party is currently anonymous.
-- This keeps both sides resolving to the SAME thread (no fork when the other
-- side initiates), and it also makes the internal send_gift caller resolve
-- correctly without passing a scope. The caller's identity_mode is still
-- accepted as p_scope (and the app passes it); the function additionally
-- reads both profiles so a stale/missing argument cannot split threads.
-- Block/report stays person-level via is_blocked_pair (unchanged).
create or replace function public.get_or_create_conversation(other uuid, p_scope text default 'public')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  a uuid; b uuid; cid uuid;
  my_mode text; other_mode text; eff_scope text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if other = me then raise exception 'cannot chat with yourself'; end if;
  if public.is_blocked_pair(me, other) then raise exception 'blocked'; end if;
  select identity_mode into my_mode from public.profiles where id = me;
  select identity_mode into other_mode from public.profiles where id = other;
  eff_scope := case when p_scope = 'anonymous' or my_mode = 'anonymous' or other_mode = 'anonymous'
                    then 'anonymous' else 'public' end;
  a := least(me, other); b := greatest(me, other);
  insert into public.conversations (user_a, user_b, scope) values (a, b, eff_scope)
    on conflict (user_a, user_b, scope) do nothing;
  select id into cid from public.conversations where user_a = a and user_b = b and scope = eff_scope;
  return cid;
end $$;

-- ================= ITEM 2: avatar visibility =================
-- SECURITY DEFINER helper: bypasses the profiles RLS inside the storage
-- policy so the share_photo check can actually see the owner's row.
-- Takes text (not uuid) so a malformed folder name can never raise a cast
-- error during policy evaluation.
create or replace function public.avatar_shared(p_owner text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id::text = p_owner and share_photo);
$$;
grant execute on function public.avatar_shared(text) to authenticated, anon;

drop policy if exists avatars_read on storage.objects;
create policy avatars_read on storage.objects
  for select using (
    bucket_id = 'avatars' and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.avatar_shared((storage.foldername(name))[1])
    ));

-- One-time backfill: users who uploaded an avatar while sharing was off
-- (default false) get sharing enabled, so their existing photo becomes
-- visible. They can still turn it off in edit-profile afterwards.
update public.profiles set share_photo = true
  where avatar_url is not null and share_photo = false;
