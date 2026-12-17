import * as ImagePicker from 'expo-image-picker';
import { registerSignedUrlClearer } from '../lib/signedUrlCache';
import { supabase } from '../lib/supabase';
import { compressImage } from '../lib/compressImage';
import { readLocalFileBytes } from '../lib/localFile';
import { uniqueFileName } from '../lib/uniqueId';
import {
  deleteMedia,
  resolveMediaUrl,
  uploadMedia,
  uploadMediaWithProgress,
} from '../lib/mediaStorage';
import type { FollowRequest, FollowUser, Post, PostComment } from '../lib/types';

export type TimelineFilter = 'all' | 'friends' | 'saved' | 'mine' | 'tag' | 'foryou';

// منع الطلبات المكررة: نفس الصفحة المطلوبة مرتين في نفس اللحظة
// (تركيب + تركيز + سحب سريع) بترجع نفس الوعد بدل طلبين على الشبكة.
const timelineInFlight = new Map<string, Promise<{ posts: Post[]; error: boolean }>>();

/** جلب التايم لاين مع تمييز الفشل عن الفراغ — الشاشة تعرض خطأ +
 *  إعادة محاولة بدل «مفيش منشورات» كذبًا لما الشبكة تقع. */
export function fetchTimelineResult(
  before?: string,
  filter: TimelineFilter = 'all',
  tag?: string | null,
): Promise<{ posts: Post[]; error: boolean }> {
  const key = `${filter}|${before ?? ''}|${tag ?? ''}`;
  const hit = timelineInFlight.get(key);
  if (hit) return hit;
  const req = (async (): Promise<{ posts: Post[]; error: boolean }> => {
    const { data, error } = await supabase.rpc('get_timeline', {
      p_before: before ?? null,
      p_limit: 20,
      p_filter: filter,
      p_tag: tag ?? null,
    });
    if (error) return { posts: [], error: true };
    return { posts: (data ?? []) as Post[], error: false };
  })().finally(() => {
    timelineInFlight.delete(key);
  });
  timelineInFlight.set(key, req);
  return req;
}

export async function fetchTimeline(
  before?: string,
  filter: TimelineFilter = 'all',
  tag?: string | null,
): Promise<Post[]> {
  return (await fetchTimelineResult(before, filter, tag)).posts;
}

/** بوست واحد برقمه بنفس شكل صف get_timeline — لصفحة التفاصيل لما
 *  البوست مش في التايم لاين بتاع المستخدم (زي البوست الأصلي من
 *  إعادة نشر). بترجع null لو البوست اتحذف أو مخفي أو محظور. */
export async function fetchPost(postId: string): Promise<Post | null> {
  const { data, error } = await supabase.rpc('get_post', {
    p_post: postId,
  });
  if (error || !data) return null;
  return data as Post;
}

/** منشورات مستخدم معين لبروفايله — لا توجد دالة خادم بفلتر كاتب،
 *  فبنصفح التايم لاين العام (نفس بيانات get_timeline بخصوصيتها وحظرها)
 *  ونفلتر الكاتب محلياً. سقف الصفحات يحمي من تصفح لا نهائي؛ الحل
 *  الجذري لاحقاً دالة خادم مجمعة بفلتر كاتب (قرار Supabase منفصل). */
export async function fetchUserPosts(userId: string): Promise<Post[]> {
  const mine: Post[] = [];
  const seen = new Set<string>();
  let before: string | undefined;
  for (let page = 0; page < 15; page++) {
    const rows = await fetchTimeline(before, 'all');
    if (!rows.length) break;
    for (const r of rows) {
      if (r.author_id === userId && !seen.has(r.id)) {
        seen.add(r.id);
        mine.push(r);
      }
    }
    if (rows.length < 20) break;
    before = rows[rows.length - 1].created_at;
  }
  return mine;
}

export interface PollDraft {
  question: string;
  options: string[];
}

