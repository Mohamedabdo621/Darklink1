-- DARKLINK — item 45 (batch 2026-12-09): duplicate push notifications
-- 2026-12-10 — one-time cleanup: delete Alex's older push tokens, keep only
-- the NEWEST one (by updated_at). Idempotent: re-running keeps exactly one.
-- Alex user id 42bcb91c-8b45-4212-a9a1-d9732c9754cd.
-- Verified live before applying: 7 tokens; newest updated 2026-12-10
-- 12:02:54 UTC (tail 0u3Vp6y]). The permanent fix (registerPushToken
-- deletes the user's other tokens on register) is the app half (agent G).
delete from public.push_tokens
 where user_id = '42bcb91c-8b45-4212-a9a1-d9732c9754cd'
   and updated_at < (
     select max(updated_at)
       from public.push_tokens
      where user_id = '42bcb91c-8b45-4212-a9a1-d9732c9754cd'
   );
