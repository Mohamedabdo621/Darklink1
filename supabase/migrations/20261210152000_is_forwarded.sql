-- DARKLINK — item 47 (batch 2026-12-09): forwarded-message label, server half
-- 2026-12-10 — messages.is_forwarded.
-- The app already sends is_forwarded on forward (insertMessage strips it and
-- retries if the column is missing); with the column live the «مُعاد توجيهها»
-- label persists across reloads and shows on the receiver's side too.
alter table public.messages
  add column if not exists is_forwarded boolean not null default false;
