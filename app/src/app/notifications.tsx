import React, { useCallback, useEffect, useMemo } from 'react';
import { Platform, SectionList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router } from 'expo-router';
import { appAlert } from '../lib/dialog';
import { formatTimeAr } from '../lib/format';
import { useTranslation } from 'react-i18next';
import { RetryState, Screen, Skeleton } from '../components/ui';
import { Ionicons } from '@expo/vector-icons';
import { GlassIconChip, type GlassIconName } from '../components/GlassIconButton';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import type { AppNotification } from '../lib/types';
import { registerPushToken, requestNotificationPermission } from '../services/push';
import {
  aggregateNotifications,
  fetchNotificationDetails,
  fetchNotifications,
  markNotificationsRead,
  type AggregatedNotification,
  type NotificationDetail,
} from '../services/notifications';
import { Avatar } from '../components/Avatar';
import { IntentionalPressable } from '../components/IntentionalPressable';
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
  follow_request: 'person-outline',
  follow_accepted: 'person-outline',
};

/** صف إشعار واحد — مكون مستقل عشان يترسم في الـ FlatList (موبايل)
 *  وفي قايمة الـ View العادية (ويب) من غير تكرار الـ JSX. */
function NotificationRow({
  item,
  count = 1,
  onOpen,
  text,
  icon,
  detail,
}: {
  item: AppNotification;
  count?: number;
  onOpen: (n: AppNotification) => void;
  text: string;
  icon: GlassIconName;
  detail?: NotificationDetail;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const actor = detail?.actor ?? null;
  return (
    <View style={styles.row}>
      {actor ? (
        <IntentionalPressable
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={actor.name}
          onPress={() =>
            router.push({ pathname: '/user/[id]', params: { id: actor.id } })
          }>
          <Avatar uri={actor.avatarUrl} name={actor.name} size={46} />
        </IntentionalPressable>
      ) : (
        <GlassIconChip name={icon} size={18} />
      )}
      <TouchableOpacity style={{ flex: 1 }} onPress={() => onOpen(item)}>
        <Text
          style={{
            color: colors.text,
            fontSize: fonts.sizes.md,
            fontWeight: item.is_read ? '400' : '700',
          }}>
          {text}
          {count > 1 ? ` · ${count}` : ''}
        </Text>
        {/* المقتطف جملة عادية هادية تحت الاسم بلا صندوق اقتباس؛
            الرسالة الصوتية وصفها في العنوان فقط («رسالة صوتية») بلا مقتطف */}
        {detail?.excerpt && detail.mediaKind !== 'voice' ? (
          <Text
            numberOfLines={2}
            style={{ color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 }}>
            {detail.excerpt}
          </Text>
        ) : null}
        <Text style={{ color: colors.faint, fontSize: fonts.sizes.xs, marginTop: 2 }}>
          {formatTimeAr(item.created_at, 'relative')}
        </Text>
      </TouchableOpacity>
      {!item.is_read ? <View style={styles.dot} /> : null}
    </View>
  );
}

export default function Notifications() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile: me } = useAuth();
  const [items, setItems] = React.useState<AggregatedNotification[]>([]);
  const [details, setDetails] = React.useState<Record<string, NotificationDetail>>({});
  const [loaded, setLoaded] = React.useState(false);
  /** فشل تحميل — خطأ صادق مع إعادة محاولة، مش «لا إشعارات»
   *  ولا هياكل للأبد؛ قائمة معروضة قبل كده بتفضل زي ما هي */
  const [loadError, setLoadError] = React.useState(false);
  const seenIdsRef = React.useRef<string[]>([]);
  const load = useCallback(async () => {
    if (!me) return;
    let list: AppNotification[];
    try {
      list = await fetchNotifications(me.id);
    } catch {
      // فشل الشبكة: القائمة القديمة تفضل معروضة بدل فراغ صالح؛
      // بلا قائمة، خطأ صريح + إعادة محاولة بدل هياكل أبدية
      setLoadError(true);
      return;
    }
    // نظام الإشعارات: رسائل كل محادثة مدخل واحد بعددها،
    // ورسائل الشات المفتوح ما تظهرش أصلًا
    const aggregated = aggregateNotifications(list);
    setItems(aggregated);
    seenIdsRef.current = aggregated.flatMap((a) => a.ids);
    setLoadError(false);
    setLoaded(true);
    // الفاعل والمقتطف يوصلوا بعد القائمة — الصف يترسم فوراً ثم يغتني
    fetchNotificationDetails(aggregated.map((a) => a.item), me.id)
      .then(setDetails)
      .catch(() => {});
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
    // عند المغادرة: اللي اتعرض فعلًا بس يتعلم مقروء — فتح أوفلاين
    // بلا قائمة ما يعلّمش حاجة ما اتشافتش.
    return () => {
      if (seenIdsRef.current.length) {
        void markNotificationsRead(seenIdsRef.current);
      }
    };
  }, [me]);

  const textFor = (n: AppNotification): string => {
    const name = details[n.id]?.actor?.name;
    if (name) {
      const kind = typeof n.payload.kind === 'string' ? n.payload.kind : null;
      if (n.type === 'voice_note' || details[n.id]?.mediaKind === 'voice')
        return t('notifications.voiceFrom', { name });
      if (details[n.id]?.mediaKind === 'image')
        return t('notifications.photoFrom', { name });
      if (details[n.id]?.mediaKind === 'video')
        return t('notifications.videoFrom', { name });
      if (details[n.id]?.mediaKind === 'post')
        return t('notifications.postFrom', { name });
      if (n.type === 'new_message') return t('notifications.messageFrom', { name });
      if (n.type === 'follow_request') return t('privacy.wantsToFollowYou', { name });
      if (n.type === 'follow_accepted') return t('privacy.followRequestAccepted', { name });
      if (kind === 'post_like') return t('notifications.postLikeBy', { name });
      if (kind === 'post_comment' || kind === 'post_comment_reply')
        return t('notifications.postCommentBy', { name });
      if (kind === 'post_new') return t('notifications.postNewBy', { name });
      if (kind === 'story_like') return t('notifications.storyLikeBy', { name });
      if (kind === 'story_comment')
        return t('notifications.storyCommentBy', { name });
    }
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


  /** أيقونة مرسومة لكل نوع إشعار — بديل الإيموجي اللي كان آخر النص */
  const iconFor = (n: AppNotification): GlassIconName => {
    if (n.type === 'account' && typeof n.payload.kind === 'string') {
      switch (n.payload.kind) {
        case 'post_like':
        case 'story_like':
          return 'heart-outline';
        case 'post_comment':
        case 'story_comment':
          return 'chatbubble-outline';
        case 'post_new':
          return 'create-outline';
      }
    }
    return ICONS[n.type];
  };

  const open = (n: AppNotification) => {
    if (n.type === 'follow_request') {
      router.push('/follow-requests');
      return;
    }
    if (n.type === 'follow_accepted') {
      // القابل هو actor_id في الحمولة — الضغط يفتح بروفايله
      const actorId =
        details[n.id]?.actor?.id ??
        (typeof n.payload.actor_id === 'string' ? n.payload.actor_id : null);
      if (actorId) {
        router.push({ pathname: '/user/[id]', params: { id: actorId } });
      }
      return;
    }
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

  // تجميع محلي من البيانات المحملة: جديد (غير مقروء) / اليوم / هذا الأسبوع / أقدم
  const sections = React.useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const weekAgo = startOfToday - 6 * 24 * 60 * 60 * 1000;
    const groups: { title: string; data: AggregatedNotification[] }[] = [
      { title: t('misc.newGroup'), data: [] },
      { title: t('misc.todayGroup'), data: [] },
      { title: t('misc.thisWeekGroup'), data: [] },
      { title: t('misc.olderGroup'), data: [] },
    ];
    for (const a of items) {
      const n = a.item;
      const ts = new Date(n.created_at).getTime();
      if (!n.is_read) groups[0].data.push(a);
      else if (ts >= startOfToday) groups[1].data.push(a);
      else if (ts >= weekAgo) groups[2].data.push(a);
      else groups[3].data.push(a);
    }
    return groups.filter((g) => g.data.length > 0);
  }, [items, t]);

  return (
    <Screen>
      <Text style={styles.title}>{t('notifications.title')}</Text>
      <TouchableOpacity
        style={styles.enableBtn}
        onPress={async () => {
          const ok = await requestNotificationPermission();
          if (ok && me) {
            const res = await registerPushToken(me.id);
            if (res === 'failed') {
              appAlert(t('notifications.title'), t('notifications.pushRegisterFailed'));
            }
          }
        }}>
        <View style={styles.enableBtnContent}>
          <GlassIconChip name="notifications-outline" size={14} />
          <Text style={styles.enableBtnText}>{t('notifications.enablePush')}</Text>
        </View>
      </TouchableOpacity>
      {Platform.OS === 'web' ? (
        <View style={{ paddingBottom: 86 }}>
          {sections.map((sec) => (
            <View key={sec.title}>
              <Text style={styles.sectionTitle}>{sec.title}</Text>
              {sec.data.map((agg) => (
                <NotificationRow
                  key={agg.item.id}
                  item={agg.item}
                  count={agg.count}
                  onOpen={open}
                  text={textFor(agg.item)}
                  icon={iconFor(agg.item)}
                  detail={details[agg.item.id]}
                />
              ))}
            </View>
          ))}
          {items.length === 0 && loadError ? (
            <RetryState
              icon="cloud-offline-outline"
              text={t('common.loadFailed')}
              onRetry={() => void load()}
            />
          ) : !loaded ? (
            <SkeletonRows />
          ) : items.length === 0 ? (
            <EmptyState text={t('notifications.empty')} />
          ) : null}
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(a) => a.item.id}
          stickySectionHeadersEnabled={false}
          ListEmptyComponent={() =>
            loadError ? (
              <RetryState
                icon="cloud-offline-outline"
                text={t('common.loadFailed')}
                onRetry={() => void load()}
              />
            ) : loaded ? (
              <EmptyState text={t('notifications.empty')} />
            ) : (
              <SkeletonRows />
            )
          }
          renderSectionHeader={({ section }) => (
            <Text style={styles.sectionTitle}>{section.title}</Text>
          )}
          renderItem={({ item: agg }) => (
            <NotificationRow item={agg.item} count={agg.count} onOpen={open} text={textFor(agg.item)} icon={iconFor(agg.item)} detail={details[agg.item.id]} />
          )}
        />
      )}
    </Screen>
  );
}

/** حالة فارغة موحّدة: أيقونة خط رفيع + نص هادي */
function EmptyState({ text }: { text: string }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.emptyWrap}>
      <Ionicons name="notifications-outline" size={36} color={colors.faint} />
      <Text style={styles.empty}>{text}</Text>
    </View>
  );
}

/** هياكل تحميل صفوف الإشعارات (نفس نمط قوائم المتابعة/الإعجابات) */
function SkeletonRows() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View>
      {[0, 1, 2].map((i) => (
        <View key={i} style={styles.row}>
          <Skeleton circle height={40} width={40} />
          <Skeleton height={16} width="60%" />
        </View>
      ))}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  enableBtn: {
    paddingVertical: spacing.sm,
    alignItems: 'flex-start',
    marginBottom: spacing.sm,
  },
  enableBtnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  enableBtnText: { color: colors.primaryBright, fontWeight: '700', fontSize: fonts.sizes.sm },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    marginVertical: spacing.md,
  },
  emptyWrap: { alignItems: 'center', marginTop: spacing.xxl, gap: spacing.sm },
  empty: { color: colors.muted, textAlign: 'center', fontSize: fonts.sizes.md },
  sectionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.lg,
    marginBottom: spacing.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.accent },
});
