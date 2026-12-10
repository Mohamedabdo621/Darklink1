import { registerSignedUrlClearer } from '../lib/signedUrlCache';
import { supabase } from '../lib/supabase';
import { readLocalFileBytes } from '../lib/localFile';
import { deleteMedia, resolveMediaUrl, uploadMedia, uploadMediaFile } from '../lib/mediaStorage';
import type { PublicProfile, Story } from '../lib/types';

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
): Promise<boolean> {
  const { error } = await supabase
    .from('stories')
    .insert({
      user_id: myId,
      type: 'text',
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
  onProgress?: (fraction: number) => void,
): Promise<boolean> {
  const path = `${myId}/${Date.now()}.jpg`;
  // مع onProgress: رفع الملف نفسه (createUploadTask) عشان التقدّم
  // الحقيقي؛ من غيره: المسار القديم بالبايتات.
  const stored = onProgress
    ? await uploadMediaFile('stories', path, localUri, 'image/jpeg', onProgress)
    : await (async () => {
        // بايتات حقيقية — fetch().blob() بيرجع الملف المحلي كنص (نفس مشكلة
        // صور البوستات) فالرفع كان ممكن يحفظ نص بدل JPEG.
        const bytes = await readLocalFileBytes(localUri);
        // رفع جديد → B2 (بيرجع المسار ببادئة b2/).
        return await uploadMedia('stories', path, bytes, 'image/jpeg');
      })();
  if (!stored) return false;
  const { error } = await supabase
    .from('stories')
    .insert({
      user_id: myId,
      type: 'image',
      media_path: stored,
      caption: caption?.trim() ? caption.trim() : null,
      shown_name: null,
      author_avatar_url: null,
    });
  return !error;
}

/** قصة فيديو (بند 50): حد أقصى 60 ثانية — المحرر بيقصّها،
 *  والخادم بيرفض الأطول كخط دفاع أخير. */
export async function createVideoStory(
  myId: string,
  localUri: string,
  caption?: string | null,
  onProgress?: (fraction: number) => void,
): Promise<boolean> {
  const path = `${myId}/${Date.now()}.mp4`;
  const stored = await uploadMediaFile(
    'stories',
    path,
    localUri,
    'video/mp4',
    onProgress,
  );
  if (!stored) return false;
  const { error } = await supabase.from('stories').insert({
    user_id: myId,
    type: 'video',
    media_path: stored,
    caption: caption?.trim() ? caption.trim() : null,
    shown_name: null,
    author_avatar_url: null,
  });
  return !error;
}

// ---------------- خصوصية الستوري (بند 8) ----------------

export type StoryAudience = 'all' | 'friends' | 'except' | 'only';

export interface StoryAudienceSettings {
  audience: StoryAudience;
  except: string[];
  only: string[];
}

/** قراءة إعدادات جمهور الستوري من الملف — الافتراضي 'all'
 *  (= سلوك النهاردة). الأعمدة بتيجي من هجرة الوكيل A؛ لو لسه
 *  مش موجودة بنرجع الافتراضي بصمت. */
export async function getStoryAudience(
  myId: string,
): Promise<StoryAudienceSettings> {
  const fallback: StoryAudienceSettings = { audience: 'all', except: [], only: [] };
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('story_audience, story_audience_except, story_audience_only')
      .eq('id', myId)
      .maybeSingle();
    if (error || !data) return fallback;
    const row = data as {
      story_audience?: string | null;
      story_audience_except?: string[] | null;
      story_audience_only?: string[] | null;
    };
    const a = row.story_audience;
    return {
      audience:
        a === 'friends' || a === 'except' || a === 'only' ? a : 'all',
      except: row.story_audience_except ?? [],
      only: row.story_audience_only ?? [],
    };
  } catch {
    return fallback;
  }
}

/** حفظ إعدادات جمهور الستوري. القراءة نفسها بتمرّ من RLS
 *  (can_view_story عند الوكيل A) — مفيش فلترة من العميل. */
export async function setStoryAudience(
  myId: string,
  settings: StoryAudienceSettings,
): Promise<boolean> {
  try {
    const { error } = await supabase
      .from('profiles')
      .update({
        story_audience: settings.audience,
        story_audience_except: settings.except,
        story_audience_only: settings.only,
      })
      .eq('id', myId);
    return !error;
  } catch {
    return false;
  }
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
