-- DARKLINK scale-hardening indexes (2027-01-01)
-- Additive only: CREATE INDEX IF NOT EXISTS. No data/schema/policy change.
-- Hot paths verified against app queries + live pg_indexes:
-- already present and NOT duplicated here: messages(conversation_id,created_at desc),
-- notifications(user_id,created_at desc), posts(created_at desc),
-- posts(author_id,created_at desc), post_comments(post_id,created_at),
-- follows(following_id,created_at desc), signal_envelopes(target...).

-- Chats list: RLS filters user_a=me OR user_b=me, ordered by last_message_at.
create index if not exists conversations_user_a_last_msg_idx
  on public.conversations (user_a, last_message_at desc);
create index if not exists conversations_user_b_last_msg_idx
  on public.conversations (user_b, last_message_at desc);

-- Discover: ordered by profiles.created_at desc (discover_profiles view).
create index if not exists profiles_created_at_idx
  on public.profiles (created_at desc);

-- get_following: follower_id = user ordered by created_at desc
-- (pkey follower_id+following_id cannot serve the sort).
create index if not exists follows_follower_created_idx
  on public.follows (follower_id, created_at desc);

-- list_follow_requests / badge: target_id = me ordered by created_at desc.
create index if not exists follow_requests_target_created_idx
  on public.follow_requests (target_id, created_at desc);

-- fetchMyViewedStoryIds: viewer_id = me, last 48h.
create index if not exists story_views_viewer_viewed_idx
  on public.story_views (viewer_id, viewed_at desc);

-- Likers list: post/story ordered by created_at desc.
create index if not exists post_likes_post_created_idx
  on public.post_likes (post_id, created_at desc);
create index if not exists story_likes_story_created_idx
  on public.story_likes (story_id, created_at desc);

-- Unread badge / clear-conversation notifications: user + unread only.
create index if not exists notifications_user_unread_idx
  on public.notifications (user_id, created_at desc)
  where not is_read;

-- markAllIncomingDelivered: pending delivered_at scan stays tiny.
create index if not exists messages_undelivered_idx
  on public.messages (conversation_id, created_at desc)
  where delivered_at is null;

-- My support tickets list.
create index if not exists support_tickets_user_created_idx
  on public.support_tickets (user_id, created_at desc);

-- Stories rail: active stories newest-first.
create index if not exists stories_created_idx
  on public.stories (created_at desc);
