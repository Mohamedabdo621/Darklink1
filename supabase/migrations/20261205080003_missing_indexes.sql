-- ============================================================
-- DARKLINK — Phase 2 backend: missing indexes from Phase 0 §8.2 (2026-12-05)
--   * conversations.user_b — the inbox query filters
--     user_a = X OR user_b = X; the unique (user_a, user_b, scope)
--     key only serves user_a, so user_b was a sequential scan.
--   * profile_visits.profile_id — the "who visited my profile"
--     page filters by profile_id; the PK starts with visitor_id
--     and does not serve it.
-- Both tables are tiny today (conversations 10 rows, profile_visits
-- 26 rows at audit time) — plain CREATE INDEX is instant; no
-- CONCURRENTLY needed (and it cannot run inside a migration
-- transaction anyway).
--
-- Prerequisite (verified 2026-12-05): fresh backup at
--   ~/workspace/goals/darklink-social-app/hidden_files/weekly-backups/2026-12-05/
--   (44 tables, 1,257 rows, 38 storage objects).
-- Rollback: drop index if exists conversations_user_b_idx;
--   drop index if exists profile_visits_profile_id_idx;
-- ============================================================

create index if not exists conversations_user_b_idx
    on public.conversations (user_b);

create index if not exists profile_visits_profile_id_idx
    on public.profile_visits (profile_id);