export async function createPost(
  body: string,
  mediaUri?: string | null,
  mediaType?: 'image' | 'video' | 'voice' | null,
  voiceDuration?: number | null,
  poll?: PollDraft | null,
  repostOf?: string | null,
  /** مجلد الوسائط — معرّف الكاتب */
  folderId?: string,
  /** نسبة رفع الوسائط 0..1 — لو اتبعتت الرفع بيبقى بـ XHR مع تقدم حي */
  onUploadProgress?: (ratio: number) => void,
): Promise<{ ok: boolean; id?: string; reason?: string }> {
  const { data: session } = await supabase.auth.getSession();
  const uid = session.session?.user.id;
  if (!uid) return { ok: false, reason: 'not_authenticated' };
  let mediaPath: string | null = null;
  if (mediaUri) {
    try {
      // الصور بس بتتضغط (أطول ضلع 1080 @ 80%) — الفيديو والصوت بيترفعوا زي ما هم.
      // الـ URI المضغوط JPEG فالامتداد بيبقى jpg والـ contentType بيبقى image/jpeg.
      const uploadUri =
        mediaType === 'image'
          ? await compressImage(mediaUri, { maxSide: 1080, quality: 0.8 })
          : mediaUri;
      // بايتات حقيقية من الملف — fetch().blob() بيرجع الملف المحلي
      // كنص (text/plain) فالرفع كان بيحفظ نص بدل الصورة.
      const bytes = await readLocalFileBytes(uploadUri);
      const ext = uploadUri.split('.').pop()?.split('?')[0] ?? 'jpg';
      const rawPath = `${folderId ?? uid}/${uniqueFileName(ext)}`;
      const contentType =
        mediaType === 'video' ? 'video/mp4' : mediaType === 'voice' ? 'audio/mp4' : 'image/jpeg';
      // رفع جديد → B2 (بيرجع المسار ببادئة b2/) — الملفات القديمة
      // بتفضل في Supabase وبتشتغل زي ما هي.
      const stored = onUploadProgress
        ? await uploadMediaWithProgress('post-media', rawPath, bytes, contentType, {
            onProgress: onUploadProgress,
          })
        : await uploadMedia('post-media', rawPath, bytes, contentType);
      if (!stored) return { ok: false, reason: 'upload_failed' };
      mediaPath = stored;
    } catch {
      return { ok: false, reason: 'upload_failed' };
    }
  }
  const pollJson =
    poll && poll.options.length >= 2
      ? { question: poll.question, options: poll.options.map((text) => ({ text })) }
      : null;
  const baseArgs = {
    p_body: body,
    p_media_path: mediaPath,
    p_media_type: mediaType ?? null,
    p_voice_duration: voiceDuration ?? null,
    p_poll: pollJson,
    p_repost_of: repostOf ?? null,
  };
  // نطاق الهوية دائمًا 'public'. لو الـ RPC لسه بالشكل القديم
  // (PGRST202) بنعيد المحاولة من غيره عشان النشر ميفشلش.
  let { data, error } = await supabase.rpc('create_post', {
    ...baseArgs,
    p_scope: 'public',
  });
  if (
    error &&
    (error.code === 'PGRST202' || error.message.includes('Could not find the function'))
  ) {
    ({ data, error } = await supabase.rpc('create_post', baseArgs));
  }
  if (error) {
    // الرفع نجح بس إنشاء البوست فشل — امسح الملف من التخزين عشان
    // ميبقاش يتيم (القاعدة مش هتشاور عليه أبدًا).
    if (mediaPath) {
      await deleteMedia('post-media', mediaPath);
    }
    return { ok: false, reason: 'error' };
  }
  const result = data as { ok: boolean; id?: string; reason?: string };
  if (!result.ok && mediaPath) {
    await deleteMedia('post-media', mediaPath);
  }
  return result;
}

export async function pickPostImage(): Promise<string | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return null;
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 0.7,
  });
  if (res.canceled || !res.assets[0]) return null;
  return res.assets[0].uri;
}

const postMediaSignedCache = new Map<string, { url: string; at: number }>();
registerSignedUrlClearer(() => postMediaSignedCache.clear());

/** رابط موقّع لعرض وسائط البوست — يُخزّن مؤقتًا 50 دقيقة (نفس نمط
 *  avatarSignedUrl): من غيره كل تركيب لـ PostCard كان بيوقّع رابط
 *  جديد، فكاش expo-image (المفتاح = الرابط نفسه) مكانش بيلقط أبدًا
 *  والصور كانت بتتنزّل من الأول مع كل مشاهدة. */
export async function postMediaUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('http')) return path;
  const hit = postMediaSignedCache.get(path);
  if (hit && Date.now() - hit.at < 50 * 60 * 1000) return hit.url;
  // B2 للجديد (بادئة b2/) وSupabase للقديم — نفس الكاش.
  const url = await resolveMediaUrl('post-media', path);
  if (!url) return null;
  postMediaSignedCache.set(path, { url, at: Date.now() });
  return url;
}

export async function togglePostLike(
  postId: string,
): Promise<{ ok: boolean; liked?: boolean; likes?: number }> {
  const { data, error } = await supabase.rpc('toggle_post_like', {
    p_post: postId,
  });
  if (error) return { ok: false };
  return data as { ok: boolean; liked?: boolean; likes?: number };
}

export async function fetchPostComments(postId: string): Promise<PostComment[]> {
  const { data, error } = await supabase.rpc('get_post_comments', {
    p_post: postId,
  });
  if (error || !data) return [];
  return data as PostComment[];
}

