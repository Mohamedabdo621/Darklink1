// نظام الروابط الموحد: كل روابط المشاركة من مكان واحد.
// الرابط العام يفتح صفحة الموقع (معاينة + تحميل)، وصفحة الموقع
// تودي للتطبيق بـ darklink:// لو متثبت.
export const SITE_URL = 'https://darklinkeg.vercel.app';
export const APP_SCHEME = 'darklink';

const enc = (v: string) => encodeURIComponent(String(v).trim());

export const postLink = (postId: string) => `${SITE_URL}/post/${enc(postId)}`;
export const profileLink = (publicCode: string) => `${SITE_URL}/u/${enc(publicCode)}`;
export const inviteLink = (publicCode: string) => `${SITE_URL}/r/${enc(publicCode)}`;
export const storyLink = (userId: string, storyId?: string) =>
  `${SITE_URL}/story/${enc(userId)}${storyId ? `?s=${enc(storyId)}` : ''}`;

export const postDeepLink = (postId: string) => `${APP_SCHEME}://post/${enc(postId)}`;
export const profileDeepLink = (publicCode: string) => `${APP_SCHEME}://user/${enc(publicCode)}`;
export const inviteDeepLink = (publicCode: string) =>
  `${APP_SCHEME}://register?ref=${enc(publicCode)}`;
export const storyDeepLink = (userId: string, storyId?: string) =>
  `${APP_SCHEME}://story-viewer?userId=${enc(userId)}${storyId ? `&storyId=${enc(storyId)}` : ''}`;

export type ParsedLink =
  | { kind: 'post'; id: string }
  | { kind: 'profile'; code: string }
  | { kind: 'invite'; code: string }
  | { kind: 'story'; userId: string; storyId?: string }
  | null;

// يفهم الرابط العام ورابط التطبيق معًا، ويرجع null لأي حاجة غريبة.
export function parseDarklinkUrl(raw: string): ParsedLink {
  try {
    const url = new URL(raw.trim());
    const isSite = url.hostname === 'darklinkeg.vercel.app';
    const isApp = url.protocol === `${APP_SCHEME}:`;
    if (!isSite && !isApp) return null;
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const head = isApp && url.hostname ? url.hostname : parts[0];
    const rest = isApp && url.hostname ? parts : parts.slice(1);
    if (head === 'post' && rest[0]) return { kind: 'post', id: rest[0] };
    if ((head === 'u' || head === 'user') && rest[0]) return { kind: 'profile', code: rest[0] };
    if (head === 'r' && rest[0]) return { kind: 'invite', code: rest[0] };
    if (head === 'register') {
      const ref = url.searchParams.get('ref');
      return ref ? { kind: 'invite', code: ref } : null;
    }
    if (head === 'story' && rest[0])
      return { kind: 'story', userId: rest[0], storyId: url.searchParams.get('s') ?? undefined };
    if (head === 'story-viewer') {
      const userId = url.searchParams.get('userId');
      return userId
        ? { kind: 'story', userId, storyId: url.searchParams.get('storyId') ?? undefined }
        : null;
    }
    return null;
  } catch {
    return null;
  }
}
