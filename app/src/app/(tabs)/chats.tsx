import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  AppState,
  FlatList,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { deferFocusWork } from '../../lib/tabs/deferFocusWork';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../../components/Avatar';
import { IntentionalPressable } from '../../components/IntentionalPressable';
import { TouchIntentPressable } from '../../components/TouchIntentPressable';
import { Logo, NeonButton, RetryState, Screen } from '../../components/ui';
import ChatScreen from '../chat/[id]';
import { SkeletonList } from '../../components/Skeleton';
import { TabSwipe } from '../../components/TabSwipe';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import { formatTimeAr } from '../../lib/format';
import { supabase } from '../../lib/supabase';
import type { Message, PublicProfile } from '../../lib/types';
import {
  fetchChatListData,
  fetchConversations,
  fetchLastMessage,
  fetchUnreadCountsBatch,
  getOrCreateConversation,
  markAllIncomingDelivered,
  onConversationRead,
  hideConversation,
  toggleConversationFlag,
} from '../../services/chat';
import { avatarSignedUrl } from '../../services/profile';
import { loadAllChatDrafts } from '../../lib/chat/drafts';
import { blockUser } from '../../services/social';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  isEmptyTabCacheData,
  readTabCache,
  writeTabCache,
} from '../../lib/tabs/tabCache';
import { reportTabBarScroll } from '../../lib/tabs/tabBarScroll';
import { releaseChatOpenLock } from '../../lib/guards/navGuard';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { ROW_FETCH_TIMEOUT_MS, withTimeout } from '../../lib/withTimeout';
import { fonts, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
interface ChatRow {
  /** id شات الهوية الحالية — null لو لسه متعملش (صف جديد: الضغطة بتنشئه) */
  conversationId: string | null;
  /** الطرف التاني — مفتاح تجميع الصف (صف واحد لكل زوج) */
  otherId: string;
  other: PublicProfile | null;
  avatar: string | null;
  preview: string;
  /** أيقونة خط رفيع جنب المعاينة (صوت/صورة/فيديو/مشفرة) — بديل الإيموجي */
  previewIcon?: 'mic-outline' | 'image-outline' | 'videocam-outline' | 'albums-outline' | 'lock-closed-outline' | null;
  time: string;
  /** آخر نشاط للترتيب (ISO) — لصف جديد: آخر نشاط للزوج في أي نطاق */
  sortTime: string;
  /** معرّف آخر رسالة معروضة في المعاينة — ترقيع الريلتايم بيطابق بيه
   *  (اختياري عشان كاش قديم من غيره يفضل شغال) */
  lastMessageId?: string | null;
  unread: number;
  mine: boolean;
  pinned: boolean;
  muted: boolean;
  /** حالة طلب الرسائل (خصوصية): pending لسه مستني قبول الطرف التاني */
  requestStatus?: 'pending' | 'accepted' | 'declined' | null;
  /** مين بدأ المحادثة وطلبها — الطلب الوارد هو اللي الطالب فيه مش أنا */
  requesterId?: string | null;
}

/** مفتاح الصف — الشات نفسه أو معرّف مؤقت لصف لسه متعملش. */
function chatRowKey(r: ChatRow): string {
  return r.conversationId ?? `pending:${r.otherId}`;
}

/** رتبة مطابقة صف لبحث المحادثات: -1 لا مطابقة، 0 دقيقة
 *  (يوزر/كود/اسم)، 1 بداية يوزر/كود/اسم، 2 احتواء في أيٍّ منها.
 *  «@username» والكود بصيغه (A-1/a-1/a1) بيشتغلوا زي الاسم. */
function chatSearchRank(r: ChatRow, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase().replace(/^@+/, '');
  if (!q) return 2;
  const qCode = q.replace(/[\s-]/g, '').toUpperCase();
  const username = (r.other?.username ?? '').toLowerCase();
  const code = (r.other?.public_code ?? '').replace(/-/g, '').toUpperCase();
  const names = [r.other?.shown_name, r.other?.display_name, r.other?.anonymous_alias]
    .filter((x): x is string => !!x)
    .map((x) => x.toLowerCase());
  if (username === q || (code !== '' && code === qCode) || names.some((n) => n === q)) return 0;
  if (
    username.startsWith(q) ||
    (code !== '' && qCode !== '' && code.startsWith(qCode)) ||
    names.some((n) => n.startsWith(q))
  )
    return 1;
  if (
    username.includes(q) ||
    (code !== '' && qCode !== '' && code.includes(qCode)) ||
    names.some((n) => n.includes(q))
  )
    return 2;
  return -1;
}

/** ترتيب القائمة: المثبتة أولًا، وبعدها أحدث نشاط. */
function sortChatRows(rows: ChatRow[]): ChatRow[] {
  return rows.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      (b.sortTime ?? '').localeCompare(a.sortTime ?? ''),
  );
}

