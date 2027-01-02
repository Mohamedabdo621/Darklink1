import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Avatar } from './Avatar';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, radius, spacing } from '../theme';
import type { SharedPostPreview } from '../lib/types';
import { fetchSharedPost } from '../services/chat';
import { avatarSignedUrl } from '../services/profile';
import { postMediaUrl } from '../services/timeline';
import { Image as ExpoImage } from 'expo-image';

/**
 * كارت منشور/فيديو مشترك جوه الشات (بند 3): معاينة من get_shared_post
 * — دوسة تفتح /post/[id]. غير المتاح (محذوف/مخفي/خاص مش متابَع/
 * محظور/اتمسح رابطه خادميًا) بيظهر «المنشور ده مش متاح» بلا أي
 * بيانات عنه وبلا دوسة. بلا رابط موقع أبدًا.
 */
export function SharedPostCard({
  postId,
  mine,
  onLongPress,
}: {
  /** null لو المنشور اتحذف والخادم صفّر الرابط (on delete set null) */
  postId: string | null;
  mine: boolean;
  onLongPress?: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { activeIdentityId } = useAuth();
  /** نتيجة الجلب مربوطة بمعرّف المنشور والحساب اللي جابها —
   *  undefined = لسه بيتحمل، null = مش متاح، وتغيّر postId أو
   *  الحساب (تبديل والكارت مركّب) بيرجع لحالة التحميل ويجلب من
   *  جديد برؤية الحساب الحالي، من غير setState متزامن جوه effect
   *  ومن غير عرض معاينة حساب سابق لحظة واحدة. */
  const fetchKey = `${activeIdentityId}:${postId ?? ''}`;
  const [fetched, setFetched] = useState<{
    key: string;
    value: SharedPostPreview | null;
  } | null>(null);
  const post: SharedPostPreview | null | undefined = !postId
    ? null
    : fetched?.key === fetchKey
      ? fetched.value
      : undefined;
  /** الأفاتار/الوسائط مربوطة بنفس المفتاح — رابط حساب سابق ما
   *  يظهرش فوق معاينة الحساب الحالي أثناء جلب روابطه */
  const [avatarState, setAvatarState] = useState<{
    key: string;
    value: string | null;
  } | null>(null);
  const [mediaState, setMediaState] = useState<{
    key: string;
    value: string | null;
  } | null>(null);
  const avatar = avatarState?.key === fetchKey ? avatarState.value : null;
  const mediaUrl = mediaState?.key === fetchKey ? mediaState.value : null;

  useEffect(() => {
    let live = true;
    if (!postId) return;
    fetchSharedPost(postId)
      .then((value) => {
        if (live) setFetched({ key: fetchKey, value });
      })
      .catch(() => {
        // فشل الشبكة مش «المنشور مش متاح»: حالة التحميل تفضل بدل
        // كتابة null فوقها (معاينة حساب تاني ما بتتعرضش أصلًا)
      });
    return () => {
      live = false;
    };
  }, [postId, fetchKey]);

  const mediaPath =
    post?.media_path ?? post?.media?.[0]?.media_path ?? null;
  const mediaType =
    post?.media_type ??
    (post?.media?.[0]?.media_type as SharedPostPreview['media_type']) ??
    null;

  useEffect(() => {
    let live = true;
    if (!post) return;
    avatarSignedUrl(post.avatar_url).then((u) => {
      if (live) setAvatarState({ key: fetchKey, value: u });
    });
    // الفيديو ملوش غلاف في معاينة الخادم — شارة تشغيل على خلفية
    // هادية، والتشغيل نفسه في صفحة المنشور بالدوسة.
    if (mediaPath && mediaType === 'image') {
      postMediaUrl(mediaPath).then((u) => {
        if (live) setMediaState({ key: fetchKey, value: u });
      });
    }
    return () => {
      live = false;
    };
  }, [post, mediaPath, mediaType, fetchKey]);

  const textColor = mine ? '#ffffff' : colors.text;
  const mutedColor = mine ? 'rgba(255,255,255,0.82)' : colors.muted;

  if (post === undefined) {
    return (
      <View style={[styles.card, mine && styles.cardMine, styles.center]}>
        <ActivityIndicator color={mine ? '#ffffff' : colors.accent} />
      </View>
    );
  }

  if (!post) {
    return (
      <View style={[styles.card, mine && styles.cardMine, styles.unavailable]}>
        <Ionicons name="eye-off-outline" size={20} color={mutedColor} />
        <Text style={[styles.unavailableText, { color: mutedColor }]}>
          {t('chats.postUnavailable')}
        </Text>
      </View>
    );
  }

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onLongPress={onLongPress}
      onPress={() =>
        router.push({ pathname: '/post/[id]', params: { id: post.id } })
      }
      style={[styles.card, mine && styles.cardMine]}>
      <View style={styles.header}>
        <Avatar uri={avatar} name={post.shown_name} size={32} />
        <View style={styles.headerText}>
          <Text
            style={[styles.name, { color: textColor }]}
            numberOfLines={1}>
            {post.shown_name}
          </Text>
          {post.username ? (
            <Text
              style={[styles.username, { color: mutedColor }]}
              numberOfLines={1}>
              @{post.username}
            </Text>
          ) : null}
        </View>
        <Text style={[styles.kind, { color: mutedColor }]}>
          {t('chats.post')}
        </Text>
      </View>
      {mediaType === 'image' || mediaType === 'video' ? (
        <View style={[styles.mediaWrap, mine && styles.mediaWrapMine]}>
          {mediaUrl && mediaType === 'image' ? (
            <ExpoImage
              source={{ uri: mediaUrl }}
              style={styles.media}
              contentFit="contain"
              cachePolicy="memory-disk"
              allowDownscaling
              recyclingKey={mediaUrl}
            />
          ) : (
            <View style={[styles.media, styles.mediaPlaceholder]}>
              <Ionicons
                name={
                  mediaType === 'video' ? 'videocam-off-outline' : 'image-outline'
                }
                size={26}
                color={mutedColor}
              />
            </View>
          )}
        </View>
      ) : mediaType === 'voice' ? (
        <View style={styles.voiceRow}>
          <Ionicons name="mic-outline" size={20} color={mutedColor} />
          <Text style={[styles.voiceText, { color: mutedColor }]}>
            {t('chats.voiceNote')}
            {post.voice_duration
              ? ` · ${Math.floor(post.voice_duration / 60)}:${String(
                  Math.floor(post.voice_duration % 60),
                ).padStart(2, '0')}`
              : ''}
          </Text>
        </View>
      ) : null}
      {post.body ? (
        <Text
          style={[styles.body, { color: textColor }]}
          numberOfLines={4}>
          {post.body}
        </Text>
      ) : null}
    </TouchableOpacity>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      width: 248,
      maxWidth: '100%',
      // زجاجي ناعم (شكل ٣): سطح شفاف وحد رفيع، وعلى فقاعتي
      // أفتح (cardMine) — بلا بنفسجي
      borderRadius: 16,
      backgroundColor: colors.surfaceLight,
      borderWidth: 1,
      borderColor: colors.surface,
      padding: spacing.sm,
      gap: spacing.xs,
    },
    cardMine: { backgroundColor: 'rgba(255,255,255,0.16)' },
    center: { minHeight: 96, alignItems: 'center', justifyContent: 'center' },
    unavailable: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      minHeight: 56,
    },
    unavailableText: { fontSize: fonts.sizes.sm, fontWeight: '600' },
    header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    headerText: { flex: 1, minWidth: 0 },
    name: { fontSize: fonts.sizes.sm, fontWeight: '700' },
    username: { fontSize: fonts.sizes.xs, marginTop: 1 },
    kind: { fontSize: fonts.sizes.xs, fontWeight: '600' },
    // إطار هادي: الصورة كاملة (contain) والخلفية تملأ الفراغ
    // حوالينها بدل قصّها — على فقاعتي أفتح سنة (mediaWrapMine)
    mediaWrap: {
      borderRadius: radius.md,
      overflow: 'hidden',
      backgroundColor: colors.surfaceLight,
    },
    mediaWrapMine: { backgroundColor: 'rgba(255,255,255,0.10)' },
    media: { width: '100%', height: 176 },
    mediaPlaceholder: {
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surfaceLight,
    },
    playBadge: {
      position: 'absolute',
      alignSelf: 'center',
      top: '50%',
      marginTop: -21,
      width: 42,
      height: 42,
      borderRadius: 21,
      backgroundColor: 'rgba(0,0,0,0.45)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    voiceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingVertical: spacing.xs,
    },
    voiceText: { fontSize: fonts.sizes.sm, fontWeight: '600' },
    body: { fontSize: fonts.sizes.md, lineHeight: 20 },
  });
