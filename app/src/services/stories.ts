import { registerSignedUrlClearer, setCapped } from '../lib/media/signedUrlCache';
import { supabase } from '../lib/supabase';
import { readLocalFileBytes } from '../lib/media/localFile';
import {
  imageContentTypeFromUri,
  imageExtensionFromUri,
} from '../lib/media/imageFormat';

import { deleteMedia, resolveMediaUrl, uploadMedia, uploadMediaWithProgress } from '../lib/media/mediaStorage';
import type { Post, PublicProfile, Story, StoryAudience } from '../lib/types';
import { loadDraft, saveDraft } from '../lib/chat/drafts';
import { bytesToBase64 } from '../lib/signal/cryptoUtils';

// ---------------- الستوري ----------------

export interface StoryGroup {
  user: PublicProfile;
  stories: Story[];
  avatar: string | null;
}

export async function fetchStories(): Promise<Story[]> {
  // سقف توسّع: أحدث ٣٠٠ ستوري نشطة (تنازلي ثم قلب للأقدم-أولًا
  // زي ما المستدعين متعودين) — من غيره كل ستوريهات المنصة
  // النشطة بتنزل لكل مستخدم مع كل فتح للرئيسية.
  const { data, error } = await supabase
    .from('stories')
    .select('*')
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(300);
  if (error) throw error;
  return ((data ?? []) as Story[]).reverse();
}

export async function createTextStory(
  myId: string,
  body: string,
  audience: StoryAudience = 'all',
  backgroundId: string = DEFAULT_STORY_BACKGROUND_ID,
  sharedPostId?: string | null,
): Promise<boolean> {
  // ستوري نصية بديلة عن كارت منشور: علامة المنشور والخلفية معًا
  // في caption، فزرار «عرض المنشور» يفضل شغال من غير رابط ظاهر
  // ومن غير ما الخلفية المختارة تضيع.
  const bgCaption = `${STORY_BG_CAPTION_PREFIX}${storyShareBackground(backgroundId).id}`;
  const caption = sharedPostId
    ? `${POST_STORY_CAPTION_PREFIX}${sharedPostId}|${bgCaption}`
    : bgCaption;
  const { error } = await supabase
    .from('stories')
    .insert({
      user_id: myId,
      type: 'text',
      audience,
      body: body.trim(),
      caption,
      shown_name: null,
      author_avatar_url: null,
    });
  return !error;
}

export async function createImageStory(
  myId: string,
  localUri: string,
  caption?: string | null,
  audience: StoryAudience = 'all',
): Promise<boolean> {
  const path = `${myId}/${Date.now()}.${imageExtensionFromUri(localUri)}`;
  // بايتات حقيقية — fetch().blob() بيرجع الملف المحلي كنص (نفس مشكلة
  // صور البوستات) فالرفع كان ممكن يحفظ نص بدل JPEG.
  const bytes = await readLocalFileBytes(localUri);
  // رفع جديد → B2 (بيرجع المسار ببادئة b2/).
  const stored = await uploadMedia('stories', path, bytes, imageContentTypeFromUri(localUri));
  if (!stored) return false;
  const { error } = await supabase
    .from('stories')
    .insert({
      user_id: myId,
      type: 'image',
      audience,
      media_path: stored,
      caption: caption?.trim() ? caption.trim() : null,
      shown_name: null,
      author_avatar_url: null,
    });
  if (error) {
    await deleteMedia('stories', stored);
    return false;
  }
  return true;
}

/** علامة كارت منشور في الستوري — بتتخزن في caption وبتتقرأ في
 *  العارض عشان زرار «عرض المنشور» يفتح المنشور نفسه، ومتظهرش كنص. */
export const POST_STORY_CAPTION_PREFIX = 'darklink-post:';

/** خلفيات كارت مشاركة المنشور في الستوري (قرار Alex 2027-01-01):
 *  المستخدم بيختار لون الخلفية قبل النشر من لوحة هادية. */
export interface StoryShareBackground {
  id: string;
  from: string;
  to: string;
  card: string;
  cardStroke: string;
  text: string;
  muted: string;
  accent: string;
}

export const DEFAULT_STORY_BACKGROUND_ID = 'gray';
export const STORY_BG_CAPTION_PREFIX = 'darklink-bg:';

