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
import { fetchNotifications, markAllNotificationsRead } from '../services/wallet';
import { fonts, radius, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
const ICONS: Record<AppNotification['type'], GlassIconName> = {
  new_message: 'chatbubble-outline',
  voice_note: 'mic-outline',
  gift_received: 'gift-outline',
  purchase_success: 'diamond-outline',
  account: 'person-outline',
  security: 'shield-outline',
  app_update: 'sparkles-outline',
  post_like: 'heart-outline',
  post_comment: 'chatbox-outline',
};

/** صف إشعار واحد — مكون مستقل عشان يترسم في الـ FlatList (موبايل)
 *  وفي قايمة الـ View العادية (ويب) من غير تكرار الـ JSX. */
function NotificationRow({
  item,
  onOpen,
  text,
}: {
  item: AppNotification;
  onOpen: (n: AppNotification) => void;
  text: string;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <TouchableOpacity style={styles.row} onPress={() => onOpen(item)}>
      <GlassIconChip name={ICONS[item.type]} size={18} />
      <View style={{ flex: 1 }}>
        <Text
          style={{
            color: colors.text,
            fontSize: fonts.sizes.md,
            fontFamily: item.is_read
              ? fonts.families.jakarta
              : fonts.families.jakartaBold,
          }}>
          {text}
        </Text>
        <Text
          style={{
            color: colors.faint,
            fontSize: fonts.sizes.xs,
            fontFamily: fonts.families.inter,
          }}>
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
  // محادثات مجهولة من الصفوف المعروضة — لعلامة 🕶 في قايمة الإشعارات
  const [anonConvs, setAnonConvs] = React.useState<ReadonlySet<string>>(
    new Set(),
  );

  const load = useCallback(async () => {
    if (!me) return;
    setItems(await fetchNotifications(me.id));
  }, [me]);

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

  useEffect(() => {
    // عند مغادرة الشاشة تُعلّم الكل كمقروء
    return () => {
      if (me) markAllNotificationsRead(me.id);
    };
  }, [me]);

  // علامة 🕶 للشات المجهول في قايمة الإشعارات (اختيار أليكس 2026-12-01):
  // نطاق كل محادثة بيتجاب مرة واحدة للصفوف المعروضة.
  useEffect(() => {
    const ids = Array.from(
      new Set(
        items
          .filter(
            (n) =>
              n.type === 'new_message' ||
              n.type === 'voice_note' ||
              n.type === 'gift_received',
          )
          .map((n) => n.payload.conversation_id)
          .filter((cid): cid is string => typeof cid === 'string'),
      ),
    );
    if (ids.length === 0) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('conversations')
        .select('id, scope')
        .in('id', ids);
      if (cancelled) return;
      setAnonConvs(
        new Set(
          (data ?? []).filter((c) => c.scope === 'anonymous').map((c) => c.id),
        ),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [items]);

  const textFor = (n: AppNotification): string => {
    // إشعارات الحساب بأنواع فرعية (دفع/تبادل/دعوات/مسابقة/إدارة)
    if (n.type === 'account' && typeof n.payload.kind === 'string') {
      const kind = n.payload.kind as string;
      if (kind === 'payment_rejected') {
        return t('notifications.paymentRejected', {
          reason: String(n.payload.reason ?? ''),
        });
      }
      if (kind === 'payment_order') return t('notifications.paymentOrder');
      if (kind === 'transfer_received') {
        return t('notifications.transferReceived', {
          amount: Number(n.payload.amount ?? 0),
        });
      }
      if (kind === 'referral_reward') {
        return t('notifications.referralReward', {
          amount: Number(n.payload.amount ?? 0),
        });
      }
      if (kind === 'referral_welcome') {
        return t('notifications.referralWelcome', {
          amount: Number(n.payload.amount ?? 0),
        });
      }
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
      if (kind === 'contest_win') {
        return t('notifications.contestWin', {
          amount: Number(n.payload.amount ?? 0),
        });
      }
      if (kind === 'admin_grant') {
        return t('notifications.adminGrant', {
          amount: Number(n.payload.amount ?? 0),
        });
      }
    }
    switch (n.type) {
      case 'gift_received':
        return t('notifications.giftReceived', {
          gift: t(`gifts.${String(n.payload.gift ?? '')}`, { defaultValue: '🎁' }),
        });
      case 'purchase_success':
        return t('notifications.purchaseSuccess', {
          gems: Number(n.payload.gems ?? 0),
        });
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

  // نفس نص الإشعار، مسبوقًا بـ 🕶 لو الرسالة من شات مجهول.
  const textWithMark = (n: AppNotification): string => {
    const cid = n.payload.conversation_id;
    const text = textFor(n);
    return typeof cid === 'string' && anonConvs.has(cid)
      ? `🕶 ${text}`
      : text;
  };

  const open = (n: AppNotification) => {
    const cid = n.payload.conversation_id;
    if ((n.type === 'new_message' || n.type === 'voice_note') && typeof cid === 'string') {
      // via=notification: الشات بيتفتح زي ما هو (الشات اللي الرسالة فيه)
      router.push({ pathname: '/chat/[id]', params: { id: cid, via: 'notification' } });
    }
    const pid = n.payload.post_id;
    if (
      n.type === 'account' &&
      typeof n.payload.kind === 'string' &&
      (n.payload.kind === 'post_like' ||
        n.payload.kind === 'post_comment' ||
        n.payload.kind === 'post_new') &&
      typeof pid === 'string'
    ) {
      router.push({ pathname: '/post/[id]', params: { id: pid } });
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
    }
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
              text={textWithMark(item)}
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
          <NotificationRow item={item} onOpen={open} text={textWithMark(item)} />
        )}
      />
      )}
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  enableBtn: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.full,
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
  enableBtnText: { color: colors.text, fontFamily: fonts.families.jakartaBold, fontSize: fonts.sizes.sm },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontFamily: fonts.families.jakartaBold,
    marginVertical: spacing.md,
  },
  empty: { color: colors.muted, textAlign: 'center', marginTop: spacing.xl, fontFamily: fonts.families.jakarta },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    borderRadius: radius.lg,
  },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.primary },
});
