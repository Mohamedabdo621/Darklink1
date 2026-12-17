// DARKLINK — بطاقة بوست مشترك في الشات (2026-12-17، بدل رابط الموقع):
// صورة/فيديو البوست فوق (4:5 زي النموذج)، وبعده صاحب البوست ونصه.
// الدوسة بتفتح البوست الأصلي. لو المنشور مش متاح للمستلم دلوقتي
// (محذوف/مخفي/حساب خاص/حظر) الخادم بيرجع null فتظهر «مش متاح».
import React, { useEffect, useMemo, useState } from 'react';
import { Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Avatar } from './Avatar';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts } from '../theme';
import type { SharedPost } from '../lib/types';
import { fetchSharedPost } from '../services/chat';
import { avatarSignedUrl } from '../services/profile';
import { postMediaUrl } from '../services/timeline';

export function SharedPostCard({
  postId,
  onLongPress,
}: {
  postId: string;
  onLongPress?: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  // undefined = لسه بتتجاب، null = مش متاح
  const [post, setPost] = useState<SharedPost | null | undefined>(undefined);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetchSharedPost(postId).then((p) => {
      if (live) setPost(p);
    });
    return () => {
      live = false;
    };
  }, [postId]);

  useEffect(() => {
    let live = true;
    if (post?.media_path && post.media_type === 'image') {
      postMediaUrl(post.media_path).then((u) => {
        if (live) setMediaUrl(u);
      });
    }
    if (post?.avatar_url) {
      avatarSignedUrl(post.avatar_url).then((u) => {
        if (live) setAvatarUrl(u);
      });
    }
    return () => {
      live = false;
    };
  }, [post?.media_path, post?.media_type, post?.avatar_url]);

  if (post === undefined) {
    return (
      <View style={[styles.card, styles.loadingCard]}>
        <Ionicons name="document-text-outline" size={22} color={colors.muted} />
        <Text style={styles.loadingText}>…</Text>
      </View>
    );
  }

  if (post === null) {
    return (
      <View style={[styles.card, styles.unavailableCard]}>
        <Ionicons name="eye-off-outline" size={20} color={colors.muted} />
        <Text style={styles.unavailableText}>{t('chats.sharedPostUnavailable')}</Text>
      </View>
    );
  }

  const isVideo = post.media_type === 'video';
  const isVoice = post.media_type === 'voice';
  const duration =
    post.voice_duration != null
      ? `${Math.floor(post.voice_duration / 60)}:${String(
          Math.floor(post.voice_duration % 60),
        ).padStart(2, '0')}`
      : null;

  return (
    <TouchableOpacity
      style={styles.card}
      activeOpacity={0.85}
      onLongPress={onLongPress}
      onPress={() =>
        router.push({ pathname: '/post/[id]', params: { id: post.id } })
      }>
      {isVideo || (post.media_type === 'image' && mediaUrl) ? (
        <View style={styles.thumb}>
          {mediaUrl ? (
            <Image source={{ uri: mediaUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          ) : null}
          {isVideo ? (
            <>
              <View style={styles.playBadge}>
                <Ionicons name="play" size={24} color={colors.white} />
              </View>
              {duration ? <Text style={styles.duration}>{duration}</Text> : null}
            </>
          ) : null}
        </View>
      ) : null}
      <View style={styles.who}>
        <Avatar uri={avatarUrl} name={post.shown_name} size={26} />
        <Text style={styles.whoName} numberOfLines={1}>
          {post.shown_name}
        </Text>
        {post.username ? (
          <Text style={styles.whoUsername} numberOfLines={1}>
            @{post.username}
          </Text>
        ) : null}
      </View>
      {isVoice ? (
        <View style={styles.voiceRow}>
          <Ionicons name="mic-outline" size={16} color={colors.accent} />
          <Text style={styles.bodyText}>
            {t('chats.voiceNote')}
            {duration ? ` · ${duration}` : ''}
          </Text>
        </View>
      ) : null}
      {post.body ? (
        <Text style={styles.bodyText} numberOfLines={3}>
          {post.body}
        </Text>
      ) : null}
    </TouchableOpacity>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    card: {
      width: 240,
      borderRadius: 20,
      overflow: 'hidden',
      backgroundColor: colors.sheet,
      paddingBottom: 12,
    },
    loadingCard: {
      minHeight: 92,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingBottom: 0,
    },
    loadingText: { color: colors.muted, fontSize: fonts.sizes.md },
    unavailableCard: {
      minHeight: 72,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingHorizontal: 14,
      paddingBottom: 0,
    },
    unavailableText: { color: colors.muted, fontSize: fonts.sizes.sm, fontWeight: '600' },
    thumb: {
      aspectRatio: 4 / 5,
      backgroundColor: colors.surfaceLight,
      alignItems: 'center',
      justifyContent: 'center',
    },
    playBadge: {
      width: 54,
      height: 54,
      borderRadius: 27,
      backgroundColor: 'rgba(0,0,0,0.45)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    duration: {
      position: 'absolute',
      bottom: 10,
      end: 10,
      backgroundColor: 'rgba(0,0,0,0.55)',
      color: colors.white,
      fontSize: 12,
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 999,
      overflow: 'hidden',
    },
    who: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      paddingTop: 10,
    },
    whoName: { color: colors.text, fontSize: 13, fontWeight: '700', flexShrink: 1 },
    whoUsername: { color: colors.muted, fontSize: 12, flexShrink: 1 },
    voiceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingTop: 6,
    },
    bodyText: {
      color: colors.text,
      fontSize: 13,
      lineHeight: 19,
      paddingHorizontal: 12,
      paddingTop: 2,
    },
  });
