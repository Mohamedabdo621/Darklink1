// DARKLINK — الوسائط المشتركة في محادثة (شبكة صور وفيديوهات)
// بتتفتح من قائمة الـ 3 نقط في الهيدر — الدوس على عنصر بيفتح العارض بملء الشاشة
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Image,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { isAppRTL } from '../lib/direction';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, spacing } from '../theme';
import { Skeleton } from '../components/ui';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { decryptedMediaUri, fetchConversationMedia } from '../services/chat';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import type { Message } from '../lib/types';
import { VIDEO_ENABLED } from '../lib/featureFlags';
import { VideoPlaceholder } from '../components/VideoPlaceholder';

/** منع تحميل الوسائط — نفس قاعدة شاشة الشات بالظبط: العلم العام
 *  أو قائمة المحظور عنهم. قراءة العلم بس كانت بتسيب التحميل شغال
 *  من الوسائط المشتركة لو المنع متسجل في القائمة. */
function isDownloadBlocked(row: {
  media_download_blocked?: boolean;
  media_download_blocked_for?: string[];
} | null | undefined): boolean {
  return (
    row?.media_download_blocked === true ||
    (row?.media_download_blocked_for ?? []).length > 0
  );
}

export default function ChatMedia() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { activeIdentityId } = useAuth();
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  const [items, setItems] = useState<Message[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  // مقفول افتراضيًا لحد ما حالة المنع تتأكد من الخادم — فشل الجلب
  // ما يفتحش التحميل بالغلط
  const [downloadBlocked, setDownloadBlocked] = useState(true);

  useEffect(() => {
    if (!conversationId) return;
    (async () => {
      // select('*') زي شاشة الشات: عمود القائمة اختياري في المخطط،
      // وتسميته صراحة كانت هتوقع الاستعلام كله لو مش موجود
      const { data: conv } = await supabase
        .from('conversations')
        .select('*')
        .eq('id', conversationId)
        .maybeSingle();
      if (conv) setDownloadBlocked(isDownloadBlocked(conv));
      // مرة واحدة مستبعدة من الخدمة، وفلتر تاني هنا دفاعيًا
      const msgs = (await fetchConversationMedia(conversationId, activeIdentityId)).filter(
        (m) => !m.view_once,
      );
      setItems(msgs);
      const map: Record<string, string> = {};
      await Promise.all(
        msgs.map(async (m) => {
          if (m.media_path && (VIDEO_ENABLED || m.type !== 'video')) {
            // المشفرة بتتفك لملف محلي، والعادية رابط موقّع زي قبل كده.
            const u = await decryptedMediaUri(m, activeIdentityId);
            if (u) map[m.id] = u;
          }
        }),
      );
      setUrls(map);
      setLoading(false);
    })();
  }, [conversationId, activeIdentityId]);

  // الطرف التاني فعّل/لغى منع التحميل والشبكة مفتوحة — يسري فورًا
  // زي شاشة الشات، من غير ما نستنى إعادة فتح الشاشة
  useEffect(() => {
    if (!conversationId) return;
    const channel = supabase
      .channel(`chat-media-dl-${conversationId}-${Math.random().toString(36).slice(2)}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'conversations',
          filter: `id=eq.${conversationId}`,
        },
        (payload) => {
          const row = payload.new as {
            media_download_blocked?: boolean;
            media_download_blocked_for?: string[];
          };
          if ('media_download_blocked' in row || 'media_download_blocked_for' in row) {
            setDownloadBlocked(isDownloadBlocked(row));
          }
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [conversationId]);

  const open = useCallback(
    (m: Message) => {
      // الفيديو متوقف مؤقتًا: بلاطة الفيديو عنصر نائب لا يفتح عارضًا
      if (!VIDEO_ENABLED && m.type === 'video') return;
      const url = urls[m.id];
      if (!url) return;
      router.push({
        pathname: '/media-viewer',
        params: { url, type: m.type, downloadable: downloadBlocked ? '0' : '1' },
      });
    },
    [urls, downloadBlocked],
  );

  if (loading) {
    return (
      <View style={[styles.root, { paddingTop: insets.top + spacing.sm }]}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>{t('chat.menuMedia')}</Text>
        </View>
        <View style={styles.skeletonGrid}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} height={110} style={styles.skeletonTile} />
          ))}
        </View>
      </View>
    );
  }

  return (
    <View
      style={[styles.root, { paddingTop: insets.top + spacing.sm }]}
      // على الويب: منع قائمة «حفظ الصورة» بالزر الأيمن من الشبكة
      // نفسها وقت منع التحميل — زي العارض بالظبط
      {...(downloadBlocked && Platform.OS === 'web'
        ? { onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault() }
        : {})}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.title}>{t('chat.menuMedia')}</Text>
      </View>
      {items.length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="images-outline" size={40} color={colors.faint} />
          <Text style={{ color: colors.muted, fontSize: fonts.sizes.md, marginTop: spacing.sm }}>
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
              {!VIDEO_ENABLED && item.type === 'video' ? (
                <VideoPlaceholder compact style={styles.thumb} />
              ) : urls[item.id] ? (
                <Image
                  source={{ uri: urls[item.id] }}
                  style={styles.thumb}
                  resizeMode="cover"
                />
              ) : (
                <View style={[styles.thumb, styles.tileLoading]} />
              )}
              {item.type === 'video' && VIDEO_ENABLED ? (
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
    root: { flex: 1, backgroundColor: colors.bg },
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
    grid: { padding: 1 },
    tile: { flex: 1 / 3, aspectRatio: 1, padding: 1 },
    /** شبكة بزوايا حادة بلا إطارات */
    thumb: {
      width: '100%',
      height: '100%',
      backgroundColor: colors.surfaceLight,
    },
    skeletonGrid: { flexDirection: 'row', flexWrap: 'wrap', padding: 1 },
    skeletonTile: { width: '33.333%', borderRadius: 0 },
    tileLoading: { backgroundColor: colors.surfaceLight },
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
