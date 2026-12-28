import { registerSignedUrlClearer, setCapped } from '../lib/signedUrlCache';
import { supabase } from '../lib/supabase';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, resolveMediaUrl, uploadMedia } from '../lib/mediaStorage';
import type { PublicProfile, Story, StoryAudience } from '../lib/types';
import { VIDEO_ENABLED } from '../lib/featureFlags';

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
  if (error) throw error;
  return (data ?? []) as Story[];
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
  // الفيديو متوقف مؤقتًا (featureFlags): لا ستوري فيديو من أي مسار
  if (!VIDEO_ENABLED) return false;
  const path = `${myId}/${Date.now()}.mp4`;
  const bytes = await readLocalFileBytes(localUri);
  const stored = await uploadMedia('stories', path, bytes, 'video/mp4');
  if (!stored) return false;
  const { error } = await supabase.from('stories').insert({
    user_id: myId,
    type: 'video',
    audience,
    media_path: stored,
    caption: caption?.trim() ? caption.trim() : null,
    duration_sec: durationSec ?? null,
    shown_name: null,
    author_avatar_url: null,
  });
  if (error) {
    await deleteMedia('stories', stored);
    return false;
  }
  return true;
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
    .eq('viewer_id', myId);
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
