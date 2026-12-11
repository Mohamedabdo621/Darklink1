import React, { useCallback, useEffect, useMemo } from 'react';
import { FlatList, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Screen } from '../components/ui';
import { GlassIconChip, type GlassIconName } from '../components/GlassIconButton';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import type { AppNotification } from '../lib/types';
import { registerPushToken, requestNotificationPermission } from '../services/push';
import { fetchNotifications, markNotificationRead } from '../services/notifications';
import { fetchLastMessage } from '../services/chat';
import { fetchPublicProfile } from '../services/social';
import { fonts, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
const ICONS: Record<AppNotification['type'], GlassIconName> = {
  new_message: 'chatbubble-outline',
  voice_note: 'mic-outline',
  account: 'person-outline',
  security: 'shield-outline',
  app_update: 'sparkles-outline',
  post_like: 'heart-outline',
  post_comment: 'chatbox-outline',
};

/** صف إشعار واحد — مكون مستقل عشان يترسم في الـ FlatList (موبايل)
 *  وفي قايمة الـ View العادية (ويب) من غير تكرار الـ JSX.
 *  البند 5: الصف بيعرض اسم المرسل + معاينة قصيرة بدل «رسالة جديدة»
 *  العامة؛ والصفوف غير المقروءة ليها تظليل خفيف. */
function NotificationRow({
  item,
  onOpen,
  title,
  preview,
}: {
  item: AppNotification;
  onOpen: (n: AppNotification) => void;
  title: string;
  preview: string | null;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <TouchableOpacity
      style={[styles.row, !item.is_read && styles.rowUnread]}
      onPress={() => onOpen(item)}>
      <GlassIconChip
        name={ICONS[item.type]}
        size={18}
        style={{ backgroundColor: 'rgba(168,85,247,0.12)' }}
      />
      <View style={{ flex: 1 }}>
        <Text
          style={{
            color: colors.text,
            fontSize: fonts.sizes.md,
            fontWeight: item.is_read ? '400' : '700',
          }}
          numberOfLines={1}>
          {title}
        </Text>
        {preview ? (
          <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm }} numberOfLines={1}>
            {preview}
          </Text>
        ) : null}
        <Text style={{ color: colors.muted, fontSize: fonts.sizes.xs }}>
          {new Date(item.created_at).toLocaleString()}
        </Text>
      </View>
      {!item.is_read ? <View style={styles.dot} /> : null}
    </TouchableOpacity>
  );
}

