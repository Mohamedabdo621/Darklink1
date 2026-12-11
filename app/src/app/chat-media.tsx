// DARKLINK — الوسائط المشتركة في محادثة (شبكة صور وفيديوهات)
// بتتفتح من قائمة الـ 3 نقط في الهيدر — الدوس على عنصر بيفتح العارض بملء الشاشة
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  I18nManager,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, radius, spacing } from '../theme';
import { decryptedMediaUri, fetchConversationMedia } from '../services/chat';
import { useAuth } from '../contexts/AuthContext';
import type { Message } from '../lib/types';

export default function ChatMedia() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { activeIdentityId } = useAuth();
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const [items, setItems] = useState<Message[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  // ع4: الجلب محمي بـ try/catch مع حالة خطأ وزر إعادة محاولة —
  // بدل الشاشة الفاضية لما الشبكة تقع.
  const load = useCallback(async () => {
    if (!conversationId) return;
    setLoading(true);
    setError(false);
    try {
      const msgs = await fetchConversationMedia(conversationId, activeIdentityId);
      setItems(msgs);
      const map: Record<string, string> = {};
      const failedMap: Record<string, boolean> = {};
      await Promise.all(
        msgs.map(async (m) => {
          if (m.media_path) {
            // المشفرة بتتفك لملف محلي، والعادية رابط موقّع زي قبل كده.
            const u = await decryptedMediaUri(m, activeIdentityId);
            if (u) map[m.id] = u;
            else failedMap[m.id] = true;
          }
        }),
      );
      setUrls(map);
      setFailed(failedMap);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [conversationId, activeIdentityId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // البند 46: إعادة محاولة حلّ رابط بلاطة واحدة فشلت
  const retryResolve = useCallback(
    async (m: Message) => {
      const u = await decryptedMediaUri(m, activeIdentityId);
      if (!u) return;
      setUrls((prev) => ({ ...prev, [m.id]: u }));
      setFailed((prev) => {
        const next = { ...prev };
        delete next[m.id];
        return next;
      });
    },
    [activeIdentityId],
  );

  const open = useCallback(
    (m: Message) => {
      const url = urls[m.id];
      // البند 46: الدوس على بلاطة لسه متحلّتش بيعيد المحاولة
      if (!url) {
        void retryResolve(m);
        return;
      }
      router.push({
        pathname: '/media-viewer',
        params: { url, type: m.type },
      });
    },
    [urls, retryResolve],
  );

  if (loading) {
    return (
      <View style={[styles.root, styles.center]}>
        <Text style={{ color: colors.muted }}>{t('common.loading')}</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={[styles.root, styles.center]}>
        <Text style={{ color: colors.muted, fontSize: fonts.sizes.md, marginBottom: spacing.md }}>
          {t('common.error')}
        </Text>
        <TouchableOpacity onPress={() => void load()} hitSlop={8}>
          <Text style={{ color: colors.primaryBright, fontWeight: '700', fontSize: fonts.sizes.md }}>
            {t('common.retry')}
          </Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} hitSlop={8}>
          <Ionicons
            name={I18nManager.isRTL ? 'chevron-forward' : 'chevron-back'}
            size={24}
            color={colors.text}
          />
        </TouchableOpacity>
        <Text style={styles.title}>{t('chat.menuMedia')}</Text>
      </View>
      {items.length === 0 ? (
        <View style={styles.center}>
          <Text style={{ color: colors.muted, fontSize: fonts.sizes.md }}>
            {t('chat.noMedia')}
          </Text>
        </View>
      ) : (
        <FlatList
          data={items}
          numColumns={3}
          keyExtractor={(m) => m.id}
          contentContainerStyle={styles.grid}
          renderItem={({ item }) => (
            <TouchableOpacity style={styles.tile} onPress={() => open(item)}>
              {urls[item.id] ? (
                <Image
                  source={{ uri: urls[item.id] }}
                  style={styles.thumb}
                  resizeMode="cover"
                />
              ) : failed[item.id] ? (
                <View style={[styles.thumb, styles.tileState]}>
                  <Ionicons name="refresh-outline" size={24} color={colors.muted} />
                </View>
              ) : (
                <View style={[styles.thumb, styles.tileState]}>
                  <ActivityIndicator color={colors.muted} />
                </View>
              )}
              {item.type === 'video' ? (
                <View style={styles.playBadge}>
                  <Ionicons name="play" size={22} color={colors.white} />
                </View>
              ) : null}
            </TouchableOpacity>
          )}
        />
      )}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: 'transparent', paddingTop: 44 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.sm,
    },
    backBtn: { paddingHorizontal: 6, paddingVertical: 2 },
    title: {
      color: colors.text,
      fontSize: fonts.sizes.lg,
      fontWeight: fonts.weights.bold,
    },
    grid: { padding: spacing.xs },
    tile: { flex: 1 / 3, aspectRatio: 1, padding: 2 },
    thumb: {
      width: '100%',
      height: '100%',
      borderRadius: radius.sm,
      backgroundColor: colors.surfaceLight,
    },
    tileState: {
      backgroundColor: colors.surfaceLight,
      alignItems: 'center',
      justifyContent: 'center',
    },
    playBadge: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      start: 0,
      end: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