export default function Chats() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L = (key: string, arText: string, enText: string) =>
    t(key, { defaultValue: ar ? arText : enText });
  const { profile: me, activeIdentityId, identityIds, isMyIdentityId } = useAuth();
  // ويب ديسكتوب: القايمة + الشات جنب بعض (master-detail) بدل الدفع بملء الشاشة
  const isDesktopWeb = useIsDesktopWeb();
  // ارتفاع الشاشة على الويب: الشات ليه سكرول داخلي ثابت (master-detail)
  // فبيحتاج ارتفاع صريح = ارتفاع النافذة — من غيره (بعد ما الصفحة بقت
  // بتسكرول) القايمة/الشات كانوا هيكبّروا مع المحتوى والصفحة كلها
  // هتسكرول بدل القايمة. الخلفية (wallpaper) مبتتلمسش.
  const { height: winH } = useWindowDimensions();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** قفل فتح متزامن: أول دوسة على صف تقفل كل الصفوف فورًا لحد ما
   *  القائمة ترجع للتركيز — دوسات سريعة أثناء انتقال بطيء كانت
   *  بتفتح نفس الشات 4 مرات فوق بعض. */
  const openingRef = useRef(false);
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  /** الصف اللي الماوس فوقه على الويب (hover) — بيتظبط من onHoverIn/Out */
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  /** null = لسه بيتحمل (هياكل)؛ [] بعد التحميل = مفيش محادثات فعلًا */
  const [rows, setRows] = useState<ChatRow[] | null>(null);
  /** آخر تحميل فشل فعلًا — خطأ صريح + إعادة محاولة (نمط home/profile)
   *  بدل هياكل للأبد؛ الصفوف المعروضة/الكاش بيفضلوا زي ما هما تحته */
  const [loadError, setLoadError] = useState(false);
  const [query, setQuery] = useState('');
  /** مسودات الشاتات المحفوظة محليًا (conversationId → نص) —
   *  معاينتها «مسودة: …» بتغطي معاينة آخر رسالة زي واتساب */
  const [draftsByConv, setDraftsByConv] = useState<Record<string, string>>({});
  const refreshDrafts = useCallback(async () => {
    if (!activeIdentityId) return;
    const map = await loadAllChatDrafts(activeIdentityId);
    setDraftsByConv((prev) =>
      JSON.stringify(prev) === JSON.stringify(map) ? prev : map,
    );
  }, [activeIdentityId]);
  /** فلترة نصية محلية: الكل / غير المقروء — من الصفوف المحملة بس */
  const [unreadOnly, setUnreadOnly] = useState(false);
  /** عرض قائمة طلبات الرسائل الواردة بدل القائمة الرئيسية */
  const [showRequests, setShowRequests] = useState(false);
  /** صورتي في هيدر المحادثات (ترتيب معتمد) */
  const [myAvatar, setMyAvatar] = useState<string | null>(null);
  /** كاش أولي + خنق إعادة الجلب (60 ثانية) — نفس نمط home. */
  const lastLoadRef = useRef(0);
  const loadingRef = useRef(false);
  const networkLoadedRef = useRef(false);
  /** مرآة الصفوف الحالية — تحديث الرقم بيقراها من غير ما يغيّر
   *  هوية الكولباك ويعيد تشغيل تأثير التركيز. */
  const rowsRef = useRef<ChatRow[] | null>(null);
  const decideBusyRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);
  const cacheKey = me ? `tabcache:chats:${me.id}` : null;
  /** حدث ريلتايم وصل أثناء تحميل جارٍ — إعادة بناء واحدة صامتة بعده
   *  عشان نتيجة التحميل (الأقدم) متغطيش الترقيع اللحظي. */
  const pendingRefreshRef = useRef(false);
  /** مؤقّت تجميع إعادة البناء الاحتياطية (~400ms) */
  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** مؤقّت تجميع تحديث أعداد غير المقروء من أحداث UPDATE */
  const unreadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** مرآة load — مؤقّت الاحتياطي بيناديها من غير دورة اعتماديات */
  const loadRef = useRef<(force?: boolean) => Promise<void>>(async () => {});

  useEffect(() => {
    let live = true;
    avatarSignedUrl(me?.avatar_url ?? null).then((u) => {
      if (live) setMyAvatar(u);
    });
    return () => {
      live = false;
    };
  }, [me?.avatar_url]);

  // استرجاع الكاش: الصفوف المحفوظة بتظهر فورًا من غير هياكل.
  useEffect(() => {
    if (!me || !cacheKey) return;
    let live = true;
    readTabCache<ChatRow[]>(cacheKey).then((c) => {
      if (!live || !c || networkLoadedRef.current) return;
      setRows(
        c.data.map((r) => ({
          ...r,
          otherId: r.otherId ?? r.other?.id ?? '',
          sortTime: r.sortTime ?? '',
        })),
      );
      // كاش فاضي ميختمش طزاجة — التحميل الجاي لازم يحصل فعلًا
      if (!isEmptyTabCacheData(c.data)) lastLoadRef.current = c.savedAt;
    });
    return () => {
      live = false;
    };
  }, [me, cacheKey]);

  /**
   * إعادة بناء احتياطية مجمّعة (~400ms): محادثة مش معروفة في القائمة،
   * أو رجوع الاشتراك بعد انقطاع. لو فيه تحميل جارٍ بتتعلّم معلّقة
   * وبتتعاد مرة واحدة بعده (شوف finally في load) بدل ما تضيع.
   */
  const scheduleFallbackLoad = useCallback(() => {
    if (loadingRef.current) {
      pendingRefreshRef.current = true;
      return;
    }
    if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
    fallbackTimerRef.current = setTimeout(() => {
      fallbackTimerRef.current = null;
      if (loadingRef.current) {
        pendingRefreshRef.current = true;
        return;
      }
      void loadRef.current(true);
    }, 400);
  }, []);

  // تنظيف المؤقّتات عند فك الشاشة
  useEffect(
    () => () => {
      if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
      if (unreadTimerRef.current) clearTimeout(unreadTimerRef.current);
    },
    [],
  );

  const previewFor = useCallback(
    (m: Awaited<ReturnType<typeof fetchLastMessage>>): string => {
      if (!m) return '';
      if (m.is_deleted) return t('chats.deleted');
      switch (m.type) {
        case 'voice':
          return t('chats.voiceNote');
        case 'image':
          return t('chats.photo');
        case 'video':
          return t('chats.video');
        case 'post':
          return t('chats.post');
        default:
          return m.body ?? '';
      }
    },
    [t],
  );

  /** أيقونة المعاينة المرسومة حسب نوع آخر رسالة — كل حاجة رسم، لا إيموجي */
  const previewIconFor = useCallback(
    (
      m: Awaited<ReturnType<typeof fetchLastMessage>>,
    ): ChatRow['previewIcon'] => {
      if (!m || m.is_deleted) return null;
      switch (m.type) {
        case 'voice':
          return 'mic-outline';
        case 'image':
          return 'image-outline';
        case 'video':
          return 'videocam-outline';
        case 'post':
          return 'albums-outline';
        default:
          return null;
      }
    },
    [],
  );

  /** تحديث أرقام الرسايل اللي متقريتش بس — من غير ما يعيد تحميل
   *  البروفايلات والصور وآخر رسالة (الكاش لسه بيخدم غرضه: فتحة سريعة).
   *  ده اللي بيخفي الرقم لما ترجع من شات قريته والكاش لسه طازج. */
  const refreshUnreadCounts = useCallback(async () => {
    const current = rowsRef.current;
    if (!me || !current || current.length === 0) return;
    try {
      // الربط بمفتاح الصف مش بالترتيب — الترقيع اللحظي ممكن يعيد
      // ترتيب الصفوف أثناء الجلب
      // استعلامان بس (المحادثات + عدّ مجمّع) بدل استعلامين لكل صف
      const convs = await withTimeout(
        fetchConversations(me.id),
        ROW_FETCH_TIMEOUT_MS,
        'unread-convs',
      );
      const wanted = new Set(
        current.map((r) => r.conversationId).filter(Boolean) as string[],
      );
      const batch = await withTimeout(
        fetchUnreadCountsBatch(
          convs.filter((c) => wanted.has(c.id)),
          me.id,
          activeIdentityId,
        ),
        ROW_FETCH_TIMEOUT_MS,
        'unread',
      );
      const counts = new Map<string, number>(
        current.map((r): [string, number] => [
          chatRowKey(r),
          r.conversationId && batch.has(r.conversationId)
            ? (batch.get(r.conversationId) as number)
            : r.unread,
        ]),
      );
      setRows((prev) => {
        if (!prev) return prev;
        let changed = false;
        const next = prev.map((r) => {
          const c = counts.get(chatRowKey(r)) ?? r.unread;
          if (c !== r.unread) {
            changed = true;
            return { ...r, unread: c };
          }
          return r;
        });
        return changed ? next : prev;
      });
    } catch {
      // فشل التحديث — الصفوف القديمة بتفضل زي ما هي
    }
  }, [me, activeIdentityId]);

  // الشات اتفتح واتقرا (من القائمة أو إشعار أو ديسكتوب) — صفّه
  // يتصفّر فورًا في العرض والكاش، من غير انتظار رجوع التركيز أو
  // ريلتايم. لو التعليم فشل خادميًا، refreshUnreadCounts عند الرجوع
  // للقائمة بيرجّع العدد الحقيقي.
  useEffect(
    () =>
      onConversationRead((conversationId) => {
        setRows((prev) => {
          if (!prev) return prev;
          let changed = false;
          const next = prev.map((r) => {
            if (r.conversationId !== conversationId || r.unread === 0)
              return r;
            changed = true;
            return { ...r, unread: 0 };
          });
          if (!changed) return prev;
          if (cacheKey) void writeTabCache(cacheKey, next);
          return next;
        });
      }),
    [cacheKey],
  );

  const load = useCallback(async (force = false) => {
    if (!me) return;
    if (loadingRef.current) return;
    if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
    loadingRef.current = true;
    // بدء محاولة جديدة يمسح خطأ قديم — الصفوف ثابتة أثناءها،
    // وبلا صفوف بترجع الهياكل لحد ما المحاولة تخلص
    setLoadError(false);
    try {
    // الوارد وصل جهازي — علّمه مُسلَّمًا في كل المحادثات (صامت،
    // بلا انتظار) عشان المرسل يشوف علامتين من غير ما أفتح الشات
    void markAllIncomingDelivered(me.id);
    const convs = await withTimeout(
      fetchConversations(me.id),
      ROW_FETCH_TIMEOUT_MS,
      'conversations',
    );
    // تجميع حسب الطرف التاني: صف واحد لكل زوج، بأحدث شات.
    const byPeer = new Map<string, typeof convs>();
    for (const c of convs) {
      const otherId = c.user_a === me.id ? c.user_b : c.user_a;
      const arr = byPeer.get(otherId) ?? [];
      arr.push(c);
      byPeer.set(otherId, arr);
    }
    // دفعة واحدة لكل الصفوف بدل ٣ طلبات لكل صف بالتسلسل، والصور
    // الموقّعة بالتوازي بعدها — القائمة بتظهر في موجة واحدة
    const rowData = await withTimeout(
      fetchChatListData(
        [...byPeer.values()].map((threads) =>
          threads.reduce((a, b) =>
            (a.last_message_at ?? '') >= (b.last_message_at ?? '') ? a : b,
          ),
        ),
        me.id,
        activeIdentityId,
      ),
      ROW_FETCH_TIMEOUT_MS,
      'chat-list',
      // فشل/مهلة بيانات الصفوف بيرمي وبيقع في catch تحت: الصفوف
      // المعروضة والمحفوظة بتفضل سليمة مع خطأ صريح — بدل بناء
      // صفوف متدهورة (بلا طرف/معاينة) تتختم نجاح وتغطي الكاش
    );
    const built: ChatRow[] = await Promise.all(
      [...byPeer.entries()].map(async ([otherId, threads]) => {
        const mine = threads.reduce((a, b) =>
          (a.last_message_at ?? '') >= (b.last_message_at ?? '') ? a : b,
        );
        const data = rowData.get(mine.id);
        const other = data?.other ?? null;
        const last = data?.last ?? null;
        const unread = data?.unread ?? 0;
        const avatar = await withTimeout(
          avatarSignedUrl(other?.avatar_url ?? null),
          ROW_FETCH_TIMEOUT_MS,
          'avatar',
        ).catch(() => null);
        const frozenName = !other
          ? ''
          : (other.display_name ?? other.shown_name);
        return {
          conversationId: mine?.id ?? null,
          otherId,
          other: other ? { ...other, shown_name: frozenName || other.shown_name } : null,
          avatar,
          preview: previewFor(last),
          previewIcon: previewIconFor(last),
          time: last ? formatTimeAr(last.created_at, 'chatList') : '',
          sortTime: mine?.last_message_at ?? '',
          lastMessageId: last?.id ?? null,
          unread,
          mine: !!last && isMyIdentityId(last.sender_id),
          pinned: mine ? (mine.pinned_for ?? []).some((x) => identityIds.includes(x)) : false,
          muted: mine ? (mine.muted_for ?? []).some((x) => identityIds.includes(x)) : false,
          requestStatus:
            (mine as { request_state?: ChatRow['requestStatus'] } | null)?.request_state ?? null,
          requesterId:
            (mine as { requested_by?: string | null } | null)?.requested_by ?? null,
        } as ChatRow;
      }),
    );
    // صف اتبنى متدهورًا (جلب طرفه فشل: other=null) وله نسخة معروضة
    // سليمة — النسخة السليمة تفضل بدل ما الفراغ يغطيها في العرض
    // والكاش، مع تحديث وقت/تثبيت/كتم/طلب من البناء الجديد
    const prevByKey = new Map(
      (rowsRef.current ?? []).map((r) => [chatRowKey(r), r]),
    );
    const merged = built.map((r) => {
      const prev = prevByKey.get(chatRowKey(r));
      if (!r.other && prev?.other) {
        return {
          ...prev,
          sortTime: r.sortTime || prev.sortTime,
          pinned: r.pinned,
          muted: r.muted,
          requestStatus: r.requestStatus,
          requesterId: r.requesterId,
        };
      }
      // صورة فشل توقيعها المرة دي وله نسخة معروضة — تفضل بدل الفراغ
      if (!r.avatar && prev?.avatar) return { ...r, avatar: prev.avatar };
      return r;
    });
    sortChatRows(merged);
    // الوصول هنا = نجاح مؤكد (فشل الجلب بيرمي وبيقع في catch) —
    // حتى الفراغ الحقيقي بيتطبق وبيتختم وبيتكتب
    setRows(merged);
    setLoadError(false);
    lastLoadRef.current = Date.now();
    networkLoadedRef.current = true;
    if (cacheKey) await writeTabCache(cacheKey, merged, { allowEmpty: true });
    } catch {
      // فشل/مهلة التحميل — الصفوف القديمة والمحفوظة بتفضل زي ما
      // هي بلا أي ختم، والخطأ بيبان صريح مع إعادة محاولة بدل
      // هياكل معلّقة للأبد لو مفيش صفوف أصلًا
      setLoadError(true);
    } finally {
      loadingRef.current = false;
      // حدث وصل أثناء التحميل — إعادة واحدة صامتة بعده
      if (pendingRefreshRef.current) {
        pendingRefreshRef.current = false;
        scheduleFallbackLoad();
      }
    }
  }, [me, activeIdentityId, identityIds, isMyIdentityId, previewFor, previewIconFor, cacheKey, scheduleFallbackLoad]);

  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      // رجعنا للقائمة: حرّر قفل الفتح فورًا (فتح مقصود جديد يشتغل)
      openingRef.current = false;
      setOpeningKey(null);
      releaseChatOpenLock();
      return deferFocusWork(() => {
          load();
          // الرقم بيتحدث حتى لو القايمة نفسها جاية من الكاش (60 ثانية):
          // القراية حصلت من جوه الشات والكاش لسه فيه الرقم القديم.
          void refreshUnreadCounts();
          // المسودة اتكتبت/اتبعتت جوه الشات — معاينتها تتجدد مع الرجوع
          void refreshDrafts();
        });
    }, [load, refreshUnreadCounts, refreshDrafts]),
  );

  /**
   * ترقيع لحظي لصف محادثة معروفة عند وصول رسالة جديدة — معاينة ووقت
   * وترتيب وعدد غير مقروء من غير إعادة بناء القائمة. محادثة مش في
   * القائمة (جديدة/مخفية رجعت/خيط تاني لنفس الطرف) = إعادة بناء
   * احتياطية مجمّعة بس.
   */
  const patchInsertedMessage = useCallback(
    (msg: Message) => {
      if (!msg?.conversation_id) return;
      if (loadingRef.current) pendingRefreshRef.current = true;
      const known = (rowsRef.current ?? []).some(
        (r) => r.conversationId === msg.conversation_id,
      );
      if (!known) {
        scheduleFallbackLoad();
        return;
      }
      const mine = isMyIdentityId(msg.sender_id);
      setRows((prev) => {
        if (!prev) return prev;
        let changed = false;
        const next = prev.map((r) => {
          if (r.conversationId !== msg.conversation_id) return r;
          // نفس الرسالة وصلت مرتين أو أقدم من المعروض — متلمسش الصف
          if (r.lastMessageId === msg.id) return r;
          if (r.sortTime && msg.created_at < r.sortTime) return r;
          changed = true;
          return {
            ...r,
            preview: previewFor(msg),
            previewIcon: previewIconFor(msg),
            time: formatTimeAr(msg.created_at, 'chatList'),
            sortTime: msg.created_at,
            lastMessageId: msg.id,
            mine,
            unread: mine ? r.unread : r.unread + 1,
          };
        });
        if (!changed) return prev;
        const sorted = sortChatRows(next);
        if (cacheKey) void writeTabCache(cacheKey, sorted);
        return sorted;
      });
    },
    [cacheKey, isMyIdentityId, previewFor, previewIconFor, scheduleFallbackLoad],
  );

  /**
   * تحديث رسالة موجودة (قراية/تعديل/حذف): أعداد غير المقروء بتتجدد
   * مجمّعة، والمعاينة بتتحدث بس لو الرسالة المعدّلة هي آخر رسالة
   * معروضة في صفها.
   */
  const patchUpdatedMessage = useCallback(
    (msg: Message) => {
      if (!msg?.conversation_id) return;
      if (loadingRef.current) pendingRefreshRef.current = true;
      if (unreadTimerRef.current) clearTimeout(unreadTimerRef.current);
      unreadTimerRef.current = setTimeout(() => {
        unreadTimerRef.current = null;
        void refreshUnreadCounts();
      }, 400);
      setRows((prev) => {
        if (!prev) return prev;
        let changed = false;
        const next = prev.map((r) => {
          if (r.conversationId !== msg.conversation_id) return r;
          if (!r.lastMessageId || r.lastMessageId !== msg.id) return r;
          const preview = previewFor(msg);
          const previewIcon = previewIconFor(msg);
          if (preview === r.preview && previewIcon === r.previewIcon) return r;
          changed = true;
          return { ...r, preview, previewIcon, mine: isMyIdentityId(msg.sender_id) };
        });
        if (!changed) return prev;
        if (cacheKey) void writeTabCache(cacheKey, next);
        return next;
      });
    },
    [cacheKey, isMyIdentityId, previewFor, previewIconFor, refreshUnreadCounts],
  );

  useEffect(() => {
    if (!me) return;
    // اسم فريد لكل اشتراك — نفس سبب الإصلاح في شاشة الشات (قناة بنفس الاسم
    // ولسه مشتركة بتضرب خطأ عند إعادة الاشتراك)
    let subscribedOnce = false;
    const channel = supabase
      .channel(`chats-list-${Math.random().toString(36).slice(2, 8)}`)
      // مفلتر بالمرسل/المشارك بدل جدول الرسائل كله: الوارد يترقع
      // لحظيًا، وتغيّرات محادثاتي (ومنها رسايلي من جهاز تاني
      // وقراءاتي) بتيجي من اشتراك المحادثات المفلتر بطرفيّ.
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `sender_id=neq.${me.id}`,
        },
        (payload) => patchInsertedMessage(payload.new as Message),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: `sender_id=neq.${me.id}`,
        },
        (payload) => patchUpdatedMessage(payload.new as Message),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'conversations',
          filter: `user_a=eq.${me.id}`,
        },
        () => scheduleFallbackLoad(),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'conversations',
          filter: `user_b=eq.${me.id}`,
        },
        () => scheduleFallbackLoad(),
      )
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED') return;
        // أول اشتراك تحميل التركيز بيغطيه؛ رجوع بعد انقطاع يعني اللي
        // فات أثناء الانقطاع مش هيتعاد — إعادة بناء صامتة واحدة.
        if (subscribedOnce) scheduleFallbackLoad();
        subscribedOnce = true;
      });
    return () => {
      supabase.removeChannel(channel);
    };
  }, [me, patchInsertedMessage, patchUpdatedMessage, scheduleFallbackLoad]);

  // رجوع التطبيق للمقدمة: تحديث صامت يتجاوز كاش الـ60 ثانية من غير
  // مؤشر — الريلتايم ممكن يكون فاته حاجة وهي في الخلفية.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      if (loadingRef.current) {
        pendingRefreshRef.current = true;
        return;
      }
      void load(true);
    });
    return () => sub.remove();
  }, [load]);

  /** فتح الشات — الموجود بيفتح فورًا في نفس لحظة الضغطة من غير أي
   *  انتظار شبكة (معرّفه معروف أصلًا)، والـ RPC للإنشاء بس لما الشات
   *  لسه ما اتعملش. */
  const openRow = async (item: ChatRow) => {
    if (!me || !item.otherId) return;
    // قفل متزامن قبل أي حاجة: دوسة واحدة بس تفتح، والباقي يتجاهل
    if (!isDesktopWeb) {
      if (openingRef.current) return;
      openingRef.current = true;
      setOpeningKey(chatRowKey(item));
      // مهلة أمان: لو الفتح فشل والقائمة لسه في المقدمة، حرّر
      setTimeout(() => {
        openingRef.current = false;
        setOpeningKey(null);
      }, 6000);
    }
    // بذرة هيدر الشات: الاسم والصورة من الصف نفسه من أول إطار،
    // من غير حرف أولي وبعدين صورة
    const seed = {
      peerId: item.otherId,
      peerName: item.other?.shown_name ?? '',
      peerAvatar: item.avatar ?? '',
    };
    if (item.conversationId) {
      // فتح الشات = قراءة: العلامة تختفي من الصف والكاش في نفس
      // لحظة الضغطة، والتعليم الخادمي بيحصل جوه الشات نفسه
      if (item.unread > 0) {
        setRows((prev) => {
          if (!prev) return prev;
          const next = prev.map((r) =>
            r.conversationId === item.conversationId ? { ...r, unread: 0 } : r,
          );
          if (cacheKey) void writeTabCache(cacheKey, next);
          return next;
        });
      }
      if (isDesktopWeb) setSelectedId(item.conversationId);
      else router.push({ pathname: '/chat/[id]', params: { id: item.conversationId, ...seed } });
      return;
    }
    const cid = await getOrCreateConversation(item.otherId);
    if (!cid) {
      // الـ RPC فشل — افتح الشات الموجود لو فيه (مش هنمنع فتح الشات)
      if (item.conversationId) {
        if (isDesktopWeb) setSelectedId(item.conversationId);
        else router.push({ pathname: '/chat/[id]', params: { id: item.conversationId, ...seed } });
      }
      return;
    }
    // الصف اتعمل له شات — حدّث الصف محليًا عشان التحديد يبان فورًا
    setRows((prev) =>
      (prev ?? []).map((r) =>
        r.otherId === item.otherId ? { ...r, conversationId: cid } : r,
      ),
    );
    if (isDesktopWeb) setSelectedId(cid);
    else router.push({ pathname: '/chat/[id]', params: { id: cid, ...seed } });
  };

  /** ديسكتوب: الشات المضمّن اتحلّ لشات تاني — ثبّت الدالة عشان
   *  الشات ميعيدش التحميل مع كل رسم (load بيعتمد عليها). */
  const onChatResolved = useCallback((id: string) => setSelectedId(id), []);

  // ديسكتوب: تبديل/قفل الشات المضمّن بيحفظ مسودته عند الفك —
  // القراءة بتعدّي على سلسلة المسودات نفسها فبتشوف الحفظ ده
  useEffect(() => {
    const timer = setTimeout(() => void refreshDrafts(), 0);
    return () => clearTimeout(timer);
  }, [selectedId, refreshDrafts]);

  const removeRow = (item: ChatRow) => {
    setRows((prev) => {
      const next = (prev ?? []).filter((r) => chatRowKey(r) !== chatRowKey(item));
      // حدّث الكاش المحفوظ كمان عشان الصف ميرجعش من الكاش في الفتحة
      // الجاية — فراغ مؤكد بفعل المستخدم (حذف/حظر) فيتسجل حتى لو
      // دي كانت آخر محادثة
      if (cacheKey) void writeTabCache(cacheKey, next, { allowEmpty: true });
      return next;
    });
  };

  /** حذف المحادثة من القائمة — بنافذة تأكيد قبل التنفيذ. */
  const onHide = (item: ChatRow) => {
    appAlert(t('chats.hide'), t('chats.hideConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          if (item.conversationId) {
            if (await hideConversation(item.conversationId)) {
              removeRow(item);
            }
          } else {
            // صف جديد لسه متعملش — مفيش شات يتخفى على السيرفر
            removeRow(item);
          }
        },
      },
    ]);
  };

  /** حظر الطرف التاني — بنافذة تأكيد قبل التنفيذ. */
  const onBlock = (item: ChatRow) => {
    if (!me || !item.other) return;
    appAlert(t('userProfile.block'), item.other.shown_name, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('userProfile.block'),
        style: 'destructive',
        onPress: async () => {
          if (await blockUser(me.id, item.other!.id)) {
            if (item.conversationId) await hideConversation(item.conversationId);
            removeRow(item);
            appAlert(t('chats.blockedUser'));
          }
        },
      },
    ]);
  };

  const onToggleFlag = async (
    item: ChatRow,
    flag: 'pinned_for' | 'muted_for',
  ) => {
    // التثبيت/الكتم على شات موجود بس — صف جديد لسه متعملش
    if (!item.conversationId) return;
    const key = chatRowKey(item);
    if (await toggleConversationFlag(item.conversationId, flag)) {
      setRows((prev) => {
        const next = (prev ?? []).map((r) =>
          chatRowKey(r) === key
            ? {
                ...r,
                pinned: flag === 'pinned_for' ? !r.pinned : r.pinned,
                muted: flag === 'muted_for' ? !r.muted : r.muted,
              }
            : r,
        );
        return sortChatRows(next);
      });
    }
  };

  /** خيارات الصف بالضغطة المطولة — الخطر (حذف/حظر) آخرًا، وكل واحد
   *  فيهم بيعدّي على نافذة التأكيد بتاعته قبل التنفيذ. */
  const onRowLongPress = (item: ChatRow) => {
    appAlert(item.other?.shown_name ?? '', undefined, [
      {
        text: item.pinned ? t('chats.unpin') : t('chats.pin'),
        onPress: () => onToggleFlag(item, 'pinned_for'),
      },
      {
        text: item.muted ? t('chats.unmute') : t('chats.mute'),
        onPress: () => onToggleFlag(item, 'muted_for'),
      },
      {
        text: t('chats.hide'),
        style: 'destructive',
        onPress: () => onHide(item),
      },
      {
        text: t('userProfile.block'),
        style: 'destructive',
        onPress: () => onBlock(item),
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  /** طلب وارد: المحادثة pending والطالب مش أنا (من غير requested_by
   *  بنحكم من آخر رسالة — الطالب هو اللي بعت الأول) */
  const isIncomingRequest = useCallback(
    (r: ChatRow) =>
      r.requestStatus === 'pending' &&
      (r.requesterId ? !isMyIdentityId(r.requesterId) : !r.mine),
    [isMyIdentityId],
  );

  const requestRows = useMemo(
    () => (rows ?? []).filter(isIncomingRequest),
    [rows, isIncomingRequest],
  );

  /** قبول/رفض طلب رسائل — متفائل محليًا، وبيتراجع لو الـ RPC فشل.
   *  القبول بينقل الصف للقائمة الرئيسية، والرفض بيشيله خالص. */
  const decideRequest = async (item: ChatRow, accept: boolean) => {
    if (!item.conversationId) return;
    const decideKey = chatRowKey(item);
    if (decideBusyRef.current.has(decideKey)) return;
    decideBusyRef.current.add(decideKey);
    try {
    const prevRows = rowsRef.current;
    let next: ChatRow[] = prevRows ?? [];
    // متفائل في العرض بس — الكاش مبيتكتبش إلا بعد تأكيد الخادم
    setRows((prev) => {
      next = (prev ?? [])
        .map((r) =>
          chatRowKey(r) === chatRowKey(item)
            ? { ...r, requestStatus: accept ? ('accepted' as const) : ('declined' as const) }
            : r,
        )
        .filter((r) => accept || chatRowKey(r) !== chatRowKey(item));
      return next;
    });
    const { error } = await supabase.rpc('decide_message_request', {
      p_conversation: item.conversationId,
      p_accept: accept,
    });
    if (error) {
      setRows(prevRows);
      appAlert(t('common.error'), t('misc.messageRequestFailed'));
    } else if (cacheKey) {
      // نجاح مؤكد — يتسجل حتى لو النتيجة فراغ (رفض آخر طلب)
      void writeTabCache(cacheKey, next, { allowEmpty: true });
    }
    } finally {
      decideBusyRef.current.delete(decideKey);
    }
  };

  /** بحث بالاسم في المحادثات — الكتم هنا هو نفسه muted_for في القاعدة
   *  (بيتكتم من القائمة الطويلة أو من جوه الشات)، وكلمة «صامتة» باينة جنب
   *  الاسم؛ الكتم ده هو اللي بيوقف إشعارات الدفع كمان (الخادم بيقرأه).
   *  الطلبات الواردة pending بره القائمة الرئيسية — ليها قائمتها. */
  const filtered = useMemo(() => {
    const q = query.trim();
    const base = showRequests
      ? requestRows
      : (rows ?? []).filter((r) => !isIncomingRequest(r));
    const visible = base.filter((r) => !unreadOnly || r.unread > 0);
    if (!q) return visible;
    // بحث بالاسم/اليوزر/الكود — المطابقة الدقيقة أولًا، وجوه
    // نفس الرتبة ترتيب القائمة (مثبت/أحدث) بيفضل زي ما هو
    return visible
      .map((r, i) => ({ r, i, rank: chatSearchRank(r, q) }))
      .filter((x) => x.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.i - b.i)
      .map((x) => x.r);
  }, [rows, requestRows, showRequests, isIncomingRequest, query, unreadOnly]);

  // جسم القايمة (هيدر + بحث + صفوف) — بيتشارك بين عرض الموبايل
  // (جوه Screen) وعرض الديسكتوب (عمود القايمة في الـ master-detail).
  const listBody = (
    <>
      {/* هيدر الترتيب المعتمد: صورتي + العنوان في النص + محادثة جديدة */}
      <View style={styles.chatsHeader}>
        <TouchableOpacity
          onPress={() => router.navigate('/(tabs)/profile')}
          hitSlop={8}
          accessibilityLabel={t('tabs.profile')}>
          <Avatar uri={myAvatar} name={me?.display_name ?? me?.anonymous_alias} size={38} />
        </TouchableOpacity>
        <Text style={styles.chatsTitle} pointerEvents="none">
          {t('chats.title')}
        </Text>
        <TouchableOpacity
          onPress={() => router.navigate('/(tabs)/discover')}
          hitSlop={12}
          accessibilityLabel={t('ai.newChat')}>
          <Ionicons name="create-outline" size={24} color={colors.text} />
        </TouchableOpacity>
      </View>
      {/* شرائح فلترة نصية بلا إطارات — النشطة بنفسجية بس */}
      <View style={styles.filterChips}>
        <TouchableOpacity
          onPress={() => setUnreadOnly(false)}
          hitSlop={{ top: 12, bottom: 12, left: 10, right: 10 }}>
          <Text style={[styles.filterChipText, !unreadOnly && styles.filterChipOn]}>
            {t('interests.all')}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setUnreadOnly(true)}
          hitSlop={{ top: 12, bottom: 12, left: 10, right: 10 }}>
          <Text style={[styles.filterChipText, unreadOnly && styles.filterChipOn]}>
            {t('misc.unread')}
          </Text>
        </TouchableOpacity>
      </View>
      {/* بحث بالاسم — حقل بلا إطار تحت الشرائح (نفس وظيفته القديمة) */}
      <View style={styles.searchBox}>
        <Ionicons name="search-outline" size={18} color={colors.muted} />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder={t('discover.searchPlaceholder')}
          placeholderTextColor={colors.faint}
          cursorColor={colors.primaryBright}
          selectionColor={colors.primaryBright}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          autoComplete="off"
          returnKeyType="search"
          onSubmitEditing={() => Keyboard.dismiss()}
        />
        {query ? (
          <TouchableOpacity
            onPress={() => setQuery('')}
            style={styles.searchClear}
            accessibilityRole="button"
            accessibilityLabel={t('misc.a11yClearSearch')}>
            <Ionicons name="close-circle" size={18} color={colors.muted} />
          </TouchableOpacity>
        ) : null}
      </View>
      {/* صف طلبات الرسائل بشارة العدد — بيظهر بس لو فيه طلبات واردة */}
      {requestRows.length > 0 || showRequests ? (
        <TouchableOpacity
          style={styles.requestsRow}
          onPress={() => setShowRequests((v) => !v)}
          hitSlop={4}>
          <Ionicons
            name={showRequests ? 'arrow-forward-outline' : 'mail-unread-outline'}
            size={22}
            color={colors.primaryBright}
          />
          <Text style={styles.requestsText}>
            {L('privacy.messageRequests', 'طلبات الرسائل', 'Message requests')}
          </Text>
          {!showRequests && requestRows.length > 0 ? (
            <View style={styles.requestsBadge}>
              <Text style={styles.requestsBadgeText}>{requestRows.length}</Text>
            </View>
          ) : null}
        </TouchableOpacity>
      ) : null}
      <FlatList
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={(e) => reportTabBarScroll(e.nativeEvent.contentOffset.y)}
        data={filtered}
        keyExtractor={(r) => chatRowKey(r)}
        initialNumToRender={12}
        maxToRenderPerBatch={8}
        updateCellsBatchingPeriod={50}
        windowSize={7}
        // مساحة سفلية: الشريط عايم فوق المحتوى، ومن غيرها آخر
        // الصفوف بتقعد تحته. على الديسكتوب الشريط مخفي أصلًا.
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: isDesktopWeb ? 0 : 96 }}
        ListHeaderComponent={
          // فشل التحميل: خطأ + إعادة محاولة فوق الصفوف المعروضة —
          // وبلا صفوف بيحل محل الهياكل المعلّقة/الفراغ الكاذب
          loadError ? (
            <RetryState
              icon="cloud-offline-outline"
              text={t('common.loadFailed')}
              onRetry={() => void load(true)}
            />
          ) : undefined
        }
        ListEmptyComponent={
          rows === null ? (
            loadError ? undefined : <SkeletonList rows={6} />
          ) : loadError && rows.length === 0 ? undefined : (
            <Text style={styles.empty}>
              {showRequests
                ? L('privacy.noRequests', 'مفيش طلبات رسائل', 'No message requests')
                : query || unreadOnly
                  ? t('misc.noMatchingResults')
                  : t('chats.empty')}
            </Text>
          )
        }
        renderItem={({ item }) => {
          // مسودة محفوظة للشات ده؟ معاينتها بتغطي آخر رسالة
          const draft = item.conversationId
            ? (draftsByConv[item.conversationId] ?? '').replace(/\s+/g, ' ').trim()
            : '';
          return (
      <View
        style={[
          styles.row,
          // على الديسكتوب: الصف المختار باين، والـ hover بيفتّح الصف (ويب بس)
          isDesktopWeb && selectedId === item.conversationId && styles.rowSelected,
          hoveredId === chatRowKey(item) && Platform.OS === 'web' && styles.rowHover,
          openingKey !== null && openingKey !== chatRowKey(item) && { opacity: 0.55 },
        ]}>
        {/* صورة الشخص تدخل بروفايله، وباقي الصف يفتح المحادثة.
            الصورة وأزرار القبول إخوات بره منطقة الفتح عشان لمستهم
            ما توصلش لفتح الشات. منطقة الفتح فاهمة نية اللمسة:
            حركة/تمرير يلغي، لمس خاطف يترفض، دوسة مقصودة تفتح. */}
        <IntentionalPressable
          hitSlop={6}
          accessibilityLabel={t('misc.a11yOpenProfile', { name: item.other?.shown_name ?? '' })}
          onPress={() =>
            router.push({
              pathname: '/user/[id]',
              params: { id: item.other?.public_code ?? item.otherId },
            })
          }>
          <Avatar uri={item.avatar} name={item.other?.shown_name} size={56} />
        </IntentionalPressable>
        <TouchIntentPressable
          style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 13 }}
          pressedStyle={{ opacity: 0.75 }}
          onHoverIn={() => setHoveredId(chatRowKey(item))}
          onHoverOut={() =>
            setHoveredId((cur) => (cur === chatRowKey(item) ? null : cur))
          }
          accessibilityLabel={t('misc.a11yOpenChat', { name: item.other?.shown_name ?? '' })}
          onLongPress={() => onRowLongPress(item)}
          onPress={() => void openRow(item)}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            style={[styles.name, item.unread > 0 && styles.nameUnread]}
            numberOfLines={1}>
            {item.other?.shown_name ?? '—'}
            {item.pinned ? t('misc.pinnedChat') : ''}
            {item.muted ? t('misc.mutedChat') : ''}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3 }}>
            {!draft && item.previewIcon ? (
              <Ionicons
                name={item.previewIcon}
                size={14}
                color={item.unread > 0 ? colors.text : colors.muted}
              />
            ) : null}
            <Text
              style={[
                styles.preview,
                { marginTop: 0, flexShrink: 1 },
                !draft && !item.preview && styles.previewEmpty,
                !draft && item.unread > 0 && styles.previewUnread,
              ]}
              numberOfLines={1}>
              {draft ? (
                <>
                  <Text style={styles.draftLabel}>{t('chats.draft')} </Text>
                  {draft}
                </>
              ) : (
                <>
                  {item.mine && item.preview ? t('chats.you') : ''}
                  {item.preview || t('chats.noMessages')}
                </>
              )}
            </Text>
          </View>
        </View>
        {!showRequests ? (
          <View style={styles.rowSide}>
            <Text style={[styles.time, item.unread > 0 && styles.timeUnread]}>
              {item.time}
            </Text>
            {item.unread > 0 ? <View style={styles.unreadDot} /> : null}
          </View>
        ) : null}
        </TouchIntentPressable>
        {showRequests ? (
          <View style={styles.decideBtns}>
            <TouchableOpacity
              style={[styles.decideBtn, styles.acceptBtn]}
              hitSlop={4}
              onPress={() => void decideRequest(item, true)}>
              <Text style={styles.acceptText}>
                {L('privacy.accept', 'قبول', 'Accept')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.decideBtn}
              hitSlop={4}
              onPress={() => void decideRequest(item, false)}>
              <Text style={styles.rejectText}>
                {L('privacy.reject', 'رفض', 'Decline')}
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
          );
        }}
      />
    </>
  );

  // ويب ديسكتوب: القايمة والشات جنب بعض — الشات بيتفتح في الجزء
  // التاني بدل الدفع بملء الشاشة (key بيعيد بناء الشات مع كل محادثة
  // زي ما بيحصل في التنقل بالمسار بالظبط).
  if (isDesktopWeb) {
    return (
      <TabSwipe current="chats">
        <View style={[styles.desktopWrap, Platform.OS === 'web' && { height: winH }]}>
          <View style={styles.listPane}>{listBody}</View>
          <View style={styles.chatPane}>
            {selectedId ? (
              <ChatScreen
                key={selectedId}
                conversationId={selectedId}
                onClose={() => setSelectedId(null)}
                onConversationResolved={onChatResolved}
              />
            ) : (
              <View style={styles.emptyChat}>
                <Logo size={30} />
                <Text style={styles.emptyChatText}>
                  {t('web.selectConversation')}
                </Text>
                <NeonButton
                  title={t('web.startChat')}
                  onPress={() => router.navigate('/(tabs)/discover')}
                />
              </View>
            )}
          </View>
        </View>
      </TabSwipe>
    );
  }

  return (
    <TabSwipe current="chats">
      <Screen style={Platform.OS === 'web' ? { height: winH } : undefined}>{listBody}</Screen>
    </TabSwipe>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  /** هيدر المحادثات: صورة + عنوان في النص + محادثة جديدة */
  chatsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    position: 'relative',
  },
  chatsTitle: {
    position: 'absolute',
    start: 0,
    end: 0,
    textAlign: 'center',
    color: colors.text,
    fontSize: fonts.sizes.xl - 1,
    fontWeight: fonts.weights.black,
  },
  filterChips: {
    flexDirection: 'row',
    gap: spacing.xl + 2,
    paddingVertical: spacing.sm,
  },
  filterChipText: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  filterChipOn: { color: colors.primaryBright },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    marginVertical: spacing.md,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    marginBottom: spacing.xs,
  },
  // زر مسح البحث: هدف لمس 44×44 صريح (الأيقونة 18 بس) — hitSlop
  // لوحده كان ممكن يتقص عند حدود الشريط أو يتداخل مع حقل البحث.
  // الهوامش السالبة بتعوّض الحجم عشان الشريط ما يكبرش بصريًا.
  searchClear: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: -8,
    marginEnd: -13,
  },
  searchInput: {
    flex: 1,
    color: colors.text,
    fontSize: fonts.sizes.md,
    paddingVertical: 0,
    outlineWidth: 0,
    outlineStyle: 'none' as 'solid',
  },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.xxl,
    fontSize: fonts.sizes.md,
    lineHeight: 24,
  },
  /** صف سادة بلا إطار ولا زجاج (ترتيب معتمد) */
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    paddingVertical: 11,
    paddingHorizontal: 0,
  },
  rowSide: { alignItems: 'center', gap: 7, flexShrink: 0 },
  /** الصف المختار في الـ master-detail على الديسكتوب */
  rowSelected: {
    backgroundColor: colors.surface,
  },
  /** hover على الويب بس (بيتظبط من onHoverIn/Out) */
  rowHover: {
    backgroundColor: colors.surface,
  },
  /** ويب ديسكتوب: القايمة + الشات جنب بعض بملء الارتفاع */
  desktopWrap: {
    flex: 1,
    flexDirection: 'row',
  },
  listPane: {
    width: 380,
    flexShrink: 0,
    height: '100%',
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.surface,
  },
  chatPane: {
    flex: 1,
    minWidth: 0,
  },
  emptyChat: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
    padding: spacing.xxl,
  },
  emptyChatText: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    textAlign: 'center',
    lineHeight: 24,
  },
  avatar: { width: 52, height: 52, borderRadius: 26 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { color: colors.text, fontSize: fonts.sizes.md + 1, fontWeight: fonts.weights.bold },
  nameUnread: { fontWeight: fonts.weights.black },
  preview: { color: colors.muted, fontSize: fonts.sizes.sm + 1, marginTop: 3 },
  previewEmpty: { color: colors.faint },
  time: { color: colors.muted, fontSize: fonts.sizes.xs + 1 },
  timeUnread: { color: colors.primaryBright, fontWeight: fonts.weights.bold },
  unreadDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.accent,
  },
  previewUnread: { color: colors.text, fontWeight: fonts.weights.bold },
  /** «مسودة:» بنفسجية عريضة — العلامة الوحيدة الملونة في المعاينة */
  draftLabel: { color: colors.primaryBright, fontWeight: fonts.weights.bold },
  /** صف طلبات الرسائل + شارة العدد */
  requestsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 11,
  },
  requestsText: {
    flex: 1,
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  requestsBadge: {
    minWidth: 22,
    minHeight: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  requestsBadgeText: { color: colors.white, fontSize: fonts.sizes.xs + 1, fontWeight: fonts.weights.bold },
  /** قبول/رفض في صف الطلب */
  decideBtns: { flexDirection: 'row', gap: spacing.sm, flexShrink: 0 },
  decideBtn: {
    paddingHorizontal: 14,
    // هدف لمس ≥44 مع hitSlop={4} — الحبة أطول سنة جوه صف أطول منها أصلًا
    paddingVertical: 11,
    borderRadius: 999,
    backgroundColor: colors.surface,
  },
  acceptBtn: { backgroundColor: colors.primary },
  acceptText: { color: colors.white, fontSize: fonts.sizes.sm + 1, fontWeight: fonts.weights.bold },
  rejectText: { color: colors.danger, fontSize: fonts.sizes.sm + 1, fontWeight: fonts.weights.bold },
});
