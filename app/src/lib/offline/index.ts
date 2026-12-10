// DARKLINK — وضع عدم الاتصال (item 54): قاعدة SQLite المحلية +
// كاش الرسايل والبوستات + كشف الاتصال + لافتة عدم الاتصال.
export { getOfflineDb } from './db';
export {
  MAX_CACHED_MESSAGES_PER_CHAT,
  cacheMessages,
  loadCachedMessages,
} from './messageCache';
export { MAX_CACHED_POSTS, cachePosts, loadCachedPosts } from './postCache';
export { fetchOnline, useOnlineStatus } from './connectivity';
