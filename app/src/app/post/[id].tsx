import React, { useCallback, useState, useMemo } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { isAppRTL } from '../../lib/direction';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { NaturalImage } from '../../components/NaturalImage';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Screen, Skeleton } from '../../components/ui';
import { Avatar } from '../../components/Avatar';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import { supabase } from '../../lib/supabase';
import { avatarSignedUrl } from '../../services/profile';
import {
  addPostComment,
  fetchPost,
  fetchPostComments,
  fetchTimeline,
  postMediaUrl,
  toggleFollow,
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
  const { t } = useTranslation();
  const { profile, activeIdentityId, isMyIdentityId } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [post, setPost] = useState<Post | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [postAvatar, setPostAvatar] = useState<string | null>(null);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  // الرد على تعليق / تعديل تعليق خاص بي
  const [replyTo, setReplyTo] = useState<CommentRow | null>(null);
  const [editingComment, setEditingComment] = useState<CommentRow | null>(null);
  // حالة متابعة صاحب المنشور — من بيانات المنشور المحملة (following_author)
  const [following, setFollowing] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    const rows = await fetchTimeline();
    let found = rows.find((p) => p.id === id) ?? null;
    // البوست مش في التايم لاين بتاعي (زي البوست الأصلي من إعادة نشر
    // لكاتب مش بتابعه) — جيبه مباشرة برقمه. لو مش موجود خالص
    // (اتحذف) بيفضل null والواجهة بتعرض حالة الحذف.
    if (!found) found = await fetchPost(id);
    setPost(found);
    setFollowing(found?.following_author ?? false);
    // صورة الكاتب لقطة مجمّدة (author_avatar_url الجديد، وavatar_url بديل)
    setPostAvatar(await avatarSignedUrl(found?.author_avatar_url ?? found?.avatar_url ?? null));
    if (found?.media_path) setImgUrl(await postMediaUrl(found.media_path));
    const cs = await fetchPostComments(id);
    setComments(cs as CommentRow[]);
    const urls: Record<string, string> = {};
    for (const c of cs) {
      if (c.avatar_url && !urls[c.user_id]) {
        const u = await avatarSignedUrl(c.avatar_url);
        if (u) urls[c.user_id] = u;
      }
    }
    setAvatars(urls);
    setLoaded(true);
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const submit = async () => {
    if (!id || !profile || body.trim().length < 1) return;
    setBusy(true);
    // تعديل تعليق خاص بي — تحديث مباشر (سياسة post_comments_update_own:
    // الكاتب بس) + ختم edited_at
    if (editingComment) {
      const { error } = await supabase
        .from('post_comments')
        .update({ body: body.trim(), edited_at: new Date().toISOString() })
        .eq('id', editingComment.id);
      setBusy(false);
      if (!error) {
        setBody('');
        setEditingComment(null);
        load();
      } else {
        appAlert(t('common.error'), t('misc.commentEditFailed'));
      }
      return;
    }
    if (replyTo) {
      const res = await addPostCommentReply(id, activeIdentityId, body.trim(), replyTo.id);
      setBusy(false);
      if (res.ok) {
        setBody('');
        setReplyTo(null);
        load();
      } else {
        appAlert(t('common.error'), t('misc.replySendFailed'));
      }
      return;
    }
    const res = await addPostComment(id, body.trim());
    setBusy(false);
    if (res.ok) {
      setBody('');
      load();
    }
  };

  const startReply = (c: CommentRow) => {
    setEditingComment(null);
    setReplyTo(c);
  };

  const startEdit = (c: CommentRow) => {
    setReplyTo(null);
    setEditingComment(c);
    setBody(c.body);
  };

  const cancelComposerMode = () => {
    setReplyTo(null);
    setEditingComment(null);
    setBody('');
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
              {new Date(c.created_at).toLocaleString()}
              {c.edited_at ? t('misc.edited') : ''}
            </Text>
          </View>
          <Text style={[styles.body, { paddingHorizontal: 0 }]}>{c.body}</Text>
        </View>
      </View>
      <View style={styles.commentActions}>
        <TouchableOpacity onPress={() => startReply(c)} hitSlop={6}>
          <Text style={styles.actionText}>{t('misc.reply')}</Text>
        </TouchableOpacity>
        {(c.is_mine ?? isMyIdentityId(c.user_id)) ? (
          <TouchableOpacity onPress={() => startEdit(c)} hitSlop={6}>
            <Text style={styles.actionText}>{t('common.edit')}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );

  const onToggleFollow = async () => {
    if (!post) return;
    const res = await toggleFollow(post.author_id);
    if (res.ok && res.following !== undefined) setFollowing(res.following);
  };

  if (!profile) return <Screen>{null}</Screen>;

  return (
    <Screen edgeToEdge>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={8}>
          <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.topTitle}>{t('misc.postTitle')}</Text>
        <View style={{ width: 24 }} />
      </View>
      <KeyboardAvoidingView automaticOffset behavior="padding" style={{ flex: 1 }}>
      <ScrollView showsVerticalScrollIndicator={false} style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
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
                    {new Date(post.created_at).toLocaleString()}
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
            {post.body ? <Text style={styles.body}>{post.body}</Text> : null}
            {imgUrl ? (
              <NaturalImage uri={imgUrl} style={{ marginTop: spacing.md }} />
            ) : null}
            {/* وقت النشر (لا توجد بيانات مشاهدات في المنشور المحمل) */}
            <Text style={styles.metaLine}>
              {new Date(post.created_at).toLocaleString()}
            </Text>
            <View style={styles.interactRow}>
              <View style={styles.interactItem}>
                <Ionicons
                  name={post.liked_by_me ? 'heart' : 'heart-outline'}
                  size={22}
                  color={post.liked_by_me ? colors.danger : colors.text}
                />
                <Text style={styles.interactCount}>{post.likes_count}</Text>
              </View>
              <View style={styles.interactItem}>
                <Ionicons name="chatbubble-outline" size={21} color={colors.text} />
                <Text style={styles.interactCount}>{post.comments_count}</Text>
              </View>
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
            <Text style={styles.section}>{t('timeline.comments')}</Text>
            {comments
              .filter((c) => !c.parent_comment_id)
              .map((c) => (
                <View key={c.id}>
                  {renderComment(c, false)}
                  {comments
                    .filter((r) => r.parent_comment_id === c.id)
                    .map((r) => renderComment(r, true))}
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
              <TouchableOpacity onPress={cancelComposerMode} hitSlop={8}>
                <Ionicons name="close-circle-outline" size={20} color={colors.muted} />
              </TouchableOpacity>
            </View>
          ) : null}
          <View style={styles.inputRow}>
            <TouchableOpacity
              hitSlop={6}
              onPress={() => router.navigate('/(tabs)/profile')}>
              <Avatar
                uri={null}
                name={profile.display_name ?? profile.anonymous_alias}
                size={34}
              />
            </TouchableOpacity>
            <TextInput
              style={styles.input}
              value={body}
              onChangeText={(v) => setBody(v.slice(0, 500))}
              placeholder={t('timeline.addComment')}
              placeholderTextColor={colors.faint}
              multiline
            />
            <TouchableOpacity
              onPress={submit}
              disabled={busy || body.trim().length < 1}
              hitSlop={8}
              style={{ opacity: busy || body.trim().length < 1 ? 0.4 : 1 }}>
              <Ionicons name="send" size={22} color={colors.primaryBright} style={{ transform: [{ scaleX: isAppRTL() ? -1 : 1 }] }} />
            </TouchableOpacity>
          </View>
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
  metaLine: {
    color: colors.faint,
    fontSize: fonts.sizes.sm,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
  },
  interactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
  },
  interactItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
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
});
