-- DARKLINK — video message thumbnails (2026-11-29)
-- New videos store the first-frame JPG path (chat-media bucket) in
-- messages.thumbnail_path so the bubble can show a preview instead of
-- the dark placeholder tile. Nullable: old videos keep the tile.
alter table public.messages
  add column if not exists thumbnail_path text;
