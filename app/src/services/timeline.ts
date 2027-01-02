import * as ImagePicker from 'expo-image-picker';
import { registerSignedUrlClearer, setCapped } from '../lib/media/signedUrlCache';
import { supabase } from '../lib/supabase';
import { compressImage } from '../lib/media/compressImage';
import { IMAGE_SIZES } from '../lib/media/imageSizes';
import {
  imageContentTypeFromUri,
  imageExtensionFromUri,
} from '../lib/media/imageFormat';
import { readLocalFileBytes } from '../lib/media/localFile';
import {
  deleteMedia,
  resolveMediaUrl,
  uploadMedia,
  uploadMediaWithProgress,
} from '../lib/media/mediaStorage';
import type { FollowRequest, FollowUser, Post, PostComment } from '../lib/types';
import {
  enqueueSocialAction,
  isNetworkError,
  isOfflineNow,
} from '../lib/system/offlineQueue';
import {
  parsePost,
  parsePosts,
  parseToggleResult,
} from '../lib/system/schemas';

/** سياق الأوفلاين الاختياري: الحالة المطلوبة واللي قبل الضغطة.
 *  من غيره السلوك القديم زي ما هو بالظبط. */
export interface OfflineToggleCtx {
  desired: boolean;
  baseline: boolean;
}

async function queueIfOffline(
  kind: 'like' | 'save' | 'repost' | 'follow',
  target: string,
  ctx?: OfflineToggleCtx,
): Promise<boolean> {
  if (!ctx) return false;
  if (!(await isOfflineNow())) return false;
  return enqueueSocialAction(kind, target, ctx.desired, ctx.baseline);
}

async function queueOnNetworkError(
  kind: 'like' | 'save' | 'repost' | 'follow',
  target: string,
  ctx: OfflineToggleCtx | undefined,
  message: string,
): Promise<boolean> {
  if (!ctx || !isNetworkError(message)) return false;
  return enqueueSocialAction(kind, target, ctx.desired, ctx.baseline);
}

export type TimelineFilter = 'all' | 'friends' | 'saved' | 'mine' | 'tag' | 'foryou';

export async function fetchTimeline(
  before?: string,
  filter: TimelineFilter = 'all',
  tag?: string | null,
): Promise<Post[]> {
  const { data, error } = await supabase.rpc('get_timeline', {
    p_before: before ?? null,
    p_limit: 20,
    p_filter: filter,
    p_tag: tag ?? null,
  });
  if (error) throw error;
  if (!data) return [];
  return parsePosts(data);
}

/** بوست واحد برقمه بنفس شكل صف get_timeline — لصفحة التفاصيل لما
 *  البوست مش في التايم لاين بتاع المستخدم (زي البوست الأصلي من
 *  إعادة نشر). بترجع null لو البوست اتحذف أو مخفي أو محظور. */
export async function fetchPost(postId: string): Promise<Post | null> {
  const { data, error } = await supabase.rpc('get_post', {
    p_post: postId,
  });
  if (error) throw error;
  if (!data) return null;
  return parsePost(data);
}

export interface UserPostsPage {
  posts: Post[];
  /** مؤشر استكمال تصفح التايم لاين (آخر صف اتفحص) — null لو خلص */
  nextBefore: string | null;
  hasMore: boolean;
}

/** صفحة من منشورات مستخدم معين لبروفايله — لا توجد دالة خادم بفلتر
 *  كاتب، فبنصفح التايم لاين العام (نفس بيانات get_timeline
 *  بخصوصيتها وحظرها) ونفلتر الكاتب محلياً. بنكمل تصفح لحد ما
 *  نجمع صفحة منشورات كاملة (20) أو التايم لاين يخلص، بسقف صفحات
 *  لكل نداء يحمي من تصفح لا نهائي؛ والمؤشر بيرجع عشان «المزيد»
 *  يكمل من نفس المكان بدل ما يعيد من الأول. الصفحة بتتجمع كاملة
 *  حتى لو عدّت الـ20 بشوية، عشان المؤشر ما يعدّيش منشورات كاتب
 *  في نفس صفحة التايم لاين ويضيعها. الحل الجذري لاحقاً دالة خادم
 *  مجمعة بفلتر كاتب (قرار Supabase منفصل). */