export const STORY_SHARE_BACKGROUNDS: StoryShareBackground[] = [
  { id: 'gray', from: '#4b5563', to: '#1f2937', card: '#111827', cardStroke: '#374151', text: '#ffffff', muted: '#d1d5db', accent: '#e5e7eb' },
  { id: 'night', from: '#171321', to: '#07070d', card: '#1d1830', cardStroke: '#2c2440', text: '#f4f1ff', muted: '#9b93b8', accent: '#a855f7' },
  { id: 'purple', from: '#7c3aed', to: '#4c1d95', card: '#2a1650', cardStroke: '#5b21b6', text: '#ffffff', muted: '#ddd6fe', accent: '#e9d5ff' },
  { id: 'lavender', from: '#c4b5fd', to: '#8b5cf6', card: '#f5f0ff', cardStroke: '#ddd6fe', text: '#2e1065', muted: '#6d5a9e', accent: '#7c3aed' },
  { id: 'light', from: '#faf7ff', to: '#e9e4f7', card: '#ffffff', cardStroke: '#e2d9f5', text: '#241b3a', muted: '#7a6f99', accent: '#7c3aed' },
  { id: 'rose', from: '#fbcfe8', to: '#f472b6', card: '#fff5fa', cardStroke: '#fbcfe8', text: '#4a1030', muted: '#9e5a7d', accent: '#db2777' },
  { id: 'sky', from: '#bae6fd', to: '#38bdf8', card: '#f0f9ff', cardStroke: '#bae6fd', text: '#0c2d48', muted: '#4d7290', accent: '#0284c7' },
  { id: 'mint', from: '#bbf7d0', to: '#34d399', card: '#f0fdf4', cardStroke: '#bbf7d0', text: '#0b3524', muted: '#4d7a63', accent: '#059669' },
  { id: 'sand', from: '#fde68a', to: '#f59e0b', card: '#fffbeb', cardStroke: '#fde68a', text: '#453008', muted: '#8a6d2f', accent: '#d97706' },
];

export function storyShareBackground(id?: string | null): StoryShareBackground {
  return STORY_SHARE_BACKGROUNDS.find((b) => b.id === id) ?? STORY_SHARE_BACKGROUNDS[0];
}

/** آخر خلفية اختارها المستخدم (لكل حساب) — الافتراضي رمادي. */
export async function loadStoryBackground(accountId: string): Promise<string> {
  if (!accountId) return DEFAULT_STORY_BACKGROUND_ID;
  const saved = await loadDraft(accountId, 'story-background').catch(() => null);
  return STORY_SHARE_BACKGROUNDS.some((b) => b.id === saved) ? (saved as string) : DEFAULT_STORY_BACKGROUND_ID;
}

export function saveStoryBackground(accountId: string, id: string): void {
  if (accountId && STORY_SHARE_BACKGROUNDS.some((b) => b.id === id)) {
    void saveDraft(accountId, 'story-background', id);
  }
}

/** أجزاء caption المركّبة (منشور + خلفية) مفصولة بـ | — كل جزء
 *  علامة داخلية معروفة، وأي caption عادي من المستخدم مش علامة. */
function captionParts(caption?: string | null): string[] {
  return caption ? caption.split('|') : [];
}

export function storyBackgroundFromCaption(caption?: string | null): StoryShareBackground {
  const part = captionParts(caption).find((p) => p.startsWith(STORY_BG_CAPTION_PREFIX));
  return storyShareBackground(part?.slice(STORY_BG_CAPTION_PREFIX.length));
}

/** caption دي علامة خلفية داخلية صالحة؟ (ما تتعرضش كنص أبدًا) */
export function isStoryBackgroundCaption(caption?: string | null): boolean {
  return captionParts(caption).some(
    (p) =>
      p.startsWith(STORY_BG_CAPTION_PREFIX) &&
      STORY_SHARE_BACKGROUNDS.some((b) => b.id === p.slice(STORY_BG_CAPTION_PREFIX.length)),
  );
}

/** معرّف المنشور المشترك من علامة caption — UUID صالح بس، فتعليق
 *  صورة عادي بيبدأ بنفس النص ما يتحولش لزرار منشور وهمي. */
export function storyPostIdFromCaption(caption?: string | null): string | null {
  const part = captionParts(caption).find((p) => p.startsWith(POST_STORY_CAPTION_PREFIX));
  const id = part?.slice(POST_STORY_CAPTION_PREFIX.length) ?? '';
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    ? id
    : null;
}

/** ستوري مشاركة قديمة (قبل علامة caption): النص نفسه كان بيخزن
 *  «من فلان على DARKLINK: رابط المنشور» في آخره، فالرابط كان بيظهر
 *  كنص في العارض. بنشيل سطر الإسناد+الرابط من العرض بس (البيانات
 *  ما بتتلمسش) وبنرجّع معرّف المنشور عشان زرار «عرض المنشور»
 *  يشتغل عليها زي الجديدة. نص عادي من المستخدم ما بيتأثرش:
 *  لازم نمط الإسناد الكامل + رابط /post/<uuid> بتاعنا. */
