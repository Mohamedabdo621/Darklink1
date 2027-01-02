import React, { useCallback, useEffect, useMemo } from 'react';
import { ActivityIndicator, Platform, RefreshControl, SectionList, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router } from 'expo-router';
import { appAlert } from '../lib/dialog';
import { formatTimeAr } from '../lib/format';
import { useTranslation } from 'react-i18next';
import { RetryState, Screen, Skeleton } from '../components/ui';
import Ionicons from '@expo/vector-icons/Ionicons';
import { GlassIconChip, type GlassIconName } from '../components/GlassIconButton';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import type { AppNotification } from '../lib/types';
import {
  isNotificationPermissionGranted,
  registerMessageReplyCategory,
  registerPushToken,
  requestNotificationPermission,
} from '../services/push';
import {
  aggregateNotifications,
  fetchNotificationDetails,
  fetchNotifications,
  markNotificationsRead,
  NOTIFICATIONS_PAGE_SIZE,
  notificationActorId,
  type AggregatedNotification,
  type NotificationDetail,
} from '../services/notifications';
import { Avatar } from '../components/Avatar';
import {
  decrementUnreadNotifications,
  setUnreadNotificationsCount,
} from '../lib/badges/unreadNotifications';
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
  const { t } = useTranslation();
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
      <TouchableOpacity
        style={{ flex: 1, justifyContent: 'center', minHeight: 56 }}
        onPress={() => onOpen(item)}
        accessibilityRole="button"
        accessibilityLabel={
          item.is_read ? text : `${text}، ${t('notifications.unread')}`
        }>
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
  /** الصفوف الخام المحملة (كل الصفحات) — التجميع بيتحسب منها */
  const [raw, setRaw] = React.useState<AppNotification[]>([]);
  const items = useMemo(() => aggregateNotifications(raw), [raw]);
  const [details, setDetails] = React.useState<Record<string, NotificationDetail>>({});
  const [loaded, setLoaded] = React.useState(false);
  /** فشل تحميل — خطأ صادق مع إعادة محاولة، مش «لا إشعارات»
   *  ولا هياكل للأبد؛ قائمة معروضة قبل كده بتفضل زي ما هي */
  const [loadError, setLoadError] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [hasMore, setHasMore] = React.useState(false);
  /** زر التفعيل اليدوي بيظهر بس لو الإذن مش ممنوح — الأصل إن
   *  نافذة النظام بتطلع لوحدها عند أول فتح للرئيسية بعد الدخول،
   *  والزر ده احتياطي للي رفض أو فعّل من إعدادات النظام. */
  const [pushGranted, setPushGranted] = React.useState(true);
  useEffect(() => {
    let live = true;
    void isNotificationPermissionGranted().then((g) => {
      if (live) setPushGranted(g);
    });
    return () => {
      live = false;
    };
  }, []);
  /** معرفات اتبعت تعليمها مقروءة في الجلسة دي — ما تتعلّمش ولا
   *  تتنقّص من الشارة مرتين (تحديث/إشعار حي/صفحة تالية). */
  const markedRef = React.useRef<Set<string>>(new Set());
  /** مجموعات اتنقّصت من الشارة خلاص — رسالة جديدة في نفس المحادثة
   *  وانت على الشاشة ما تنقّصش من إشعارات تانية ما اتشافتش */
  const markedGroupsRef = React.useRef<Set<string>>(new Set());
  const rawRef = React.useRef<AppNotification[]>([]);
  const busyRef = React.useRef(false);

  /** تعليم المعروض مقروء فور عرضه (مش عند المغادرة): الشارة
   *  بتنقص لحظيًا بعدد المجموعات غير المقروءة المعروضة، ولو
   *  الخادم رفض بترجع زي ما كانت والتعليم يتعاد المحاولة الجاية.
   *  الشكل المحلي (نقطة/قسم «جديد») بيفضل لقطة الفتح لحد التحديث. */
  const markDisplayedRead = useCallback((aggregated: AggregatedNotification[]) => {
    const ids: string[] = [];
    const groupKeys: string[] = [];
    let groups = 0;
    for (const a of aggregated) {
      const unreadIds = a.ids.filter((id) => !markedRef.current.has(id));
      // المجموعة بتتحسب في الشارة مرة واحدة لو فيها غير مقروء لسه
      // ما اتعلّمش — نفس منطق fetchUnreadNotifications
      const hasUnread = !a.item.is_read;
      if (hasUnread && unreadIds.length) {
        const cid = a.item.payload.conversation_id;
        const groupKey = typeof cid === 'string' ? `conv:${cid}` : a.item.id;
        if (!markedGroupsRef.current.has(groupKey)) {
          markedGroupsRef.current.add(groupKey);
          groupKeys.push(groupKey);
          groups += 1;
        }
        ids.push(...unreadIds);
      }
    }
    if (!ids.length) return;
    ids.forEach((id) => markedRef.current.add(id));
    const prevBadge = decrementUnreadNotifications(groups);
    void markNotificationsRead(ids).then((ok) => {
      if (ok) return;
      ids.forEach((id) => markedRef.current.delete(id));
      groupKeys.forEach((k) => markedGroupsRef.current.delete(k));
      setUnreadNotificationsCount(prevBadge);
    });
  }, []);

  const applyPage = useCallback(
    (page: AppNotification[], mode: 'reset' | 'merge' | 'append') => {
      // merge (إشعار حي وانت متمرّر في صفحات أقدم): الصفحة الأولى
      // الجديدة بتندمج فوق المحمل من غير ما القائمة تنهار لـ ٦٠
      const merged =
        mode === 'append'
          ? [
              ...rawRef.current,
              ...page.filter((n) => !rawRef.current.some((r) => r.id === n.id)),
            ]
          : mode === 'merge'
            ? [
                ...page,
                ...rawRef.current.filter(
                  (r) => !page.some((n) => n.id === r.id),
                ),
              ].sort(
                (a, b) =>
                  new Date(b.created_at).getTime() -
                  new Date(a.created_at).getTime(),
              )
            : page;
      // سقف ذاكرة: أحدث ٦٠٠ إشعار خام في الجلسة
      const capped = merged.slice(0, 600);
      rawRef.current = capped;
      setRaw(capped);
      setHasMore(
        mode === 'merge'
          ? page.length >= NOTIFICATIONS_PAGE_SIZE || merged.length > page.length
          : page.length >= NOTIFICATIONS_PAGE_SIZE,
      );
      setLoadError(false);
      setLoaded(true);
      const aggregated = aggregateNotifications(capped);
      markDisplayedRead(aggregated);
      // الفاعل والمقتطف يوصلوا بعد القائمة — الصف يترسم فوراً ثم يغتني.
      // الدمج بيحفظ تفاصيل الصفحات اللي قبلها بدل مسحها.
      if (me) {
        fetchNotificationDetails(aggregated.map((a) => a.item), me.id)
          .then((next) =>
            setDetails((prev) => {
              const mergedDetails = { ...prev, ...next };
              const entries = Object.entries(mergedDetails);
              return entries.length > 600
                ? Object.fromEntries(entries.slice(-600))
                : mergedDetails;
            }),
          )
          .catch(() => {});
      }
    },
    [me, markDisplayedRead],
  );

  const load = useCallback(
    async (mergeExisting = false) => {
      if (!me || busyRef.current) return;
      busyRef.current = true;
      try {
        applyPage(
          await fetchNotifications(me.id, 0),
          mergeExisting && rawRef.current.length > NOTIFICATIONS_PAGE_SIZE
            ? 'merge'
            : 'reset',
        );
      } catch {
        // فشل الشبكة: القائمة القديمة تفضل معروضة بدل فراغ صالح؛
        // بلا قائمة، خطأ صريح + إعادة محاولة بدل هياكل أبدية
        setLoadError(true);
      } finally {
        busyRef.current = false;
      }
    },
    [me, applyPage],
  );

  const onRefresh = useCallback(async () => {
    if (!me || busyRef.current) return;
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }, [me, load]);

  const loadMore = useCallback(async () => {
    if (!me || busyRef.current || !hasMore) return;
    busyRef.current = true;
    setLoadingMore(true);
    try {
      applyPage(await fetchNotifications(me.id, rawRef.current.length), 'append');
    } catch {
      // القائمة المعروضة تفضل؛ المحاولة الجاية عند آخر القائمة/الزر
    } finally {
      busyRef.current = false;
      setLoadingMore(false);
    }
  }, [me, hasMore, applyPage]);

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
        () => load(true),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [me, load]);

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
      if (kind === 'new_story') return t('notifications.storyNewBy', { name });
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
      if (kind === 'new_story') {
        return t('notifications.storyNew');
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

  /** كل صف له وجهة حقيقية — مفيش ضغطة ميتة: الوجهة الأخص الأول
   *  (محادثة/منشور/قصة/طلبات)، وبعدها الفاعل، وبعدها قسم مناسب
   *  لنوع الإشعار (أمان/تحديث/حساب). */
  const open = (n: AppNotification) => {
    const str = (v: unknown): string | null =>
      typeof v === 'string' && v ? v : null;
    const kind = str(n.payload.kind);

    if (n.type === 'follow_request') {
      router.push('/follow-requests');
      return;
    }
    const cid = str(n.payload.conversation_id);
    if ((n.type === 'new_message' || n.type === 'voice_note') && cid) {
      // via=notification: الشات بيتفتح زي ما هو (الشات اللي الرسالة فيه)
      router.push({ pathname: '/chat/[id]', params: { id: cid, via: 'notification' } });
      return;
    }
    // منشور: أي نوع/نوع فرعي شايل post_id (إعجاب/تعليق/رد على تعليق/
    // منشور جديد) — الرد على تعليق كان بيقع هنا بلا وجهة قبل كده
    const pid = str(n.payload.post_id);
    if (pid && n.type !== 'new_message' && n.type !== 'voice_note') {
      router.push({ pathname: '/post/[id]', params: { id: pid } });
      return;
    }
    // قصة: صاحب القصة هو وجهة العارض (author_id في إشعارات الستوري)
    const authorId = str(n.payload.author_id);
    if ((kind === 'story_like' || kind === 'story_comment' || kind === 'new_story') && authorId) {
      const sid = str(n.payload.story_id);
      router.push({
        pathname: '/story-viewer',
        params: sid ? { userId: authorId, storyId: sid } : { userId: authorId },
      });
      return;
    }
    if (n.type === 'security') {
      router.push('/trust-center');
      return;
    }
    if (n.type === 'app_update') {
      // الإعدادات فيها إصدار التطبيق الحالي — وجهة صادقة للتحديث
      router.push('/settings');
      return;
    }
    // الفاعل (قابل المتابعة/مرسل بلا محادثة/أي حساب بفاعل معروف)
    const actorId = details[n.id]?.actor?.id ?? notificationActorId(n);
    if (actorId) {
      router.push({ pathname: '/user/[id]', params: { id: actorId } });
      return;
    }
    // آخر ملاذ حسب النوع — برضه وجهة حقيقية مش ضغطة ميتة
    if (n.type === 'new_message' || n.type === 'voice_note') {
      router.push('/(tabs)/chats');
    } else if (n.type === 'follow_accepted') {
      router.push('/follow-requests');
    } else {
      router.push('/settings');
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

  /** آخر القائمة: تحميل أقدم عند التمرير، وزر صريح (ويب/قارئ شاشة) */
  const listFooter = hasMore ? (
    <TouchableOpacity
      style={styles.loadMoreBtn}
      onPress={() => void loadMore()}
      disabled={loadingMore}
      accessibilityRole="button"
      accessibilityLabel={t('notifications.loadMore')}
      accessibilityState={{ disabled: loadingMore, busy: loadingMore }}>
      {loadingMore ? (
        <ActivityIndicator color={colors.primaryBright} />
      ) : (
        <Text style={styles.loadMoreText}>{t('notifications.loadMore')}</Text>
      )}
    </TouchableOpacity>
  ) : null;

  return (
    <Screen>
      <Text style={styles.title}>{t('notifications.title')}</Text>
      {!pushGranted ? (
        <TouchableOpacity
          style={styles.enableBtn}
          onPress={async () => {
            const ok = await requestNotificationPermission();
            if (ok) {
              setPushGranted(true);
              await registerMessageReplyCategory();
              if (me) {
                const res = await registerPushToken(me.id);
                if (res === 'failed') {
                  appAlert(t('notifications.title'), t('notifications.pushRegisterFailed'));
                }
              }
            }
          }}>
          <View style={styles.enableBtnContent}>
            <GlassIconChip name="notifications-outline" size={14} />
            <Text style={styles.enableBtnText}>{t('notifications.enablePush')}</Text>
          </View>
        </TouchableOpacity>
      ) : null}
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
          {listFooter}
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(a) => a.item.id}
          stickySectionHeadersEnabled={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void onRefresh()}
              tintColor={colors.primaryBright}
              colors={[colors.primaryBright]}
            />
          }
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.4}
          ListFooterComponent={listFooter ?? undefined}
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
  loadMoreBtn: {
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: spacing.md,
  },
  loadMoreText: {
    color: colors.primaryBright,
    fontWeight: '700',
    fontSize: fonts.sizes.md,
  },
});