export default function Notifications() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile: me } = useAuth();
  const [items, setItems] = React.useState<AppNotification[]>([]);
  /** البند 5: اسم المرسل + معاينة لكل إشعار — الـ payload فيه
   *  sender_id/conversation_id بس، فالاسم والمعاينة بيتحلّوا هنا */
  const [enriched, setEnriched] = React.useState<
    Record<string, { name?: string; preview?: string }>
  >({});
  const load = useCallback(async () => {
    if (!me) return;
    setItems(await fetchNotifications(me.id));
  }, [me]);

  // إثراء القايمة: اسم المرسل من الـ payload، ومعاينة آخر رسالة
  // لإشعارات الرسايل — بالتوازي، مرة واحدة بعد كل تحميل
  useEffect(() => {
    if (items.length === 0) return;
    let live = true;
    (async () => {
      const out: Record<string, { name?: string; preview?: string }> = {};
      await Promise.all(
        items.map(async (n) => {
          const senderId = (n.payload.sender_id ??
            n.payload.from_user_id ??
            n.payload.author_id) as string | undefined;
          if (senderId) {
            const pub = await fetchPublicProfile(senderId);
            if (pub) out[n.id] = { ...out[n.id], name: pub.shown_name };
          }
          if (
            (n.type === 'new_message' || n.type === 'voice_note') &&
            typeof n.payload.conversation_id === 'string'
          ) {
            const last = await fetchLastMessage(n.payload.conversation_id);
            if (last?.body) {
              out[n.id] = { ...out[n.id], preview: last.body.slice(0, 80) };
            } else if (n.type === 'voice_note') {
              out[n.id] = { ...out[n.id], preview: t('notifications.voiceNote') };
            }
          }
        }),
      );
      if (live) setEnriched(out);
    })();
    return () => {
      live = false;
    };
  }, [items, t]);

  useEffect(() => {
    // تحميل الإشعارات عند الفتح (نمط جلب بيانات قياسي)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    if (!me) return;
    // اسم فريد لكل اشتراك — نفس سبب الإصلاح في شاشة الشات
    const channel = supabase
      .channel(`notifications-live-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${me.id}`,
        },
        () => load(),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [me, load]);

  /** البند 67: مفيش تعليم جماعي عند مغادرة الشاشة — الإشعار
   *  بيتعلّم كمقروء لما يتفتح بس (في open). */

  const textFor = (n: AppNotification): string => {
    // إشعارات الحساب بأنواع فرعية (منشورات/ستوريهات)
    if (n.type === 'account' && typeof n.payload.kind === 'string') {
      const kind = n.payload.kind as string;
      if (kind === 'post_like') {
        return t('notifications.postLike');
      }
      if (kind === 'post_comment') {
        return t('notifications.postComment');
      }
      if (kind === 'post_new') {
        return t('notifications.postNew');
      }
      if (kind === 'story_like') {
        return t('notifications.storyLike');
      }
      if (kind === 'story_comment') {
        return t('notifications.storyComment');
      }
    }
    switch (n.type) {
      case 'voice_note':
        return t('notifications.voiceNote');
      case 'new_message':
        return t('notifications.newMessage');
      case 'security':
        return t('notifications.security');
      case 'app_update':
        return t('notifications.appUpdate');
      default:
        return t('notifications.account');
    }
  };


  const open = (n: AppNotification) => {
    // البند 67: الإشعار بيتعلّم كمقروء لما يتفتح — مش عند مغادرة الشاشة
    if (!n.is_read) {
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)));
      void markNotificationRead(n.id);
    }
    const cid = n.payload.conversation_id;
    if ((n.type === 'new_message' || n.type === 'voice_note') && typeof cid === 'string') {
      // via=notification: الشات بيتفتح زي ما هو (الشات اللي الرسالة فيه)
      router.push({ pathname: '/chat/[id]', params: { id: cid, via: 'notification' } });
      return;
    }
    const pid = n.payload.post_id;
    // البند 67: إشعارات الإعجاب/التعليق (نوع أعلى كمان) بتفتح البوست
    if (
      (n.type === 'post_like' || n.type === 'post_comment') &&
      typeof pid === 'string'
    ) {
      router.push({ pathname: '/post/[id]', params: { id: pid } });
      return;
    }
    if (
      n.type === 'account' &&
      typeof n.payload.kind === 'string' &&
      (n.payload.kind === 'post_like' ||
        n.payload.kind === 'post_comment' ||
        n.payload.kind === 'post_new') &&
      typeof pid === 'string'
    ) {
      router.push({ pathname: '/post/[id]', params: { id: pid } });
      return;
    }
    const authorId = n.payload.author_id;
    if (
      n.type === 'account' &&
      typeof n.payload.kind === 'string' &&
      (n.payload.kind === 'story_like' || n.payload.kind === 'story_comment') &&
      typeof authorId === 'string'
    ) {
      const sid = n.payload.story_id;
      router.push({
        pathname: '/story-viewer',
        params:
          typeof sid === 'string'
            ? { userId: authorId, storyId: sid }
            : { userId: authorId },
      });
      return;
    }
    // البند 67: تنبيه الأمان بيفتح مركز الثقة؛ تحديث التطبيق
    // بيفتح الإعدادات (مفيش شاشة تحديث منفصلة) — مفيش دوسة ميتة
    if (n.type === 'security') {
      router.push('/trust-center');
      return;
    }
    if (n.type === 'app_update') {
      router.push('/settings');
    }
  };

  /** عنوان الصف (البند 5): اسم المرسل لو معروف، وإلا النص العام */
  const titleFor = (n: AppNotification): string =>
    enriched[n.id]?.name ?? textFor(n);
  /** معاينة الصف (البند 5): نص الرسالة/نوع الإشعار تحت الاسم */
  const previewFor = (n: AppNotification): string | null => {
    if (enriched[n.id]?.name) return enriched[n.id]?.preview ?? textFor(n);
    return null;
  };

  return (
    <Screen>
      <Text style={styles.title}>{t('notifications.title')}</Text>
      <TouchableOpacity
        style={styles.enableBtn}
        onPress={async () => {
          const ok = await requestNotificationPermission();
          if (ok && me) await registerPushToken(me.id);
        }}>
        <View style={styles.enableBtnContent}>
          <GlassIconChip name="notifications-outline" size={14} />
          <Text style={styles.enableBtnText}>{t('notifications.enablePush')}</Text>
        </View>
      </TouchableOpacity>
      {Platform.OS === 'web' ? (
        <View style={{ paddingBottom: 86 }}>
          {items.map((item) => (
            <NotificationRow
              key={item.id}
              item={item}
              onOpen={open}
              title={titleFor(item)}
              preview={previewFor(item)}
            />
          ))}
          {items.length === 0 ? (
            <Text style={styles.empty}>{t('notifications.empty')}</Text>
          ) : null}
        </View>
      ) : (
      <FlatList
        data={items}
        keyExtractor={(n) => n.id}
        ListEmptyComponent={() => (
          <Text style={styles.empty}>{t('notifications.empty')}</Text>
        )}
        renderItem={({ item }) => (
          <NotificationRow
            item={item}
            onOpen={open}
            title={titleFor(item)}
            preview={previewFor(item)}
          />
        )}
      />
      )}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  /** البند 5: بطاقة التفعيل بحد واضح */
  enableBtn: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  enableBtnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  enableBtnText: { color: colors.text, fontWeight: '700', fontSize: fonts.sizes.sm },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    marginVertical: spacing.md,
  },
  empty: { color: colors.muted, textAlign: 'center', marginTop: spacing.xl },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.stroke,
  },
  /** البند 5: تظليل خفيف للصفوف غير المقروءة */
  rowUnread: { backgroundColor: colors.surface },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.accent },
});