export function legacySharedStoryBody(body?: string | null): {
  text: string;
  postId: string | null;
} {
  const raw = body ?? '';
  const match = raw.match(
    /\n*\s*(?:من\s+.+?\s+على|By\s+.+?\s+on)\s+DARKLINK:\s*https?:\/\/darklinkeg\.vercel\.app\/post\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*$/i,
  );
  if (!match) return { text: raw, postId: null };
  return { text: raw.slice(0, match.index).trimEnd(), postId: match[1] };
}

/** مفيش رابط ظاهر في الستوري أبدًا (قرار Alex 2027-01-01):
 *  أي URL في نص المنشور بيتمسح من الكارت، والوصول للمنشور
 *  من زرار «عرض المنشور» الداخلي بس. */
export function stripUrls(text: string): string {
  return text
    // رابط ماركداون: النص الظاهر يفضل، والرابط نفسه يتشال
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|www\.)[^)\s]+\)/gi, '$1')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\bwww\.\S+/gi, '')
    // بريد إلكتروني ورابط عارٍ بلا بروتوكول (example.com/post)
    .replace(/\b[^\s@]+@[^\s@]+\.[a-z]{2,}\b/gi, '')
    .replace(
      /\b(?:[a-z0-9-]+\.)+(?:com|net|org|io|me|app|dev|co|eg|info|site|online|link|xyz|tv|gg|ly|gl|be|to|fm|ai|so|cc|us|uk|de|fr|sa|ae|qa|kw|jo|lb|ps|ma|dz|tn|iq|ye|om|bh|sd)(?:\/\S*)?/gi,
      '',
    )
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([،,.!?؟:;])/g, '$1')
    .trim();
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  // كلمة واحدة أطول من السطر (هاشتاج/اسم طويل) تتقسم، وإلا
  // نص الكارت يطلع برّه حدوده ويتقص في الـ SVG.
  const words = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .flatMap((w) => {
      const chars = Array.from(w);
      if (chars.length <= maxChars) return [w];
      const chunks: string[] = [];
      for (let i = 0; i < chars.length; i += maxChars) {
        chunks.push(chars.slice(i, i + maxChars).join(''));
      }
      return chunks;
    });
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if (line && (line + ' ' + w).length > maxChars) {
      lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    } else {
      line = line ? line + ' ' + w : w;
    }
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    lines[maxLines - 1] = lines[maxLines - 1].replace(/…?$/, '…');
  }
  return lines;
}

/**
 * «أضف لستوري» (قرار Alex 2027-01-01): المنشور بيتنزل ستوري ككارت
 * صورة مرسوم (SVG بأسلوب DARKLINK الهادي: كاتب + نص/صورة كاملة من
 * غير قص + علامة DARKLINK) وبيترفع كوسائط ستوري عادية، والعارض
 * بيعرضه بـ expo-image وبيفتح المنشور من علامة caption.
 * مفيش مكتبة التقاط شاشة في المشروع، فالكارت بيترسم SVG نقي من
 * غير أي اعتماد جديد. أي فشل بيرجع false والمستدعي بيقع بصمت على
 * ستوري نصية زي قبل كده.
 */