export async function fetchUserPostsPage(
  userId: string,
  before?: string,
): Promise<UserPostsPage> {
  const mine: Post[] = [];
  const seen = new Set<string>();
  let cursor = before;
  let exhausted = false;
  for (let page = 0; page < 15; page++) {
    const rows = await fetchTimeline(cursor, 'all');
    if (!rows.length) {
      exhausted = true;
      break;
    }
    for (const r of rows) {
      if (r.author_id === userId && !seen.has(r.id)) {
        seen.add(r.id);
        mine.push(r);
      }
    }
    cursor = rows[rows.length - 1].created_at;
    if (rows.length < 20) {
      exhausted = true;
      break;
    }
    if (mine.length >= 20) break;
  }
  return {
    posts: mine,
    nextBefore: exhausted ? null : (cursor ?? null),
    hasMore: !exhausted,
  };
}

export async function fetchUserPosts(userId: string): Promise<Post[]> {
  return (await fetchUserPostsPage(userId)).posts;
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
  /** إلغاء النشر: إشارة تلغي الرفع وطلب الإنشاء، ودالة تسجيل إلغاء
   *  الرفع الحالي (XHR). الإلغاء بيرجع reason='cancelled' وبيمسح
   *  أي ملف اترفع، ولو البوست اتعمل فعلًا قبل وصول الإلغاء بيتحذف. */
  opts?: { signal?: AbortSignal; registerAbort?: (abort: () => void) => void },
): Promise<{ ok: boolean; id?: string; reason?: string }> {
  const signal = opts?.signal;
  if (signal?.aborted) return { ok: false, reason: 'cancelled' };
  const { data: session } = await supabase.auth.getSession();
  const uid = session.session?.user.id;
  if (!uid) return { ok: false, reason: 'not_authenticated' };
  let mediaPath: string | null = null;
  if (mediaUri) {
    try {
      // الصور بس بتتضغط (أطول ضلع 1920 @ 90%) — الفيديو والصوت بيترفعوا زي ما هم.
      // الـ URI المضغوط WebP غالبًا — الامتداد ونوع المحتوى من الـ URI نفسه.
      const uploadUri =
        mediaType === 'image'
          ? await compressImage(mediaUri, IMAGE_SIZES.post)
          : mediaUri;
      // بايتات حقيقية من الملف — fetch().blob() بيرجع الملف المحلي
      // كنص (text/plain) فالرفع كان بيحفظ نص بدل الصورة.
      const bytes = await readLocalFileBytes(uploadUri);
      const ext = imageExtensionFromUri(uploadUri);
      const rawPath = `${folderId ?? uid}/${Date.now()}.${ext}`;
      const contentType =
        mediaType === 'voice' ? 'audio/mp4' : imageContentTypeFromUri(uploadUri);
      // رفع جديد → B2 (بيرجع المسار ببادئة b2/) — الملفات القديمة
      // بتفضل في Supabase وبتشتغل زي ما هي.
      const stored =
        onUploadProgress || opts?.registerAbort
          ? await uploadMediaWithProgress('post-media', rawPath, bytes, contentType, {
              onProgress: onUploadProgress,
              registerAbort: opts?.registerAbort,
            })
          : await uploadMedia('post-media', rawPath, bytes, contentType);
      if (!stored) {
        return { ok: false, reason: signal?.aborted ? 'cancelled' : 'upload_failed' };
      }
      mediaPath = stored;
      if (signal?.aborted) {
        await deleteMedia('post-media', mediaPath);
        return { ok: false, reason: 'cancelled' };
      }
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
  const rpcCreate = (args: Record<string, unknown>) => {
    const q = supabase.rpc('create_post', args);
    return signal ? q.abortSignal(signal) : q;
  };
  let { data, error } = await rpcCreate({
    ...baseArgs,
    p_scope: 'public',
  });
  if (
    error &&
    !signal?.aborted &&
    (error.code === 'PGRST202' || error.message.includes('Could not find the function'))
  ) {
    ({ data, error } = await rpcCreate(baseArgs));
  }
  if (error) {
    if (signal?.aborted) {
      if (mediaPath) await deleteMedia('post-media', mediaPath);
      return { ok: false, reason: 'cancelled' };
    }
    // الرفع نجح بس إنشاء البوست فشل — امسح الملف من التخزين عشان
    // ميبقاش يتيم (القاعدة مش هتشاور عليه أبدًا).
    if (mediaPath) {
      await deleteMedia('post-media', mediaPath);
    }
    // الخادم بيرمي الاستثناءات دي كرسالة خطأ — نترجمها لسبب حقيقي
    // بدل رسالة عامة توحي إن المشكلة في النت.
    const msg = error.message ?? '';
    const known = ['daily_limit', 'bad_poll', 'not_authenticated', 'bad_body'];
    const reason = known.find((k) => msg.includes(k)) ?? 'error';
    return { ok: false, reason };
  }
  const result = data as { ok: boolean; id?: string; reason?: string };
  if (!result.ok && mediaPath) {
    await deleteMedia('post-media', mediaPath);
  }
  if (result.ok && signal?.aborted) {
    // الإلغاء وصل بعد ما الخادم عمل البوست فعلًا — امسحه وملفه
    // عشان الإلغاء يبقى حقيقي مش مجرد إخفاء تنبيه.
    if (result.id) {
      try {
        await supabase.rpc('delete_post', { p_post: result.id });
      } catch {
        // حذف فاشل: البوست يفضل، والمستخدم يقدر يمسحه يدويًا
      }
    }
    if (mediaPath) await deleteMedia('post-media', mediaPath);
    return { ok: false, reason: 'cancelled' };
  }
  return result;
}

export async function pickPostImage(): Promise<string | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return null;
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 1,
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
  setCapped(postMediaSignedCache, path, { url, at: Date.now() });
  return url;
}

export async function togglePostLike(
  postId: string,
  ctx?: OfflineToggleCtx,
): Promise<{ ok: boolean; liked?: boolean; likes?: number; queued?: boolean }> {
  if (await queueIfOffline('like', postId, ctx)) {
    return { ok: true, liked: ctx!.desired, queued: true };
  }
  const { data, error } = await supabase.rpc('toggle_post_like', {
    p_post: postId,
  });
  if (error) {
    if (await queueOnNetworkError('like', postId, ctx, error.message)) {
      return { ok: true, liked: ctx!.desired, queued: true };
    }
    return { ok: false };
  }
  return parseToggleResult(data);
}

export async function fetchPostComments(postId: string): Promise<PostComment[]> {
  const { data, error } = await supabase.rpc('get_post_comments', {
    p_post: postId,
  });
  if (error) throw error;
  if (!data) return [];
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
  return parseToggleResult(data);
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
  return parseToggleResult(data);
}

export async function togglePinPost(
  postId: string,
): Promise<{ ok: boolean; pinned?: boolean }> {
  const { data, error } = await supabase.rpc('toggle_pin_post', { p_post: postId });
  if (error) return { ok: false };
  return parseToggleResult(data);
}

export async function toggleSavePost(
  postId: string,
  ctx?: OfflineToggleCtx,
): Promise<{ ok: boolean; saved?: boolean; queued?: boolean }> {
  if (await queueIfOffline('save', postId, ctx)) {
    return { ok: true, saved: ctx!.desired, queued: true };
  }
  const { data, error } = await supabase.rpc('toggle_save_post', { p_post: postId });
  if (error) {
    if (await queueOnNetworkError('save', postId, ctx, error.message)) {
      return { ok: true, saved: ctx!.desired, queued: true };
    }
    return { ok: false };
  }
  return parseToggleResult(data);
}

export async function votePoll(
  postId: string,
  option: number,
  baselineVote?: number | null,
): Promise<{ ok: boolean; votes?: number[]; my_vote?: number; queued?: boolean }> {
  // أوفلاين: آخر اختيار بس يتخزّن ويتبعت عند رجوع النت
  if (
    baselineVote !== undefined &&
    (await isOfflineNow()) &&
    (await enqueueSocialAction('vote', postId, option, baselineVote))
  ) {
    return { ok: true, my_vote: option, queued: true };
  }
  const { data, error } = await supabase.rpc('vote_poll', {
    p_post: postId,
    p_option: option,
  });
  if (error) {
    if (
      baselineVote !== undefined &&
      isNetworkError(error.message) &&
      (await enqueueSocialAction('vote', postId, option, baselineVote))
    ) {
      return { ok: true, my_vote: option, queued: true };
    }
    return { ok: false };
  }
  return parseToggleResult(data);
}

/** متابعة/إلغاء متابعة. الحساب الخاص: أول ضغطة بتبعت طلب متابعة
 *  (requested=true وfollowing=false)، وضغطة تانية بتلغي الطلب. */
export async function toggleFollow(
  userId: string,
  ctx?: OfflineToggleCtx,
): Promise<{ ok: boolean; following?: boolean; requested?: boolean; queued?: boolean }> {
  if (await queueIfOffline('follow', userId, ctx)) {
    return { ok: true, following: ctx!.desired, queued: true };
  }
  const { data, error } = await supabase.rpc('toggle_follow', { p_user: userId });
  if (error) {
    if (await queueOnNetworkError('follow', userId, ctx, error.message)) {
      return { ok: true, following: ctx!.desired, queued: true };
    }
    return { ok: false };
  }
  return parseToggleResult(data);
}

/** طلبات المتابعة الواردة ليّ (للحساب الخاص) */
export async function fetchFollowRequests(): Promise<FollowRequest[]> {
  const { data, error } = await supabase.rpc('list_follow_requests');
  if (error) throw error;
  if (!data) return [];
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
  ctx?: OfflineToggleCtx,
): Promise<{ ok: boolean; reposted?: boolean; reposts_count?: number; queued?: boolean }> {
  if (await queueIfOffline('repost', postId, ctx)) {
    return { ok: true, reposted: ctx!.desired, queued: true };
  }
  const { data, error } = await supabase.rpc('toggle_repost', {
    p_post: postId,
  });
  if (error) {
    if (await queueOnNetworkError('repost', postId, ctx, error.message)) {
      return { ok: true, reposted: ctx!.desired, queued: true };
    }
    return { ok: false };
  }
  return parseToggleResult(data);
}

/** قائمة المتابعين لمستخدم — بترجع من RPC ‏get_followers */
export async function fetchFollowers(userId: string): Promise<FollowUser[]> {
  const { data, error } = await supabase.rpc('get_followers', {
    p_user: userId,
  });
  if (error) throw error;
  if (!data) return [];
  return data as FollowUser[];
}

/** قائمة اللي بيتابعهم مستخدم — بترجع من RPC ‏get_following */
export async function fetchFollowing(userId: string): Promise<FollowUser[]> {
  const { data, error } = await supabase.rpc('get_following', {
    p_user: userId,
  });
  if (error) throw error;
  if (!data) return [];
  return data as FollowUser[];
}

export async function findByUsername(
  username: string,
): Promise<{ id: string; shown_name: string; username: string | null; public_code?: string | null } | null> {
  const { data, error } = await supabase.rpc('find_by_username', {
    p_username: username,
  });
  if (error) throw error;
  if (!data) return null;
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

/** تفاعلات المنشور: ملخص + مين تفاعل (صفوف خام للشاشة). */
export async function fetchPostReactions(postId: string) {
  const { data, error } = await supabase
    .from('post_reactions')
    .select('emoji, user_id, created_at')
    .eq('post_id', postId)
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) return null;
  return (data ?? []) as { emoji: string; user_id: string; created_at: string }[];
}

export async function setPostReaction(
  postId: string,
  userId: string,
  emoji: string | null,
): Promise<boolean> {
  if (!emoji) {
    const { error } = await supabase
      .from('post_reactions')
      .delete()
      .eq('post_id', postId)
      .eq('user_id', userId);
    return !error;
  }
  const { error } = await supabase
    .from('post_reactions')
    .upsert(
      { post_id: postId, user_id: userId, emoji },
      { onConflict: 'post_id,user_id' },
    );
  return !error;
}

/** «مش مهتم»: إشارة سلبية للخوارزمية + إخفاء فوري محلي. */
export async function markNotInterested(
  postId: string,
  userId: string,
  authorId: string,
): Promise<boolean> {
  void userId; void authorId;
  const { error } = await supabase.rpc('mark_post_not_interested', { p_post: postId });
  return !error;
}
