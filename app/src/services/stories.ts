import { registerSignedUrlClearer, setCapped } from '../lib/signedUrlCache';
import { supabase } from '../lib/supabase';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, resolveMediaUrl, uploadMedia, uploadMediaWithProgress } from '../lib/mediaStorage';
import type { Post, PublicProfile, Story, StoryAudience } from '../lib/types';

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
): Promise<boolean> {
  const { error } = await supabase
    .from('stories')
    .insert({
      user_id: myId,
      type: 'text',
      audience,
      body: body.trim(),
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
  const path = `${myId}/${Date.now()}.jpg`;
  // بايتات حقيقية — fetch().blob() بيرجع الملف المحلي كنص (نفس مشكلة
  // صور البوستات) فالرفع كان ممكن يحفظ نص بدل JPEG.
  const bytes = await readLocalFileBytes(localUri);
  // رفع جديد → B2 (بيرجع المسار ببادئة b2/).
  const stored = await uploadMedia('stories', path, bytes, 'image/jpeg');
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

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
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

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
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
): Promise<boolean> {
  try {
    onProgress?.(10);
    let photoDataUri: string | null = null;
    if (post.media_type === 'image' && post.media_path) {
      const url = await resolveMediaUrl('post-media', post.media_path).catch(() => null);
      if (url) {
        const res = await fetch(url).catch(() => null);
        if (res?.ok) {
          const bytes = new Uint8Array(await res.arrayBuffer());
          // صورة ضخمة ما تتضمنش base64 — الكارت نصي بس وقتها
          if (bytes.length > 0 && bytes.length <= 2_500_000) {
            const mime = /\.png(\?|$)/i.test(post.media_path) ? 'image/png' : 'image/jpeg';
            photoDataUri = `data:${mime};base64,${bytesToBase64(bytes)}`;
          }
        }
      }
    }

    const W = 1080;
    const H = 1920;
    const cardX = 90;
    const cardW = W - cardX * 2;
    const bodyLines = wrapLines(post.body ?? '', photoDataUri ? 30 : 26, photoDataUri ? 5 : 9);
    const photoH = photoDataUri ? 760 : 0;
    const textBlockH = bodyLines.length * 64;
    const cardH = 190 + (photoDataUri ? photoH + 40 : 0) + (bodyLines.length ? textBlockH + 30 : 0) + 90;
    const cardY = Math.max(240, Math.round((H - cardH) / 2));
    const author = escapeXml(post.shown_name || 'DARKLINK');
    const username = post.username ? `@${escapeXml(post.username)}` : '';
    const initial = escapeXml((post.shown_name || 'D').trim().charAt(0) || 'D');
    let y = cardY + 110;
    const parts: string[] = [
      `<rect width="${W}" height="${H}" fill="url(#bg)"/>`,
      `<rect x="${cardX}" y="${cardY}" width="${cardW}" height="${cardH}" rx="48" fill="#171321" stroke="#2c2440" stroke-width="2"/>`,
      `<circle cx="${W - cardX - 80}" cy="${y - 28}" r="46" fill="#2c2440"/>`,
      `<text x="${W - cardX - 80}" y="${y - 8}" font-size="44" font-weight="700" fill="#c4b5fd" text-anchor="middle" font-family="sans-serif">${initial}</text>`,
      `<text x="${W - cardX - 150}" y="${y - 34}" font-size="46" font-weight="700" fill="#f4f1ff" text-anchor="end" font-family="sans-serif">${author}</text>`,
    ];
    if (username) {
      parts.push(
        `<text x="${W - cardX - 150}" y="${y + 18}" font-size="36" fill="#9b93b8" text-anchor="end" font-family="sans-serif">${username}</text>`,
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
        `<text x="${W - cardX - 50}" y="${y}" font-size="46" fill="#e9e4f7" text-anchor="end" font-family="sans-serif">${escapeXml(line)}</text>`,
      );
      y += 64;
    }
    parts.push(
      `<text x="${W / 2}" y="${cardY + cardH - 44}" font-size="40" font-weight="800" letter-spacing="6" fill="#a855f7" text-anchor="middle" font-family="sans-serif">DARKLINK</text>`,
    );
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
      `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0" stop-color="#12101c"/><stop offset="1" stop-color="#07070d"/>` +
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
): Promise<{ liked: boolean; likes: number } | null> {
  const { data, error } = await supabase.rpc('toggle_story_like', {
    p_story: storyId,
  });
  if (error || !data) return null;
  return data as { liked: boolean; likes: number };
}

export async function getStoryLikeState(
  storyId: string,
): Promise<{ liked: boolean; likes: number } | null> {
  const { data, error } = await supabase.rpc('get_story_like_state', {
    p_story: storyId,
  });
  if (error) throw error;
  if (!data) return null;
  return data as { liked: boolean; likes: number };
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