export async function createPostStoryCard(
  myId: string,
  post: Post,
  audience: StoryAudience = 'all',
  onProgress?: (percent: number) => void,
  backgroundId?: string | null,
): Promise<boolean> {
  const bg = storyShareBackground(backgroundId);
  // إعادة نشر: المحتوى الحقيقي في repost_*، والغلاف ممكن يكون فاضي
  const effectiveBody = post.repost_body ?? post.body ?? '';
  const effectiveMediaType = post.repost_media_type ?? post.media_type;
  const effectiveMediaPath = post.repost_media_path ?? post.media_path;
  try {
    onProgress?.(10);
    let photoDataUri: string | null = null;
    if (effectiveMediaType === 'image' && effectiveMediaPath) {
      const url = await resolveMediaUrl('post-media', effectiveMediaPath).catch(() => null);
      if (url) {
        const res = await fetch(url).catch(() => null);
        if (res?.ok) {
          const bytes = new Uint8Array(await res.arrayBuffer());
          // صورة ضخمة ما تتضمنش base64 — الكارت نصي بس وقتها
          if (bytes.length > 0 && bytes.length <= 2_500_000) {
            const mime = /\.png(\?|$)/i.test(effectiveMediaPath)
              ? 'image/png'
              : /\.webp(\?|$)/i.test(effectiveMediaPath)
                ? 'image/webp'
                : /\.gif(\?|$)/i.test(effectiveMediaPath)
                  ? 'image/gif'
                  : 'image/jpeg';
            photoDataUri = `data:${mime};base64,${bytesToBase64(bytes)}`;
          }
        }
      }
    }

    const W = 1080;
    const H = 1920;
    const cardX = 90;
    const cardW = W - cardX * 2;
    const bodyLines = wrapLines(stripUrls(effectiveBody), photoDataUri ? 30 : 26, photoDataUri ? 5 : 9);
    const photoH = photoDataUri ? 760 : 0;
    const textBlockH = bodyLines.length * 64;
    const cardH = 190 + (photoDataUri ? photoH + 40 : 0) + (bodyLines.length ? textBlockH + 30 : 0) + 90;
    const cardY = Math.max(240, Math.round((H - cardH) / 2));
    // اسم طويل/رابط في الاسم ما يطلعش برّه الكارت ولا يظهر كرابط
    const authorRaw = stripUrls(post.shown_name || '') || 'DARKLINK';
    const authorChars = Array.from(authorRaw);
    const author = escapeXml(
      authorChars.length > 26 ? `${authorChars.slice(0, 26).join('')}…` : authorRaw,
    );
    const usernameRaw = post.username ? Array.from(post.username).slice(0, 26).join('') : '';
    const username = usernameRaw ? `@${escapeXml(usernameRaw)}` : '';
    const initial = escapeXml(Array.from(authorRaw.trim())[0] || 'D');
    let y = cardY + 110;
    const parts: string[] = [
      `<rect width="${W}" height="${H}" fill="url(#bg)"/>`,
      `<rect x="${cardX}" y="${cardY}" width="${cardW}" height="${cardH}" rx="48" fill="${bg.card}" stroke="${bg.cardStroke}" stroke-width="2"/>`,
      `<circle cx="${W - cardX - 80}" cy="${y - 28}" r="46" fill="${bg.cardStroke}"/>`,
      `<text x="${W - cardX - 80}" y="${y - 8}" font-size="44" font-weight="700" fill="${bg.accent}" text-anchor="middle" font-family="sans-serif">${initial}</text>`,
      `<text x="${W - cardX - 150}" y="${y - 34}" font-size="46" font-weight="700" fill="${bg.text}" text-anchor="end" font-family="sans-serif">${author}</text>`,
    ];
    if (username) {
      parts.push(
        `<text x="${W - cardX - 150}" y="${y + 18}" font-size="36" fill="${bg.muted}" text-anchor="end" font-family="sans-serif">${username}</text>`,
      );
    }
    y += 80;
    if (photoDataUri) {
      // الصورة كاملة جوه الكارت من غير قص (meet) على خلفية هادية
      parts.push(
        `<rect x="${cardX + 40}" y="${y}" width="${cardW - 80}" height="${photoH}" rx="28" fill="#0b0b12"/>`,
        `<image href="${photoDataUri}" x="${cardX + 40}" y="${y}" width="${cardW - 80}" height="${photoH}" preserveAspectRatio="xMidYMid meet"/>`,
      );
      y += photoH + 70;
    }
    for (const line of bodyLines) {
      parts.push(
        `<text x="${W - cardX - 50}" y="${y}" font-size="46" fill="${bg.text}" text-anchor="end" font-family="sans-serif">${escapeXml(line)}</text>`,
      );
      y += 64;
    }
    parts.push(
      `<text x="${W / 2}" y="${cardY + cardH - 44}" font-size="40" font-weight="800" letter-spacing="6" fill="${bg.accent}" text-anchor="middle" font-family="sans-serif">DARKLINK</text>`,
    );
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
      `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0" stop-color="${bg.from}"/><stop offset="1" stop-color="${bg.to}"/>` +
      `</linearGradient></defs>${parts.join('')}</svg>`;

    const bytes = new TextEncoder().encode(svg);
    const path = `${myId}/${Date.now()}-post.svg`;
    onProgress?.(40);
    const stored = await uploadMediaWithProgress('stories', path, bytes, 'image/svg+xml', {
      onProgress: (r) => onProgress?.(40 + Math.round(r * 50)),
    });
    if (!stored) return false;
    const { error } = await supabase.from('stories').insert({
      user_id: myId,
      type: 'image',
      audience,
      media_path: stored,
      caption: `${POST_STORY_CAPTION_PREFIX}${post.id}`,
      shown_name: null,
      author_avatar_url: null,
    });
    if (error) {
      await deleteMedia('stories', stored);
      return false;
    }
    onProgress?.(100);
    return true;
  } catch {
    return false;
  }
}

