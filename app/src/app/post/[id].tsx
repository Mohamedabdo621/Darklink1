import React, { useCallback, useState, useMemo } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../../components/ui';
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

  const load = useCallback(async () => {
    if (!id) return;
    const rows = await fetchTimeline();
    let found = rows.find((p) => p.id === id) ?? null;
    // البوست مش في التايم لاين بتاعي (زي البوست الأصلي من إعادة نشر
    // لكاتب مش بتابعه) — جيبه مباشرة برقمه. لو مش موجود خالص
    // (اتحذف) بيفضل null والواجهة بتعرض حالة الحذف.
    if (!found) found = await fetchPost(id);
    setPost(found);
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
        appAlert(t('common.error'), 'تعذّر تعديل التعليق — حاول تاني');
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
        appAlert(t('common.error'), 'تعذّر إرسال الرد — حاول تاني');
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
    <View
      key={c.id}
      style={[styles.flatCard, nested ? styles.reply : styles.comment]}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() =>
            router.push({ pathname: '/user/[id]', params: { id: c.user_id } })
          }>
          <Avatar uri={avatars[c.user_id] ?? null} name={c.shown_name} size={36} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>
            {c.shown_name}
          </Text>
          <Text style={styles.time}>
            {new Date(c.created_at).toLocaleString()}
            {c.edited_at ? ' • تم التعديل' : ''}
          </Text>
        </View>
      </View>
      <Text style={styles.body}>{c.body}</Text>
      <View style={styles.commentActions}>
        <TouchableOpacity onPress={() => startReply(c)} hitSlop={6}>
          <Text style={styles.actionText}>رد</Text>
        </TouchableOpacity>
        {(c.is_mine ?? isMyIdentityId(c.user_id)) ? (
          <TouchableOpacity onPress={() => startEdit(c)} hitSlop={6}>
            <Text style={styles.actionText}>تعديل</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );

  if (!profile) return <Screen>{null}</Screen>;

  return (
    <Screen>
      <ScrollView showsVerticalScrollIndicator={false}>
        <TouchableOpacity onPress={() => router.back()} style={styles.back}>
          <Ionicons name="arrow-back" size={24} color={colors.text} />
        </TouchableOpacity>
        {post ? (
          <View style={styles.flatCard}>
            <TouchableOpacity
              style={styles.header}
              onPress={() =>
                router.push({ pathname: '/user/[id]', params: { id: post.author_id } })
              }>
              <Avatar uri={postAvatar} name={post.shown_name} size={44} />
              <View>
                <Text style={styles.name}>
                  {post.shown_name}
                </Text>
                <Text style={styles.time}>
                  {new Date(post.created_at).toLocaleString()}
                </Text>
              </View>
            </TouchableOpacity>
            <Text style={styles.body}>{post.body}</Text>
            {imgUrl ? (
              <Image
                source={{ uri: imgUrl }}
                style={styles.postImg}
                contentFit="cover"
                cachePolicy="memory-disk"
                recyclingKey={imgUrl}
              />
            ) : null}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.md,
                marginTop: spacing.sm,
              }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Ionicons name="heart" size={15} color={colors.accent} />
                <Text style={{ color: colors.muted }}>{post.likes_count}</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Ionicons name="chatbubble-outline" size={15} color={colors.muted} />
                <Text style={{ color: colors.muted }}>{post.comments_count}</Text>
              </View>
            </View>
          </View>
        ) : null}

        {loaded && !post ? (
          <View style={styles.flatCard}>
            <View style={{ alignItems: 'center', paddingVertical: spacing.lg }}>
              <Ionicons name="trash-outline" size={32} color={colors.muted} />
              <Text style={[styles.body, { marginTop: spacing.sm, color: colors.muted }]}>
                {t('timeline.postDeleted')}
              </Text>
            </View>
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

        {replyTo || editingComment ? (
          <View style={styles.composerMode}>
            <Text style={styles.composerModeText} numberOfLines={1}>
              {editingComment
                ? 'تعديل تعليق'
                : `رد على ${replyTo?.shown_name ?? ''}`}
            </Text>
            <TouchableOpacity onPress={cancelComposerMode} hitSlop={8}>
              <Ionicons name="close-circle" size={20} color={colors.muted} />
            </TouchableOpacity>
          </View>
        ) : null}
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            value={body}
            onChangeText={(v) => setBody(v.slice(0, 500))}
            placeholder={t('timeline.addComment')}
            placeholderTextColor={colors.faint}
            multiline
          />
          <NeonButton title={t('timeline.send')} onPress={submit} loading={busy} />
        </View>
          </>
        ) : null}
        <View style={{ height: spacing.xxl }} />
      </ScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  flatCard: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.md, marginBottom: spacing.sm },
  back: { marginVertical: spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
  avatar: { width: 38, height: 38, borderRadius: 19 },
  cAvatar: { width: 30, height: 30, borderRadius: 15 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md },
  time: { color: colors.faint, fontSize: fonts.sizes.xs, marginTop: 2 },
  body: { color: colors.text, fontSize: fonts.sizes.md, lineHeight: 23 },
  postImg: {
    width: '100%',
    height: 260,
    borderRadius: radius.lg,
    marginTop: spacing.sm,
    backgroundColor: colors.surfaceLight,
  },
  section: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.lg,
    marginBottom: spacing.md,
  },
  comment: { marginBottom: spacing.sm },
  /** رد متداخل تحت تعليقه الأب */
  reply: { marginStart: spacing.xl, marginBottom: spacing.sm },
  commentActions: { flexDirection: 'row', gap: spacing.lg, marginTop: spacing.sm },
  actionText: { color: colors.primaryBright, fontWeight: '700', fontSize: fonts.sizes.sm },
  composerMode: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingHorizontal: spacing.sm,
  },
  composerModeText: { color: colors.muted, fontSize: fonts.sizes.sm, flex: 1 },
  inputRow: { gap: spacing.sm, marginTop: spacing.md },
  input: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    color: colors.text,
    fontSize: fonts.sizes.md,
    minHeight: 48,
  },
});