export async function addPostComment(
  postId: string,
  body: string,
): Promise<{ ok: boolean; id?: string; reason?: string }> {
  const { data, error } = await supabase.rpc('add_post_comment', {
    p_post: postId,
    p_body: body,
  });
  if (error) return { ok: false, reason: 'error' };
  return data as { ok: boolean; id?: string; reason?: string };
}

export async function deletePost(postId: string): Promise<boolean> {
  const { error } = await supabase.rpc('delete_post', { p_post: postId });
  return !error;
}

export async function editPost(
  postId: string,
  body: string,
): Promise<{ ok: boolean; reason?: string }> {
  const { data, error } = await supabase.rpc('edit_post', {
    p_post: postId,
    p_body: body,
  });
  if (error) return { ok: false, reason: 'error' };
  return data as { ok: boolean };
}

export async function togglePinPost(
  postId: string,
): Promise<{ ok: boolean; pinned?: boolean }> {
  const { data, error } = await supabase.rpc('toggle_pin_post', { p_post: postId });
  if (error) return { ok: false };
  return data as { ok: boolean; pinned?: boolean };
}

export async function toggleSavePost(
  postId: string,
): Promise<{ ok: boolean; saved?: boolean }> {
  const { data, error } = await supabase.rpc('toggle_save_post', { p_post: postId });
  if (error) return { ok: false };
  return data as { ok: boolean; saved?: boolean };
}

export async function votePoll(
  postId: string,
  option: number,
): Promise<{ ok: boolean; votes?: number[]; my_vote?: number }> {
  const { data, error } = await supabase.rpc('vote_poll', {
    p_post: postId,
    p_option: option,
  });
  if (error) return { ok: false };
  return data as { ok: boolean; votes?: number[]; my_vote?: number };
}

/** متابعة/إلغاء متابعة. الحساب الخاص: أول ضغطة بتبعت طلب متابعة
 *  (requested=true وfollowing=false)، وضغطة تانية بتلغي الطلب. */
export async function toggleFollow(
  userId: string,
): Promise<{ ok: boolean; following?: boolean; requested?: boolean }> {
  const { data, error } = await supabase.rpc('toggle_follow', { p_user: userId });
  if (error) return { ok: false };
  return data as { ok: boolean; following?: boolean; requested?: boolean };
}

/** طلبات المتابعة الواردة ليّ (للحساب الخاص) */
export async function fetchFollowRequests(): Promise<FollowRequest[]> {
  const { data, error } = await supabase.rpc('list_follow_requests');
  if (error || !data) return [];
  return data as FollowRequest[];
}

/** قبول/رفض طلب متابعة وارد */
export async function decideFollowRequest(
  requesterId: string,
  accept: boolean,
): Promise<boolean> {
  const { data, error } = await supabase.rpc('decide_follow_request', {
    p_requester: requesterId,
    p_accept: accept,
  });
  if (error) return false;
  return (data as { ok?: boolean } | null)?.ok ?? true;
}

export async function toggleRepost(
  postId: string,
): Promise<{ ok: boolean; reposted?: boolean; reposts_count?: number }> {
  const { data, error } = await supabase.rpc('toggle_repost', {
    p_post: postId,
  });
  if (error) return { ok: false };
  return data as { ok: boolean; reposted?: boolean; reposts_count?: number };
}

/** قائمة المتابعين لمستخدم — بترجع من RPC ‏get_followers */
export async function fetchFollowers(userId: string): Promise<FollowUser[]> {
  const { data, error } = await supabase.rpc('get_followers', {
    p_user: userId,
  });
  if (error || !data) return [];
  return data as FollowUser[];
}

/** قائمة اللي بيتابعهم مستخدم — بترجع من RPC ‏get_following */
export async function fetchFollowing(userId: string): Promise<FollowUser[]> {
  const { data, error } = await supabase.rpc('get_following', {
    p_user: userId,
  });
  if (error || !data) return [];
  return data as FollowUser[];
}

export async function findByUsername(
  username: string,
): Promise<{ id: string; shown_name: string; username: string | null; public_code?: string | null } | null> {
  const { data, error } = await supabase.rpc('find_by_username', {
    p_username: username,
  });
  if (error || !data) return null;
  return data as { id: string; shown_name: string; username: string | null; public_code?: string | null };
}

export async function reportPost(
  postId: string,
  reason = '',
): Promise<{ ok: boolean; reports?: number }> {
  const { data, error } = await supabase.rpc('report_post', {
    p_post: postId,
    p_reason: reason,
  });
  if (error) return { ok: false };
  return data as { ok: boolean; reports?: number };
}
