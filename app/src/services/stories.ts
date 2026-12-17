import { registerSignedUrlClearer } from '../lib/signedUrlCache';
import { supabase } from '../lib/supabase';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, resolveMediaUrl, uploadMedia } from '../lib/mediaStorage';
import { compressImage } from '../lib/compressImage';
import { sanitizeJpegBytes } from './profile';
import { shownNameOf } from '../lib/types';
import { uniqueFileName } from '../lib/uniqueId';
import type { PublicProfile, Story, StoryAudience } from '../lib/types';

/** لقطة الكاتب المجمّدة وقت النشر (الاسم + مسار الأفاتار الحالي) —
 *  العرض بيقدّمها على الحلّ الحي، فمن غيرها القصة بتظهر بحرف/اسم
 *  قديم لو الملف اتغيّر أو الحلّ الحي فشل. بتحترم إعدادات المشاركة:
 *  الاسم حسب share_info والصورة حسب share_photo (زي الخادم بالظبط).
 *  فشل الجلب = لقطة فاضية والسلوك القديم (حلّ حي) بيكمل. */
async function authorSnapshot(
  myId: string,
): Promise<{ shown_name: string | null; author_avatar_url: string | null }> {
  try {
    const { data } = await supabase
      .from('profiles')
      .select('display_name, anonymous_alias, share_info, share_photo, avatar_url')
      .eq('id', myId)
      .single();
    if (!data) return { shown_name: null, author_avatar_url: null };
    const p = data as {
      display_name: string | null;
      anonymous_alias: string;
      share_info: boolean;
      share_photo: boolean;
      avatar_url: string | null;
    };
    return {
      shown_name: shownNameOf(p),
      author_avatar_url: p.share_photo ? p.avatar_url : null,
    };
  } catch {
    return { shown_name: null, author_avatar_url: null };
  }
}

// ---------------- الستوري ----------------

export interface StoryGroup {
  user: PublicProfile;
  stories: Story[];
  avatar: string | null;
}

export async function fetchStories(): Promise<Story[]> {
  const { data, error } = await supabase
    .from('stories')
    .select('*')
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: true });
  if (error) return [];
  return (data ?? []) as Story[];
}

export async function createTextStory(
  myId: string,
  body: string,
  audience: StoryAudience = 'all',
): Promise<boolean> {
  const snap = await authorSnapshot(myId);
  const { error } = await supabase
    .from('stories')
    .insert({
      user_id: myId,
      type: 'text',
      audience,
      body: body.trim(),
      ...snap,
    });
  return !error;
}

export async function createImageStory(
  myId: string,
  localUri: string,
  caption?: string | null,
  audience: StoryAudience = 'all',
): Promise<boolean> {
  // ضغط/إعادة ترميز (بيشيل EXIF) + تحقق JPEG وحجم قبل الرفع —
  // من غيره صورة أصلية ضخمة أو ملف تالف/متنكّر كان بيترفع زي ما هو.
  const uri = await compressImage(localUri, { maxSide: 1080, quality: 0.8 });
  // بايتات حقيقية — fetch().blob() بيرجع الملف المحلي كنص (نفس مشكلة
  // صور البوستات) فالرفع كان ممكن يحفظ نص بدل JPEG.
  const raw = await readLocalFileBytes(uri);
  const bytes = sanitizeJpegBytes(raw, 5 * 1024 * 1024);
  if (!bytes) return false;
  const path = `${myId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  // رفع جديد → B2 (بيرجع المسار ببادئة b2/).
  const stored = await uploadMedia('stories', path, bytes, 'image/jpeg');
  if (!stored) return false;
  const snap = await authorSnapshot(myId);
  const { error } = await supabase
    .from('stories')
    .insert({
      user_id: myId,
      type: 'image',
      audience,
      media_path: stored,
      caption: caption?.trim() ? caption.trim() : null,
      ...snap,
    });
  if (error) {
    await deleteMedia('stories', stored);
    return false;
  }
  return true;
}

/** ستوري فيديو (١٠–٦٠ ثانية، مقصوص ومضغوط على الجهاز قبل الرفع).
 *  يحتاج هجرة story_video (نوع video + duration_sec) — قبلها الإدراج
 *  هيفشل من قيد النوع، فبنمسح الملف المرفوع بدل ما يبقى يتيم. */
export async function createVideoStory(
  myId: string,
  localUri: string,
  caption?: string | null,
  durationSec?: number,
  audience: StoryAudience = 'all',
): Promise<boolean> {
  const path = `${myId}/${uniqueFileName('mp4')}`;
  const bytes = await readLocalFileBytes(localUri);
  const stored = await uploadMedia('stories', path, bytes, 'video/mp4');
  if (!stored) return false;
  const snap = await authorSnapshot(myId);
  const { error } = await supabase.from('stories').insert({
    user_id: myId,
    type: 'video',
    audience,
    media_path: stored,
    caption: caption?.trim() ? caption.trim() : null,
    duration_sec: durationSec ?? null,
    ...snap,
  });
  if (error) {
    await deleteMedia('stories', stored);
    return false;
  }
  return true;
}

export async function deleteStory(story: Story): Promise<boolean> {
  const { error } = await supabase.from('stories').delete().eq('id', story.id);
  if (story.media_path) {
    await deleteMedia('stories', story.media_path);
  }
  return !error;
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
  storyUrlCache.set(path, { url, at: Date.now() });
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
    .eq('viewer_id', myId);
  if (error || !data) return new Set();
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
  if (error || !data) return null;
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
  if (error || !data) return [];
  return data as StoryComment[];
}

export async function getStoryStats(storyId: string): Promise<StoryStats | null> {
  const { data, error } = await supabase.rpc('get_story_stats', {
    p_story: storyId,
  });
  if (error || !data) return null;
  return data as StoryStats;
}
