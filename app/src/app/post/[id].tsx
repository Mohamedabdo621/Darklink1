import React, { useCallback, useState, useMemo } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../../components/ui';
import { Avatar } from '../../components/Avatar';
import PostCard, { timeAgo } from '../../components/PostCard';
import { SkeletonPost } from '../../components/Skeleton';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import { supabase } from '../../lib/supabase';
import { avatarSignedUrl } from '../../services/profile';
import {
  addPostComment,
  fetchPost,
  fetchPostComments,
  fetchTimeline,
} from '../../services/timeline';
import { shownNameOf, type Post, type PostComment } from '../../lib/types';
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
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  // الرد على تعليق / تعديل تعليق خاص بي
  const [replyTo, setReplyTo] = useState<CommentRow | null>(null);
  const [editingComment, setEditingComment] = useState<CommentRow | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    // البند 35: البوست برقمه أولاً — التايم لاين بديل بس لو مش فيه
    // (زي البوست الأصلي من إعادة نشر لكاتب مش بتابعه). لو مش موجود
    // خالص (اتحذف) بيفضل null والواجهة بتعرض حالة الحذف.
    let found = await fetchPost(id);
    if (!found) {
      const rows = await fetchTimeline();
      found = rows.find((p) => p.id === id) ?? null;
    }
    setPost(found);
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
    const text = body.trim();
    setBusy(true);
    // تعديل تعليق خاص بي — تحديث مباشر (سياسة post_comments_update_own:
    // الكاتب بس) + ختم edited_at — متفائل (ع2): يبان فوراً، ويرجع عند الفشل
    if (editingComment) {
      const prev = comments;
      const now = new Date().toISOString();
      setComments((cs) =>
        cs.map((c) => (c.id === editingComment.id ? { ...c, body: text, edited_at: now } : c)),
      );
      setBody('');
      setEditingComment(null);
      const { error } = await supabase
        .from('post_comments')
        .update({ body: text, edited_at: now })
        .eq('id', editingComment.id);
      setBusy(false);
      if (error) {
        setComments(prev);
        appAlert(t('common.error'), 'تعذّر تعديل التعليق — حاول تاني');
      } else {
        load();
      }
      return;
    }
    // تعليق/رد جديد — متفائل (ع2): يظهر فوراً بمعرّف مؤقت، ويتأكد
    // من الخادم؛ عند الفشل بيتمسح وبينبّه.
    const temp: CommentRow = {
      id: `temp-${Date.now()}`,
      post_id: id,
      user_id: activeIdentityId,
      body: text,
      created_at: new Date().toISOString(),
      shown_name: shownNameOf(profile),
      avatar_url: profile.avatar_url ?? null,
      is_mine: true,
      parent_comment_id: replyTo ? replyTo.id : null,
    };
    setComments((cs) => [...cs, temp]);
    setBody('');
    const replyTarget = replyTo;
    setReplyTo(null);
    const res = replyTarget
      ? await addPostCommentReply(id, activeIdentityId, text, replyTarget.id)
      : await addPostComment(id, text);
    setBusy(false);
    if (res.ok) {
      load();
    } else {
      setComments((cs) => cs.filter((c) => c.id !== temp.id));
      appAlert(t('common.error'), replyTarget ? 'تعذّر إرسال الرد — حاول تاني' : 'تعذّر إرسال التعليق — حاول تاني');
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
            {timeAgo(t, c.created_at)}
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
        {!loaded ? (
          <>
            <SkeletonPost />
            <SkeletonPost />
          </>
        ) : null}
        {post ? (
          // البنود 31/32/33: نفس بطاقة الفيد — النص كامل (fullBody)
          // + الأكشنز والتصويت والكاروسيل والتعليقات بتتفتح هنا
          // (onOpenComments فاضي — إحنا أصلاً في صفحة التعليقات)
          <PostCard
            post={post}
            currentUserId={activeIdentityId}
            isAdmin={profile.is_admin}
            fullBody
            onChanged={setPost}
            onDeleted={() => setPost(null)}
            onOpenComments={() => {}}
          />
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
          <NeonButton
            title={t('timeline.send')}
            onPress={submit}
            loading={busy}
            disabled={body.trim().length < 1}
          />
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
  name: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.md },
  time: { color: colors.faint, fontSize: fonts.sizes.xs, marginTop: 2 },
  body: { color: colors.text, fontSize: fonts.sizes.md, lineHeight: 23 },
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
