import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View, type GestureResponderEvent } from 'react-native';
import { isAppRTL } from '../../lib/direction';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { NaturalImage } from '../../components/NaturalImage';
import { celebrateLike } from '../../components/LikeCelebration';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { Screen, Skeleton } from '../../components/ui';
import { Avatar } from '../../components/Avatar';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import { formatTimeAr } from '../../lib/format';
import { clearDraft, loadDraft, saveDraft } from '../../lib/chat/drafts';
import { focusComposerInput } from '../../lib/composer/focusComposer';
import {
  publishCommentsCount,
  publishPostLike,
  subscribePostLike,
  syncPostLikeFromServer,
} from '../../lib/posts/postSync';
import { supabase } from '../../lib/supabase';
import { avatarSignedUrl } from '../../services/profile';
import {
  addPostComment,
  fetchPost,
  fetchPostComments,
  fetchTimeline,
  postMediaUrl,
  toggleFollow,
  togglePostLike,
  toggleRepost,
} from '../../services/timeline';
import type { Post, PostComment } from '../../lib/types';
import { fonts, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';

/** تعليق + حقول الردود والتعديل (مش في نوع PostComment لسه) */
type CommentRow = PostComment & {
  parent_comment_id?: string | null;
  edited_at?: string | null;
};

/** حد الخادم لطول التعليق/الرد: add_post_comment بيرفض أكتر من
 *  500 حرف (char_length(p_body) > 500) — الحقل والعداد على نفس الحد
 *  عشان النص ما يترفضش بعد الكتابة. */
const COMMENT_MAX_LENGTH = 500;
/** العداد يظهر لما الاقتراب من الحد (آخر 50 حرف) بس — هدوء الواجهة. */
const COMMENT_COUNTER_FROM_END = 50;

/** رد على تعليق: جرّب الـ RPC الأول (بيبعت إشعار لصاحب البوست)، ولو الـ RPC
 *  لسه من غير p_parent_comment_id ارجع للإدخال المباشر (RLS بيسمح بيه).
 *  الرجوع المباشر بيحصل بس لما الدالة نفسها مش موجودة بالشكل ده — مش لما
 *  الـ RPC يرفض (حظر / نص غلط)، عشان ميتخطّاش فحص الحظر. */
async function addPostCommentReply(
  postId: string,
  uid: string,
  body: string,
  parentId: string,
): Promise<{ ok: boolean }> {
  const { data, error } = await supabase.rpc('add_post_comment', {
    p_post: postId,
    p_body: body,
    p_parent_comment_id: parentId,
  });
  if (!error && (data as { ok?: boolean } | null)?.ok) return { ok: true };
  const missingFn =
    !!error &&
    (error.code === 'PGRST202' ||
      error.message.includes('Could not find the function'));
  if (!missingFn) return { ok: false };
  const { error: insErr } = await supabase.from('post_comments').insert({
    post_id: postId,
    user_id: uid,
    body,
    parent_comment_id: parentId,
  });
  return { ok: !insErr };
}

export default function PostDetail() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const { profile, activeIdentityId, isMyIdentityId } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [post, setPost] = useState<Post | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [postAvatar, setPostAvatar] = useState<string | null>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [repostImgUrl, setRepostImgUrl] = useState<string | null>(null);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  // الرد على تعليق / تعديل تعليق خاص بي
  const [replyTo, setReplyTo] = useState<CommentRow | null>(null);
  const [editingComment, setEditingComment] = useState<CommentRow | null>(null);
  // الرد على رد: بيتلزق في التعليق الأصلي (أعلى مستوى) وبيبدأ بمنشن
  // @الاسم عشان يبان الرد موجه لمين — طول المنشن محجوز من حد الـ500
  // عشان النص الكلي ما يعدّيش حد الخادم ويترفض.
  const replyMentionName = replyTo?.parent_comment_id ? replyTo.shown_name.trim() : '';
  const replyMention = replyMentionName ? `@${replyMentionName} ` : '';
  const inputMaxLength = Math.max(1, COMMENT_MAX_LENGTH - replyMention.length);
  // حالة متابعة صاحب المنشور — من بيانات المنشور المحملة (following_author)
  const [following, setFollowing] = useState(false);
  // إعجاب متفائل بقفل وتراجع عند الفشل — القلب كان عرضًا بس بلا دوس
  const [likeBusy, setLikeBusy] = useState(false);
  const [repostBusy, setRepostBusy] = useState(false);
  const repostBusyRef = useRef(false);
  const submitRef = useRef(false);
  const suppressRepostPressRef = useRef(0);
  // احتفال اللايك بالدوسة المزدوجة من مكان الصباع
  const lastTapRef = useRef(0);
  const scrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const inputRef = useRef<React.ElementRef<typeof TextInput>>(null);
  const commentsY = useRef(0);
  // صورتي في صندوق التعليق — كانت uri={null} ثابتة فدايمًا حرف أول
  const [myAvatar, setMyAvatar] = useState<string | null>(null);
  // مسودة التعليق (نفس نمط مسودات الشات في lib/drafts): محفوظة
  // محليًا ومعزولة بالحساب ولكل بوست خانة لوحده، وبترجع لما ترجع
  // للبوست، وبتتمسح بعد إرسال التعليق. المسودة للتعليق العادي بس —
  // نص الرد أو تعديل تعليق موجود ما يدخلش فيها ولا يمسحها: الدخول
  // لوضع رد/تعديل بيحفظ المسودة على جنب، والخروج منه بيرجعها.
  const draftSlot = id ? `post-comment:${id}` : '';
  const bodyRef = useRef('');
  const draftTextRef = useRef('');
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDraftRef = useRef<{ accountId: string; slot: string; text: string } | null>(null);
  const draftLoadedForRef = useRef<string | null>(null);

  // استرجاع المسودة عند فتح البوست (أو تبديل الحساب): نص/وضع حساب
  // سابق ما يفضلش ظاهر، والاسترجاع ما يكتبش فوق كتابة بدأت.
  useEffect(() => {
    if (!activeIdentityId || !draftSlot) return;
    const key = `${activeIdentityId}:${draftSlot}`;
    if (draftLoadedForRef.current === key) return;
    const switching = draftLoadedForRef.current !== null;
    draftLoadedForRef.current = key;
    if (switching) {
      bodyRef.current = '';
      draftTextRef.current = '';
      setBody('');
      setReplyTo(null);
      setEditingComment(null);
    }
    void loadDraft(activeIdentityId, draftSlot)
      .then((d) => {
        if (draftLoadedForRef.current === key && bodyRef.current === '' && d) {
          const v = d.slice(0, COMMENT_MAX_LENGTH);
          bodyRef.current = v;
          draftTextRef.current = v;
          setBody(v);
        }
      })
      .catch(() => {});
  }, [activeIdentityId, draftSlot]);

  // خروج من الشاشة: احفظ أي مسودة مؤجلة فورًا.
  useEffect(
    () => () => {
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      const pending = pendingDraftRef.current;
      pendingDraftRef.current = null;
      if (pending) void saveDraft(pending.accountId, pending.slot, pending.text);
    },
    [],
  );

  /** حفظ مسودة مؤجل 500ms زي الشات — الحساب والخانة والنص ملتقطين
   *  وقت الكتابة، فتبديل حساب ما يخلطش المسودات. */
  const scheduleDraftSave = (text: string) => {
    if (!activeIdentityId || !draftSlot) return;
    const pending = { accountId: activeIdentityId, slot: draftSlot, text };
    pendingDraftRef.current = pending;
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      draftTimerRef.current = null;
      if (pendingDraftRef.current === pending) pendingDraftRef.current = null;
      void saveDraft(pending.accountId, pending.slot, pending.text);
    }, 500);
  };

  /** حفظ المسودة المؤجلة فورًا (قبل الدخول لوضع رد/تعديل). */
  const flushDraftSave = () => {
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    const pending = pendingDraftRef.current;
    pendingDraftRef.current = null;
    if (pending) void saveDraft(pending.accountId, pending.slot, pending.text);
  };

  /** التعليق اتبعت: المسودة تتمسح وما ترجعش بحفظ مؤجل أو عند الخروج. */
  const clearSentDraft = () => {
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    pendingDraftRef.current = null;
    draftTextRef.current = '';
    if (draftSlot) void clearDraft(activeIdentityId, draftSlot);
  };

  const onChangeBody = (v: string) => {
    const text = v.slice(0, inputMaxLength);
    setBody(text);
    bodyRef.current = text;
    // وضع رد/تعديل: النص ده مش مسودة التعليق العادي
    if (replyTo || editingComment) return;
    draftTextRef.current = text;
    scheduleDraftSave(text);
  };
  useEffect(() => {
    let live = true;
    avatarSignedUrl(profile?.avatar_url ?? null).then((url) => {
      if (live) setMyAvatar(url);
    });
    return () => {
      live = false;
    };
  }, [profile?.avatar_url]);

  const load = useCallback(async () => {
    if (!id) return;
    try {
    const rows = await fetchTimeline();
    let found = rows.find((p) => p.id === id) ?? null;
    // البوست مش في التايم لاين بتاعي (زي البوست الأصلي من إعادة نشر
    // لكاتب مش بتابعه) — جيبه مباشرة برقمه. لو مش موجود خالص
    // (اتحذف) بيفضل null والواجهة بتعرض حالة الحذف.
    if (!found) found = await fetchPost(id);
    // حالة اللايك من نظام المزامنة: جلب بدأ قبل لايك لسه حاصل
    // ما يرجّعش القلب لورا، والجلب الجديد يحدّث كل الشاشات
    if (found) {
      const shown = syncPostLikeFromServer(found.id, {
        liked: found.liked_by_me,
        likes: found.likes_count,
      });
      found = { ...found, liked_by_me: shown.liked, likes_count: shown.likes };
    }
    setPost(found);
    setFollowing(found?.following_author ?? false);
    // صورة الكاتب لقطة مجمّدة (author_avatar_url الجديد، وavatar_url بديل)
    setPostAvatar(await avatarSignedUrl(found?.author_avatar_url ?? found?.avatar_url ?? null));
    if (found?.media_path) setImgUrl(await postMediaUrl(found.media_path));
    // صورة المنشور الأصلي جوه إعادة النشر/الاقتباس
    setRepostImgUrl(
      found?.repost_media_path && found.repost_media_type === 'image'
        ? await postMediaUrl(found.repost_media_path)
        : null,
    );
    const cs = await fetchPostComments(id);
    setComments(cs as CommentRow[]);
    // العدد الحقيقي من التعليقات المحملة — يحدّث التفاصيل والبطاقة
    if (found) {
      setPost({ ...found, comments_count: cs.length });
      publishCommentsCount(id, cs.length);
    }
    const urls: Record<string, string> = {};
    for (const c of cs) {
      if (c.avatar_url && !urls[c.user_id]) {
        const u = await avatarSignedUrl(c.avatar_url);
        if (u) urls[c.user_id] = u;
      }
    }
    setAvatars(urls);
    setLoaded(true);
    } catch {
      // فشل الشبكة: المنشور والتعليقات المعروضين يفضلوا زي ما
      // هم، ومفيش loaded بيتعلم كأن المنشور اتحذف/فاضي
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // لايك من أي شاشة تانية (أو جهاز تاني) يحدّث القلب هنا حيًا
  useEffect(() => {
    if (!id) return;
    return subscribePostLike(id, (s) => {
      setPost((cur) =>
        cur && cur.id === id
          ? { ...cur, liked_by_me: s.liked, likes_count: s.likes }
          : cur,
      );
    });
  }, [id]);

  const submit = async () => {
    if (!id || !profile || body.trim().length < 1 || busy || submitRef.current) return;
    submitRef.current = true;
    try {
      await submitOnce();
    } finally {
      submitRef.current = false;
    }
  };
  const submitOnce = async () => {
    if (!id || !profile || body.trim().length < 1) return;
    // إرسال التعليق بنفس نبضة إرسال الشات
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const text = body.trim();
    setBusy(true);
    try {
      // تعديل تعليق خاص بي — تحديث مباشر (سياسة post_comments_update_own:
      // الكاتب بس) + ختم edited_at. النص ووضع التعديل يفضلوا لو فشل
      // الحفظ أو اترفض بصمت (صفر صفوف) عشان ما يضيعش.
      if (editingComment) {
        const { data, error } = await supabase
          .from('post_comments')
          .update({ body: text, edited_at: new Date().toISOString() })
          .eq('id', editingComment.id)
          .select('id');
        if (!error && data && data.length > 0) {
          setEditingComment(null);
          bodyRef.current = draftTextRef.current;
          setBody(draftTextRef.current);
          load();
        } else {
          appAlert(t('common.error'), t('misc.commentEditFailed'));
        }
        return;
      }
      if (replyTo) {
        // الرد على رد كان بيتلزق في الرد نفسه فما يظهرش (العرض مستويين
        // بس) — دلوقتي بيتلزق في التعليق الأصلي أعلى السلسلة، وبمنشن
        // @الاسم في أوله. الصعود بيعدّي أي عمق قديم، ولو الأب مش في
        // القائمة (اتحذف) الرد بيتلزق في التعليق نفسه المعروض كأصلي.
        const byId = new Map(comments.map((c) => [c.id, c]));
        let topLevel = replyTo;
        const seen = new Set<string>();
        while (
          topLevel.parent_comment_id &&
          byId.has(topLevel.parent_comment_id) &&
          !seen.has(topLevel.id)
        ) {
          seen.add(topLevel.id);
          topLevel = byId.get(topLevel.parent_comment_id)!;
        }
        const replyBody =
          replyMention && !text.startsWith(`@${replyMentionName}`)
            ? `${replyMention}${text}`
            : text;
        const res = await addPostCommentReply(
          id,
          activeIdentityId,
          replyBody.slice(0, COMMENT_MAX_LENGTH),
          topLevel.id,
        );
        if (res.ok) {
          publishCommentsCount(id, comments.length + 1);
          setReplyTo(null);
          bodyRef.current = draftTextRef.current;
          setBody(draftTextRef.current);
          load();
        } else {
          appAlert(t('common.error'), t('misc.replySendFailed'));
        }
        return;
      }
      const res = await addPostComment(id, text);
      if (res.ok) {
        publishCommentsCount(id, comments.length + 1);
        bodyRef.current = '';
        setBody('');
        clearSentDraft();
        load();
      } else {
        // كان الفشل صامتًا: النص يفضل والتنبيه يقول إنه ما اتبعتش
        appAlert(t('common.error'), t('misc.commentSendFailed'));
      }
    } catch {
      // استثناء شبكة/مهلة: النص ووضع الرد/التعديل زي ما هم
      appAlert(
        t('common.error'),
        t(editingComment ? 'misc.commentEditFailed' : replyTo ? 'misc.replySendFailed' : 'misc.commentSendFailed'),
      );
    } finally {
      setBusy(false);
    }
  };

  const startReply = (c: CommentRow) => {
    // مسودة التعليق العادي محفوظة على جنب وبترجع بعد الرد/الإلغاء
    flushDraftSave();
    setEditingComment(null);
    setReplyTo(c);
    bodyRef.current = '';
    setBody('');
    // الكيبورد يطلع فورًا (نفس تركيز رد الشات القوي)
    focusComposerInput(inputRef);
  };

  const startEdit = (c: CommentRow) => {
    flushDraftSave();
    setReplyTo(null);
    setEditingComment(c);
    bodyRef.current = c.body.slice(0, COMMENT_MAX_LENGTH);
    setBody(bodyRef.current);
    // الكيبورد يطلع فورًا (نفس تركيز رد الشات القوي)
    focusComposerInput(inputRef);
  };

  const cancelComposerMode = () => {
    setReplyTo(null);
    setEditingComment(null);
    bodyRef.current = draftTextRef.current;
    setBody(draftTextRef.current);
  };

  /** حذف تعليقي (RLS: صاحبه بس) بعد تأكيد. حذف تعليق أصلي بيحذف
   *  ردوده على الخادم (cascade)، فبنحذف الشجرة كلها محليًا والعدد
   *  ينقص بعددها فعلًا — ويتنشر للبطاقات فورًا، مش بس يزيد عند
   *  الإضافة. الفشل/صفر صفوف: التعليق والعدد زي ما هم وتنبيه صريح. */
  const deleteComment = (c: CommentRow) => {
    appAlert(
      t('common.delete'),
      ar ? 'تحذف التعليق ده؟' : 'Delete this comment?',
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: async () => {
            const { data, error } = await supabase
              .from('post_comments')
              .delete()
              .eq('id', c.id)
              .select('id');
            if (error || !data || data.length === 0) {
              appAlert(
                t('common.error'),
                ar
                  ? 'معرفناش نحذف التعليق — حاول تاني'
                  : "Couldn't delete the comment — try again",
              );
              return;
            }
            const removed = new Set<string>([c.id]);
            let grew = true;
            while (grew) {
              grew = false;
              for (const x of comments) {
                if (
                  x.parent_comment_id &&
                  removed.has(x.parent_comment_id) &&
                  !removed.has(x.id)
                ) {
                  removed.add(x.id);
                  grew = true;
                }
              }
            }
            const remaining = comments.filter((x) => !removed.has(x.id));
            setComments(remaining);
            setPost((cur) =>
              cur ? { ...cur, comments_count: remaining.length } : cur,
            );
            if (id) publishCommentsCount(id, remaining.length);
            if (
              (replyTo && removed.has(replyTo.id)) ||
              (editingComment && removed.has(editingComment.id))
            ) {
              cancelComposerMode();
            }
          },
        },
      ],
    );
  };

  const renderComment = (c: CommentRow, nested: boolean) => (
    <View key={c.id} style={nested ? styles.reply : styles.comment}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() =>
            router.push({ pathname: '/user/[id]', params: { id: c.user_id } })
          }>
          <Avatar uri={avatars[c.user_id] ?? null} name={c.shown_name} size={36} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <View style={styles.commentHead}>
            <Text style={styles.name}>{c.shown_name}</Text>
            <Text style={styles.time}>
              {formatTimeAr(c.created_at, 'relative')}
              {c.edited_at ? t('misc.edited') : ''}
            </Text>
          </View>
          <Text style={[styles.body, { paddingHorizontal: 0 }]}>{c.body}</Text>
        </View>
      </View>
      <View style={styles.commentActions}>
        <TouchableOpacity
          onPress={() => startReply(c)}
          hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}>
          <Text style={styles.actionText}>{t('misc.reply')}</Text>
        </TouchableOpacity>
        {(c.is_mine ?? isMyIdentityId(c.user_id)) ? (
          <>
            <TouchableOpacity
              onPress={() => startEdit(c)}
              hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}>
              <Text style={styles.actionText}>{t('common.edit')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => deleteComment(c)}
              hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}>
              <Text style={[styles.actionText, { color: colors.danger }]}>
                {t('common.delete')}
              </Text>
            </TouchableOpacity>
          </>
        ) : null}
      </View>
    </View>
  );

  const onToggleLike = async () => {
    if (!post || likeBusy) return;
    const wasLiked = post.liked_by_me;
    const wasLikes = post.likes_count;
    const optimisticLikes = Math.max(0, wasLikes + (wasLiked ? -1 : 1));
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setLikeBusy(true);
    setPost({ ...post, liked_by_me: !wasLiked, likes_count: optimisticLikes });
    // الفييد والبروفايل والبحث يشوفوا اللايك في نفس اللحظة —
    // ده كان أصل المشكلة: اللايك من التعليقات ما بيظهرش بره
    publishPostLike(
      post.id,
      { liked: !wasLiked, likes: optimisticLikes },
      { own: true },
    );
    try {
      const res = await togglePostLike(post.id, { desired: !wasLiked, baseline: wasLiked });
      if (res.ok && res.liked !== undefined) {
        const confirmedLikes = res.likes ?? optimisticLikes;
        setPost((cur) =>
          cur
            ? { ...cur, liked_by_me: res.liked!, likes_count: confirmedLikes }
            : cur,
        );
        publishPostLike(
          post.id,
          { liked: res.liked, likes: confirmedLikes },
          { own: true },
        );
      } else {
        // تراجع كامل — الإعجاب ما اتسجلش على الخادم، في كل الشاشات
        setPost((cur) =>
          cur ? { ...cur, liked_by_me: wasLiked, likes_count: wasLikes } : cur,
        );
        publishPostLike(
          post.id,
          { liked: wasLiked, likes: wasLikes },
          { own: true },
        );
      }
    } catch {
      setPost((cur) =>
        cur ? { ...cur, liked_by_me: wasLiked, likes_count: wasLikes } : cur,
      );
      publishPostLike(post.id, { liked: wasLiked, likes: wasLikes }, { own: true });
    } finally {
      setLikeBusy(false);
    }
  };

  // نفس زر السهمين في الفييد: دوسة إعادة نشر/إلغاء، وضغطة طويلة
  // اقتباس بتعليق. إعادة نشر إعادة النشر تروح للأصلي، والقفل
  // المتزامن يمنع التكرار من الدوسات السريعة. منشورك نفسه مسموح
  // تعيد نشره مرة واحدة، والدوسة التانية تلغي.
  const onToggleRepost = async () => {
    if (!post || repostBusyRef.current) return;
    if (Date.now() - suppressRepostPressRef.current < 600) return;
    repostBusyRef.current = true;
    setRepostBusy(true);
    Haptics.selectionAsync().catch(() => {});
    const was = post.reposted_by_me;
    setPost((cur) =>
      cur
        ? {
            ...cur,
            reposted_by_me: !was,
            reposts_count: Math.max(0, cur.reposts_count + (was ? -1 : 1)),
          }
        : cur,
    );
    try {
      const res = await toggleRepost(post.repost_of ?? post.id, { desired: !was, baseline: was });
      if (res.ok && res.reposted !== undefined) {
        setPost((cur) =>
          cur
            ? {
                ...cur,
                reposted_by_me: res.reposted!,
                reposts_count: res.reposts_count ?? cur.reposts_count,
              }
            : cur,
        );
      } else {
        setPost((cur) =>
          cur
            ? {
                ...cur,
                reposted_by_me: was,
                reposts_count: Math.max(0, cur.reposts_count + (was ? 1 : -1)),
              }
            : cur,
        );
      }
    } finally {
      repostBusyRef.current = false;
      setRepostBusy(false);
    }
  };

  const onQuoteRepost = () => {
    if (!post) return;
    suppressRepostPressRef.current = Date.now();
    Haptics.selectionAsync().catch(() => {});
    router.push({
      pathname: '/compose-post',
      params: { repostOf: post.repost_of ?? post.id },
    });
  };

  /** دوسة مزدوجة على نص/صورة المنشور: لايك بس (عمرها ما تلغي)
   *  + احتفال شاشة كاملة من مكان الصباع. الدوسة الواحدة بلا أثر. */
  const onPostTap = (e: GestureResponderEvent) => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      lastTapRef.current = 0;
      celebrateLike(e.nativeEvent.pageX, e.nativeEvent.pageY);
      if (post && !post.liked_by_me) void onToggleLike();
    } else {
      lastTapRef.current = now;
    }
  };

  /** دوسة عدد التعليقات: انزل لقسم التعليقات وركّز صندوق الكتابة */
  const goToComments = () => {
    scrollRef.current?.scrollTo({ y: Math.max(0, commentsY.current - spacing.md), animated: true });
    // الكيبورد يطلع فورًا (نفس تركيز رد الشات القوي)
    focusComposerInput(inputRef);
  };

  const followBusyRef = React.useRef(false);
  const onToggleFollow = async () => {
    if (!post || followBusyRef.current) return;
    followBusyRef.current = true;
    const was = following;
    setFollowing(!was);
    Haptics.selectionAsync().catch(() => {});
    try {
      const res = await toggleFollow(post.author_id, { desired: !was, baseline: was });
      if (res.ok && res.following !== undefined) setFollowing(res.following);
      else setFollowing(was);
    } finally {
      followBusyRef.current = false;
    }
  };

  // تجميع العرض مستويين بس، بس كل تعليق لازم يظهر: أي رد أعمق من
  // مستوى (بيانات قديمة) بيظهر تحت تعليقه الأصلي أعلى السلسلة، واللي
  // أبوه مش موجود (اتحذف) بيظهر كتعليق أصلي — مفيش رد بيختفي.
  const commentById = new Map(comments.map((c) => [c.id, c]));
  const rootOf = (c: CommentRow): CommentRow => {
    let cur = c;
    const seen = new Set<string>();
    while (
      cur.parent_comment_id &&
      commentById.has(cur.parent_comment_id) &&
      !seen.has(cur.id)
    ) {
      seen.add(cur.id);
      cur = commentById.get(cur.parent_comment_id)!;
    }
    return cur;
  };
  const topLevelComments = comments.filter((c) => rootOf(c).id === c.id);
  const repliesByRoot = new Map<string, CommentRow[]>();
  for (const c of comments) {
    const root = rootOf(c);
    if (root.id === c.id) continue;
    const arr = repliesByRoot.get(root.id) ?? [];
    arr.push(c);
    repliesByRoot.set(root.id, arr);
  }

  if (!profile) return <Screen>{null}</Screen>;

  return (
    <Screen edgeToEdge>
      <KeyboardAvoidingView automaticOffset behavior="padding" style={{ flex: 1 }}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={10}>
          <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.topTitle}>{t('misc.postTitle')}</Text>
        <View style={{ width: 24 }} />
      </View>
      <ScrollView ref={scrollRef} showsVerticalScrollIndicator={false} style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
        {!loaded ? (
          <View>
            <View style={{ paddingHorizontal: spacing.md }}>
              <Skeleton circle height={44} width={44} />
              <Skeleton height={18} width="45%" style={{ marginTop: spacing.md }} />
            </View>
            <Skeleton height={260} style={{ marginTop: spacing.md }} />
            <View style={{ paddingHorizontal: spacing.md }}>
              <Skeleton height={16} width="70%" style={{ marginTop: spacing.md }} />
            </View>
          </View>
        ) : null}
        {post ? (
          <View>
            {/* صاحب المنشور + متابعة في الطرف */}
            <View style={styles.authorRow}>
              <TouchableOpacity
                style={styles.authorMain}
                onPress={() =>
                  router.push({ pathname: '/user/[id]', params: { id: post.author_id } })
                }>
                <Avatar uri={postAvatar} name={post.shown_name} size={44} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.name} numberOfLines={1}>
                    {post.shown_name}
                  </Text>
                  <Text style={styles.time} numberOfLines={1}>
                    {post.username ? `@${post.username} · ` : ''}
                    {formatTimeAr(post.created_at, 'relative')}
                  </Text>
                </View>
              </TouchableOpacity>
              {!isMyIdentityId(post.author_id) ? (
                <TouchableOpacity
                  onPress={() => void onToggleFollow()}
                  style={[styles.followPill, following && styles.followPillOn]}>
                  <Text style={[styles.followText, following && styles.followTextOn]}>
                    {following ? t('timeline.following') : t('timeline.follow')}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
            <TouchableOpacity activeOpacity={1} onPress={onPostTap}>
              {post.body ? <Text style={styles.body}>{post.body}</Text> : null}
              {imgUrl ? (
                <NaturalImage uri={imgUrl} style={{ marginTop: spacing.md }} />
              ) : null}
            </TouchableOpacity>
            {/* المنشور الأصلي جوه إعادة النشر/الاقتباس — دوسه تفتحه
                برقمه، والتعليق هنا يفضل على منشور إعادة النشر نفسه */}
            {post.repost_of ? (
              <TouchableOpacity
                activeOpacity={0.8}
                style={styles.repostCard}
                onPress={() =>
                  router.push({
                    pathname: '/post/[id]',
                    params: { id: post.repost_of },
                  })
                }>
                <Text style={styles.repostName}>
                  {post.repost_author_name ?? ''}
                </Text>
                {post.repost_body ? (
                  <Text style={styles.repostBody} numberOfLines={6}>
                    {post.repost_body}
                  </Text>
                ) : null}
                {repostImgUrl ? (
                  <Image
                    source={{
                      uri: repostImgUrl,
                      cacheKey: post.repost_media_path ?? undefined,
                    }}
                    style={styles.repostImg}
                    contentFit="contain"
                    cachePolicy="memory-disk"
                    allowDownscaling
                    recyclingKey={post.repost_media_path ?? repostImgUrl}
                  />
                ) : null}
              </TouchableOpacity>
            ) : null}
            {/* وقت النشر (لا توجد بيانات مشاهدات في المنشور المحمل) */}
            <Text style={styles.metaLine}>
              {formatTimeAr(post.created_at, 'relative')}
            </Text>
            <View style={styles.interactRow}>
              {/* القلب وعدده مجموعة واحدة بمسافة 6 زي الفييد بالظبط،
                  والعدد يفتح قايمة المعجبين. */}
              <View style={styles.interactItem}>
                <TouchableOpacity
                  style={styles.interactHit}
                  hitSlop={8}
                  disabled={likeBusy}
                  accessibilityRole="button"
                  accessibilityLabel={t(post.liked_by_me ? 'misc.a11yUnlike' : 'misc.a11yLike')}
                  accessibilityState={{ selected: !!post.liked_by_me, disabled: likeBusy }}
                  onPress={() => void onToggleLike()}>
                  <Ionicons
                    name={post.liked_by_me ? 'heart' : 'heart-outline'}
                    size={22}
                    color={post.liked_by_me ? colors.pink : colors.text}
                  />
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.interactHit}
                  hitSlop={8}
                  onPress={() => router.push(`/likers?type=post&id=${post.id}`)}>
                  <Text style={styles.interactCount}>{post.likes_count}</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity style={styles.interactItem} hitSlop={8} onPress={goToComments}>
                <Ionicons name="chatbubble-outline" size={21} color={colors.text} />
                <Text style={styles.interactCount}>
                  {loaded ? comments.length : post.comments_count}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.interactItem, repostBusy && { opacity: 0.55 }]}
                hitSlop={8}
                disabled={repostBusy}
                accessibilityRole="button"
                accessibilityLabel={t(
                  post.reposted_by_me ? 'timeline.undoRepost' : 'timeline.repost',
                )}
                accessibilityState={{ selected: post.reposted_by_me, disabled: repostBusy }}
                onPress={() => void onToggleRepost()}
                onLongPress={onQuoteRepost}
                delayLongPress={350}>
                <Ionicons
                  name={post.reposted_by_me ? 'repeat' : 'repeat-outline'}
                  size={22}
                  color={post.reposted_by_me ? colors.pink : colors.text}
                />
                <Text
                  style={[
                    styles.interactCount,
                    post.reposted_by_me && { color: colors.pink },
                  ]}>
                  {post.reposts_count}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {loaded && !post ? (
          <View style={{ alignItems: 'center', paddingVertical: spacing.xl }}>
            <Ionicons name="trash-outline" size={32} color={colors.muted} />
            <Text style={[styles.body, { marginTop: spacing.sm, color: colors.muted }]}>
              {t('timeline.postDeleted')}
            </Text>
          </View>
        ) : null}

        {post ? (
          <>
            <Text
              style={styles.section}
              onLayout={(e) => {
                commentsY.current = e.nativeEvent.layout.y;
              }}>
              {t('timeline.comments')}
            </Text>
            {comments.length === 0 ? (
              <Text style={[styles.body, { color: colors.muted }]}>{t('timeline.noComments')}</Text>
            ) : null}
            {topLevelComments.map((c) => (
              <View key={c.id}>
                {renderComment(c, false)}
                {(repliesByRoot.get(c.id) ?? []).map((r) => renderComment(r, true))}
              </View>
            ))}
          </>
        ) : null}
        <View style={{ height: spacing.xl }} />
      </ScrollView>

      {/* حقل تعليق مثبت تحت — بلا إطار */}
      {post ? (
        <View style={styles.composerWrap}>
          {replyTo || editingComment ? (
            <View style={styles.composerMode}>
              <Text style={styles.composerModeText} numberOfLines={1}>
                {editingComment
                  ? t('misc.editComment')
                  : t('misc.replyToName', { name: replyTo?.shown_name ?? '' })}
              </Text>
              <TouchableOpacity onPress={cancelComposerMode} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('misc.a11yCancelMode')}>
                <Ionicons name="close-circle-outline" size={20} color={colors.muted} />
              </TouchableOpacity>
            </View>
          ) : null}
          <View style={styles.inputRow}>
            <TouchableOpacity
              hitSlop={6}
              onPress={() => router.navigate('/(tabs)/profile')}>
              <Avatar
                uri={myAvatar}
                name={profile.display_name ?? profile.anonymous_alias}
                size={34}
              />
            </TouchableOpacity>
            <TextInput
              ref={inputRef}
              style={styles.input}
              value={body}
              onChangeText={onChangeBody}
              placeholder={t('timeline.addComment')}
              placeholderTextColor={colors.faint}
              multiline
              maxLength={inputMaxLength}
            />
            <TouchableOpacity
              onPress={submit}
              disabled={busy || body.trim().length < 1}
              hitSlop={11}
              style={{ opacity: busy || body.trim().length < 1 ? 0.4 : 1 }}>
              <Ionicons name="send" size={22} color={colors.primaryBright} style={{ transform: [{ scaleX: isAppRTL() ? -1 : 1 }] }} />
            </TouchableOpacity>
          </View>
          {body.length > inputMaxLength - COMMENT_COUNTER_FROM_END ? (
            <Text
              style={[
                styles.counter,
                body.length >= inputMaxLength && styles.counterMax,
              ]}>
              {body.length}/{inputMaxLength}
            </Text>
          ) : null}
        </View>
      ) : null}
      </KeyboardAvoidingView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  topTitle: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  authorMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  followPill: {
    backgroundColor: colors.primary,
    borderRadius: radius.full,
    paddingHorizontal: 16,
    paddingVertical: 7,
  },
  followPillOn: { backgroundColor: colors.surfaceLight },
  followText: { color: colors.onPrimary, fontWeight: '700', fontSize: fonts.sizes.sm },
  followTextOn: { color: colors.text },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  commentHead: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, flexWrap: 'wrap' },
  name: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md },
  time: { color: colors.faint, fontSize: fonts.sizes.xs, marginTop: 2 },
  body: { color: colors.text, fontSize: fonts.sizes.md, lineHeight: 23, paddingHorizontal: spacing.md },
  repostCard: {
    marginHorizontal: spacing.md,
    marginTop: spacing.md,
    backgroundColor: colors.surfaceLight,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  repostName: { color: colors.muted, fontSize: fonts.sizes.sm, fontWeight: '700' },
  repostBody: {
    color: colors.text,
    fontSize: fonts.sizes.sm,
    lineHeight: 20,
    marginTop: 2,
  },
  repostImg: {
    width: '100%',
    aspectRatio: 4 / 5,
    borderRadius: radius.md,
    marginTop: spacing.sm,
  },
  metaLine: {
    color: colors.faint,
    fontSize: fonts.sizes.sm,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
  },
  interactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
  },
  interactItem: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  interactHit: { minHeight: 44, justifyContent: 'center' },
  interactCount: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: '600' },
  section: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.xl,
    marginBottom: spacing.md,
    paddingHorizontal: spacing.md,
  },
  comment: { marginBottom: spacing.lg, paddingHorizontal: spacing.md },
  /** رد متداخل تحت تعليقه الأب */
  reply: { marginStart: spacing.xl, marginBottom: spacing.lg, paddingHorizontal: spacing.md },
  commentActions: { flexDirection: 'row', gap: spacing.lg, marginTop: spacing.xs, marginStart: 44 },
  actionText: { color: colors.muted, fontWeight: '600', fontSize: fonts.sizes.sm },
  composerWrap: { paddingTop: spacing.sm, paddingBottom: spacing.sm, paddingHorizontal: spacing.md },
  composerMode: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    marginBottom: spacing.xs,
  },
  composerModeText: { color: colors.muted, fontSize: fonts.sizes.sm, flex: 1 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  /** حقل التعليق: بلا صندوق أو إطار — المؤشر بس زي واتساب */
  input: {
    flex: 1,
    backgroundColor: 'transparent',
    paddingHorizontal: 2,
    paddingVertical: 10,
    color: colors.text,
    fontSize: fonts.sizes.md,
    maxHeight: 110,
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
    ...({ caretColor: colors.text } as unknown as object),
  },
  /** عداد الحروف قرب الحد بس — أرقام لاتينية، ناحية زر الإرسال */
  counter: {
    color: colors.faint,
    fontSize: fonts.sizes.xs,
    textAlign: isAppRTL() ? 'left' : 'right',
    writingDirection: 'ltr',
    marginTop: 2,
  },
  counterMax: { color: colors.danger },
});