export async function deleteStory(story: Story): Promise<boolean> {
  // الصف الأول ويتأكد إنه اتحذف فعلاً — حذف بلا خطأ وصفر صفوف
  // (رفض صلاحية صامت) معناه الستوري لسه موجودة، فالملف ما يتمسحش
  // وإلا تفضل ستوري باقية بصورة ميتة.
  const { data, error } = await supabase
    .from('stories')
    .delete()
    .eq('id', story.id)
    .select('id');
  if (error || !data || data.length === 0) return false;
  if (story.media_path) {
    await deleteMedia('stories', story.media_path);
  }
  return true;
}

const storyUrlCache = new Map<string, { url: string; at: number }>();
registerSignedUrlClearer(() => storyUrlCache.clear());
export async function storySignedUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  const hit = storyUrlCache.get(path);
  if (hit && Date.now() - hit.at < 50 * 60 * 1000) return hit.url;
  // B2 للجديد (بادئة b2/) وSupabase للقديم — نفس الكاش.
  const url = await resolveMediaUrl('stories', path);
  if (!url) return null;
  setCapped(storyUrlCache, path, { url, at: Date.now() });
  return url;
}

// ---------------- تفاعلات الستوري: مشاهدات + قلوب + تعليقات ----------------

export interface StoryViewerRow {
  user_id: string;
  shown_name: string;
  avatar_url: string | null;
  viewed_at: string;
}

export interface StoryStats {
  views: number;
  likes: number;
  comments: number;
  viewers: StoryViewerRow[];
}

export interface StoryComment {
  id: string;
  story_id: string;
  user_id: string;
  body: string;
  created_at: string;
  shown_name: string;
  avatar_url: string | null;
  is_mine?: boolean;
}

export async function recordStoryView(storyId: string): Promise<void> {
  await supabase.rpc('record_story_view', { p_story: storyId });
}

/** معرّفات الستوريهات اللي شافها المستخدم — عشان برواز الستوري في
 *  الرئيسية يعرف المشاهَد من غير المشاهَد (لافندر / رصاصي).
 *  سياسة قراءة story_views بتسمح لصاحب المشاهدات نفسها. */
export async function fetchMyViewedStoryIds(myId: string): Promise<Set<string>> {
  const { data, error } = await supabase
    .from('story_views')
    .select('story_id')
    .eq('viewer_id', myId)
    // الستوري بتنتهي بعد يوم؛ مشاهدات آخر ٤٨ ساعة كفاية للبرواز.
    // من غيره كل مشاهدات العمر بتنزل مع كل فتح للرئيسية.
    .gte('viewed_at', new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString())
    .limit(1000);
  if (error) throw error;
  if (!data) return new Set();
  return new Set((data as { story_id: string }[]).map((r) => r.story_id));
}

export async function toggleStoryLike(
  storyId: string,
): Promise<{ liked: boolean } | null> {
  const { data, error } = await supabase.rpc('toggle_story_like', {
    p_story: storyId,
  });
  if (error || !data) return null;
  return { liked: !!(data as { liked?: boolean }).liked };
}

export async function getStoryLikeState(
  storyId: string,
): Promise<{ liked: boolean } | null> {
  const { data, error } = await supabase.rpc('get_story_like_state', {
    p_story: storyId,
  });
  if (error) throw error;
  if (!data) return null;
  return { liked: !!(data as { liked?: boolean }).liked };
}

export async function addStoryComment(storyId: string, body: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('add_story_comment', {
    p_story: storyId,
    p_body: body,
  });
  return !error && !!(data as { ok?: boolean } | null)?.ok;
}

export async function getStoryComments(storyId: string): Promise<StoryComment[]> {
  const { data, error } = await supabase.rpc('get_story_comments', {
    p_story: storyId,
  });
  if (error) throw error;
  if (!data) return [];
  return data as StoryComment[];
}

export async function getStoryStats(storyId: string): Promise<StoryStats | null> {
  const { data, error } = await supabase.rpc('get_story_stats', {
    p_story: storyId,
  });
  if (error) throw error;
  if (!data) return null;
  return data as StoryStats;
}

/** قائمة معجبي الستوري لصاحبها فقط — الخادم يرفض غير المالك. */
export async function getStoryLikers(storyId: string): Promise<string[]> {
  const { data, error } = await supabase.rpc('get_story_likers', {
    p_story: storyId,
  });
  if (error) throw error;
  return Array.isArray(data) ? (data as string[]) : [];
}
