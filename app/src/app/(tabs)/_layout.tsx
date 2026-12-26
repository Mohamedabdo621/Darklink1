import React, { forwardRef, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { isAppRTL } from '../../lib/direction';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect, router, usePathname } from 'expo-router';
import { Tabs, TabList, TabTrigger, TabSlot } from 'expo-router/ui';
import type { TabTriggerSlotProps } from 'expo-router/ui';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import Reanimated, {
  Easing as ReanimatedEasing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useAuth, getCachedProfile } from '../../contexts/AuthContext';
import { NeonButton } from '../../components/ui';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { fonts, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import { useUnreadChatsTotal } from '../../lib/useUnreadChatsTotal';
import { useFollowRequestsCount } from '../../lib/useFollowRequestsCount';
import {
  reportTabBarScroll,
  showTabBar,
  useTabBarHidden,
} from '../../lib/tabBarScroll';
import type { ThemeColors } from '../../theme';
import TabPager, { type TabPagerHandle } from '../../components/TabPager';
import {
  TabPagerProvider,
  TabPageProvider,
  setFeedVideoGateTab,
} from '../../lib/tabPager';
import { useTabSwipeLocked } from '../../lib/tabSwipeLock';
import Home from './home';
import Chats from './chats';
import Discover from './discover';
import ProfileTab from './profile';
// الصفحات الأربع معزولة بـ memo: تحديث الشريط (كبسولة/أيقونة نشطة/
// شارات/إخفاء) ما يعيدش ريندر الشاشات في نص السحبة — ده كان سبب
// التهنيج (ريندر الأربع شاشات عند عبور نص السحبة وعند الاستقرار).
const HomePage = memo(Home);
const ChatsPage = memo(Chats);
const DiscoverPage = memo(Discover);
const ProfilePage = memo(ProfileTab);
// شريط تبويبات سفلي عايم هادي بأيقونات خط رفيع (ليل هادي/فاتح هادي)
// التنقّل على الناتيف بـ pager ناتيف (react-native-pager-view)
// بيتبع الإصبع والكبسولة مربوطة بموضع الصفحات؛ المسارات لسه
// expo-router/ui Tabs (الويب والمجتمع بيترسموا بـ TabSlot).
// أربع خانات فقط (معتمد 2026-12-15): الرئيسية (التايم لاين) ·
// المحادثات · البحث · البروفايل. شاشة المجتمع (timeline) مخفية من
// الشريط فقط ولسه موجودة وقابلة للوصول من الرئيسية — لا حذف.
const TABS = [
  { name: 'home', href: '/(tabs)/home', icon: 'home-outline', iconFocused: 'home', labelKey: 'tabs.home' },
  { name: 'chats', href: '/(tabs)/chats', icon: 'paper-plane-outline', iconFocused: 'paper-plane', labelKey: 'tabs.chats' },
  { name: 'discover', href: '/(tabs)/discover', icon: 'search-outline', iconFocused: 'search', labelKey: 'tabs.discover' },
  { name: 'profile', href: '/(tabs)/profile', icon: 'person-outline', iconFocused: 'person', labelKey: 'tabs.profile' },
] as const;

// memo + أنماط/ألوان جاية من الـ layout: ريندر الشريط (شارة
// اتغيّرت/إخفاء) ما يعيدش ريندر الأزرار اللي حالتها ما اتغيّرتش،
// ومفيش StyleSheet.create منفصل لكل زر.
const TabButton = memo(
  forwardRef<
    any,
    TabTriggerSlotProps & {
      icon: string;
      iconFocused: string;
      label: string;
      badge?: number;
      active: boolean;
      colors: ThemeColors;
      styles: ReturnType<typeof makeStyles>;
      onTabPressIn?: () => void;
      onTabPress?: () => void;
      onTabPressOut?: () => void;
    }
  >(function TabButton(
    { icon, iconFocused, label, badge, active, colors, styles, onTabPressIn, onTabPress, onTabPressOut, isFocused: _isFocused, ...props },
    ref,
  ) {
    return (
      <Pressable
        ref={ref}
        {...props}
        accessibilityState={{ selected: active }}
        onPressIn={(e) => {
          Haptics.selectionAsync().catch(() => {});
          // دوس فوري: الـ pager والكبسولة والأيقونة بيتحركوا من
          // لحظة اللمس، مش بعد رفع الإصبع. التنقّل بالمسار بييجي
          // مع onPress ويثبّت نفس الهدف فمفيش قفزة، ولو الإصبع
          // انزلق بره الزر من غير دوسة onTabPressOut بيرجّع كل
          // حاجة لمكانها.
          onTabPressIn?.();
          props.onPressIn?.(e);
        }}
        onPress={(e) => {
          onTabPress?.();
          props.onPress?.(e);
        }}
        onPressOut={(e) => {
          onTabPressOut?.();
          props.onPressOut?.(e);
        }}
        style={({ pressed }) => [
          styles.tab,
          // رد فعل الدوسة محسوس: انكماش بسيط + شفافية لحظية
          pressed ? styles.tabPressed : null,
        ]}>
        <View style={styles.iconWrap}>
          <Ionicons
            name={(active ? iconFocused : icon) as never}
            size={22}
            color={active ? colors.tabActiveFg : colors.muted}
          />
          {badge != null && badge > 0 ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{badge > 99 ? '99+' : String(badge)}</Text>
            </View>
          ) : null}
        </View>
        <Text
          style={[
            styles.label,
            active ? styles.labelActive : null,
            { color: active ? colors.tabActiveFg : colors.muted },
          ]}>
          {label}
        </Text>
      </Pressable>
    );
  }),
);

// غلاف إخفاء/إظهار الشريط معزول في مكوّن صغير: تبديل الإخفاء
// أثناء التمرير بيعيد ريندر الغلاف بس، مش الـ layout كله ولا
// أزرار التبويبات (الأطفال عنصر ثابت من الـ layout فبيتخطّوا).
// الشريط عايم فوق المحتوى (absolute) وبيختفي مع التمرير لتحت
// ويرجع مع الطلوع (زي Nova): الحركة انزلاق + شفافية بس على
// الناتيف (useNativeDriver)، من غير أي تغيير في ارتفاع الحاوية
// — المحتوى ثابت المقاس فمفيش نطة ارتفاع ولا إعادة تخطيط.
function TabBarShell({
  bottomMargin,
  children,
}: {
  bottomMargin: number;
  children: React.ReactNode;
}) {
  const tabBarHidden = useTabBarHidden();
  const [tabBarAnim] = useState(() => new Animated.Value(1));
  useEffect(() => {
    Animated.timing(tabBarAnim, {
      toValue: tabBarHidden ? 0 : 1,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [tabBarHidden, tabBarAnim]);
  return (
    <Animated.View
      pointerEvents={tabBarHidden ? 'none' : 'auto'}
      style={{
        // عايم فوق المحتوى: موضع مطلق ثابت المقاس،
        // الإخفاء انزلاق لتحت بس — بلا نطة ارتفاع
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 10,
        opacity: tabBarAnim,
        transform: [
          {
            translateY: tabBarAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [56 + bottomMargin + 24, 0],
            }),
          },
        ],
      }}>
      {children}
    </Animated.View>
  );
}

export default function TabsLayout() {
  const { colors, resolved } = useTheme();
  const { t } = useTranslation();
  const { session, profile, loading, profileError, suspended, refreshProfile, signOut } =
    useAuth();
  // شارة عدد الرسايل غير المقروءة على تبويب المحادثات — بتظهر وانت في
  // أي تبويب تاني، وبتختفي لما مفيش رسايل متقريتش.
  const unreadChats = useUnreadChatsTotal();
  // شارة طلبات المتابعة على تبويب البروفايل — نفس عدّاد البروفايل
  const followRequests = useFollowRequestsCount();
  // على الديسكتوب الشريط الجانبي (WebShell) بيحل محل شريط التبويبات
  // السفلي — فالشريط السفلي بيختفي على الويب العريض بس.
  const isDesktopWeb = useIsDesktopWeb();
  // مسافة أمان سفلية على الموبايل — الشريط كان قاعد على حافة الشاشة
  // وبيتداخل مع شريط إيماءات أندرويد.
  const insets = useSafeAreaInsets();
  // هامش سفلي عايم واضح (المعاينة المعتمدة: 16 على الأقل) — حتى لو
  // inset الإيماءات صفر على موبايل Alex، الشريط ميلزقش تحت.
  const bottomMargin = Math.max(16, spacing.sm + (Platform.OS === 'web' ? 0 : insets.bottom));
  const styles = useMemo(
    () => makeStyles(colors, bottomMargin),
    [colors, bottomMargin],
  );
  // تبديل التبويب بيظهر الشريط دايمًا — شاشة لسه مبلّغتش (محادثات/
  // بحث على الموبايل، الليست بتاعتهم خاصة ومفيش مكوّن مشترك
  // يبلّغ عنهم) مينفعش تستقبل شريط مختفي من الشاشة اللي قبلها.
  const pathname = usePathname();
  useEffect(() => {
    showTabBar();
  }, [pathname]);
  // كبسولة التبويب النشط مربوطة بموضع الصفحات نفسه: pageProgress
  // تقدّم منطقي مستمر (0..3) قيمة مشتركة بيكتبها الـ pager على
  // UI thread والكبسولة بتقراها مباشرة، فبتمشي مع إصبعك بالظبط
  // من غير عبور لخيط JS مع كل فريم — في العربي
  // أول تبويب (الرئيسية) على اليمين فالكبسولة بتتحرك شمال مع
  // تقدّم الصفحات، وفي الإنجليزي العكس. على الويب (مفيش pager)
  // نفس القيمة بتتحرك بأنيميشن عند تبديل التبويب.
  // شاشة مش في الشريط (المجتمع) = مفيش كبسولة.
  const activeTabIndex = TABS.findIndex((tab) => pathname.endsWith(`/${tab.name}`));
  // الـ pager بيفضل مركّب طول ما إحنا على الناتيف، حتى لو شاشة فوق
  // التبويبات مفتوحة (تعليقات/بروفايل/إشعارات): المسار بيخرج من
  // التبويبات (activeTabIndex = ‎-1) لكن الصفحات الأربع لازم تفضل
  // حية تحتها — لو الـ pager اتفك واتركّب عند الرجوع، التغذية
  // بترجع بتحميل من الصفر وموضع التمرير بيضيع. المجتمع بس هو اللي
  // بيترسم بـ TabSlot بدل الـ pager (شاشة تبويب مخفية حقيقية).
  const isTimelineRoute = /(^|\/)(?:\(tabs\)\/)?timeline$/.test(pathname);
  const usePager = Platform.OS !== 'web' && !isTimelineRoute;
  const rtl = isAppRTL();
  const [barWidth, setBarWidth] = useState(0);
  // تقدّم الصفحات وشفافية الكبسولة على UI thread (Reanimated):
  // السحب بيكتب قيمة مشتركة بس، والحركة بتترسم بره خيط JS.
  const pageProgress = useSharedValue(activeTabIndex >= 0 ? activeTabIndex : 0);
  const capsuleOpacity = useSharedValue(0);
  // الأيقونة/التسمية النشطة بتتبع أقرب صفحة أثناء السحب (مش بس
  // عند الاستقرار) — بتتحدّث بس لما الأقرب يتغيّر، فمفيش ريندر
  // مع كل حدث سحب.
  const [visualTabIndex, setVisualTabIndex] = useState(
    activeTabIndex >= 0 ? activeTabIndex : 0,
  );
  const visualRef = useRef(visualTabIndex);
  // مزامنة النشط البصري مع المسار أثناء الرندر (نمط React
  // المعتمد بدل setState جوه effect) — السحب بيحرّكه بعد كده
  // من onPageStateChange لحد ما المسار يستقر على صفحة جديدة.
  const [syncedActive, setSyncedActive] = useState(activeTabIndex);
  if (activeTabIndex >= 0 && activeTabIndex !== syncedActive) {
    setSyncedActive(activeTabIndex);
    setVisualTabIndex(activeTabIndex);
  }
  const pagerRef = useRef<TabPagerHandle>(null);
  const currentPageRef = useRef(activeTabIndex >= 0 ? activeTabIndex : 0);
  const carouselLocked = useTabSwipeLocked();
  const tabWidth = barWidth / TABS.length;
  const capsuleWidth = Math.max(0, Math.min(tabWidth - 6, 84));
  // الكبسولة مربوطة بحافة البداية المنطقية (start: 0 تحت) وبتتحرك
  // ناحية النهاية بعدد الخانات: في العربي البداية يمين والحركة
  // شمال (translateX سالب)، وفي الإنجليزي البداية شمال والحركة
  // يمين (موجب). ممنوع left هنا: React Native بيبدّل left/right
  // في RTL (swapLeftAndRightInRTL) فالكبسولة كانت بتتثبّت على
  // اليمين وتتزاح يمين كمان — انعكاس مزدوج بيوقفها تحت
  // «الرئيسية» مهما كان التبويب المفتوح (لقطة Alex 2026-12-16).
  const slotX = (i: number) => {
    const fromStart = i * tabWidth + (tabWidth - capsuleWidth) / 2;
    return rtl ? -fromStart : fromStart;
  };
  const capsuleFrom = slotX(0);
  const capsuleTo = slotX(TABS.length - 1);
  const capsuleStyle = useAnimatedStyle(
    () => ({
      opacity: capsuleOpacity.value,
      transform: [
        {
          // بلا clamp: الكبسولة بتتبع مقاومة الطرفين زي الصفحات
          // بالظبط (التقدّم نفسه مقصوص على المجاورة ومقاومة
          // الطرف، فمفيش هروب بره الشريط).
          translateX: interpolate(
            pageProgress.value,
            [0, TABS.length - 1],
            [capsuleFrom, capsuleTo],
          ),
        },
      ],
    }),
    [capsuleFrom, capsuleTo],
  );
  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability -- قيمة مشتركة Reanimated، الكتابة عليها هي واجهتها
    capsuleOpacity.value = withTiming(activeTabIndex >= 0 ? 1 : 0, {
      duration: 180,
    });
    if (activeTabIndex < 0) return;
    visualRef.current = activeTabIndex;
    if (!usePager) {
      // ويب: مفيش سحب صفحات، الكبسولة تنزلق بالأنيميشن
      // eslint-disable-next-line react-hooks/immutability -- قيمة مشتركة Reanimated، الكتابة عليها هي واجهتها
      pageProgress.value = withTiming(activeTabIndex, {
        duration: 220,
        easing: ReanimatedEasing.bezier(0.3, 0.9, 0.3, 1.05),
      });
    } else if (currentPageRef.current !== activeTabIndex) {
      // تنقّل خارجي لتبويب (رابط/زر من شاشة تانية) والـ pager
      // واقف على صفحة تانية: حرّكه بنفس الانزلاق الناتيف.
      // مغادرة الصفحة الحالية: بوابة الفيديو تقفل فورًا وتفتح
      // عند الاستقرار على الهدف (onPageStateChange).
      setFeedVideoGateTab(null);
      currentPageRef.current = activeTabIndex;
      pagerRef.current?.setPage(activeTabIndex);
    } else if (Math.abs(pageProgress.value - activeTabIndex) < 0.001) {
      // المسار وصل بعد ما الـ pager استقر فعلًا (تنقّل اتأخر عن
      // حدث الاستقرار): البوابة تفتح هنا بدل ما تفضل مقفولة.
      setFeedVideoGateTab(activeTabIndex);
    }
  }, [activeTabIndex, usePager, pageProgress, capsuleOpacity]);
  // رجوع الـ pager بعد شاشة المجتمع: بيتركّب من جديد على صفحة
  // التبويب الحالي، فالكبسولة تتحط على موضعها فورًا بلا انزلاق
  // من موضع قديم.
  const pagerMountedRef = useRef(false);
  useEffect(() => {
    if (usePager && !pagerMountedRef.current && activeTabIndex >= 0) {
      currentPageRef.current = activeTabIndex;
      // الـ pager اتركّب مستقرًا على التبويب الحالي: بوابته تفتح
      setFeedVideoGateTab(activeTabIndex);
      // eslint-disable-next-line react-hooks/immutability -- قيمة مشتركة Reanimated، الكتابة عليها هي واجهتها
      pageProgress.value = activeTabIndex;
    }
    pagerMountedRef.current = usePager;
  }, [usePager, activeTabIndex, pageProgress]);
  // مزامنة بوابة فيديو التغذية مع المسار: شاشة بره التبويبات
  // (مجتمع/بروفايل مستخدم فوق التبويبات) = مفيش تبويب نشط
  // ففيديوهات التبويبات تقف فورًا؛ ويب (بلا pager) = التبويب
  // الحالي هو النشط. على الناتيف مع الـ pager الفتح/القفل من
  // أحداث الـ pager نفسها (سحبة/استقرار/تركيب) مش من هنا —
  // وإلا البوابة تفتح للهدف وهو لسه بينزلق.
  // صفحة الـ pager وقت مغادرة التبويبات لشاشة فوقها — عشان نعرف
  // عند الرجوع هل رجعنا لنفس الصفحة المستقرة ولا لتبويب تاني
  // لسه بينزلق (currentPageRef بيتحرّك بدري مع طلب الانزلاق).
  const pageBeforeOverlayRef = useRef<number | null>(null);
  useEffect(() => {
    if (activeTabIndex < 0) {
      if (pageBeforeOverlayRef.current === null) {
        pageBeforeOverlayRef.current = currentPageRef.current;
      }
      setFeedVideoGateTab(null);
      return;
    }
    const pageBeforeOverlay = pageBeforeOverlayRef.current;
    pageBeforeOverlayRef.current = null;
    if (!usePager) {
      setFeedVideoGateTab(activeTabIndex);
    } else if (pageBeforeOverlay === activeTabIndex) {
      // رجوع من شاشة فوق التبويبات (تعليقات مثلًا) لنفس الصفحة
      // المستقرة: مفيش حدث استقرار جاي يفتح البوابة، فتتفتح هنا
      // عشان فيديوهات التغذية تكمل من موضعها. الرجوع لتبويب
      // مختلف بيعدّي على انزلاق الـ pager وبوابته بتفتح عند
      // الوصول من onPageStateChange زي ما هي.
      setFeedVideoGateTab(activeTabIndex);
    }
  }, [activeTabIndex, usePager]);
  const pathnameRef = useRef(pathname);
  const usePagerRef = useRef(usePager);
  useEffect(() => {
    pathnameRef.current = pathname;
    usePagerRef.current = usePager;
  }, [pathname, usePager]);
  // حالة منفصلة من الـ pager، بتتبعت بس لما تتغيّر (عبور نص
  // صفحة/قفل بوابة/استقرار) — مش مع كل فريم حركة. الكبسولة
  // نفسها على قيمة التقدّم المشتركة بره خيط JS خالص.
  const onPageStateChange = useCallback(
    (nearestPage: number, settledPage: number | null) => {
      // بوابة فيديو التغذية (بند 7): أول ما السحبة تسيب الصفحة
      // المستقرة البوابة تقفل فورًا (الفيديو يقف في نفس اللحظة)،
      // وما تفتحش غير لما الـ pager يستقر على صفحة بالظبط —
      // مرور عابر بصفحة في النص ما يشغّلش فيديوهاتها. الاستقرار
      // تحت شاشة فوق التبويبات ما يفتحش البوابة (المسار مش تبويب).
      if (
        settledPage !== null &&
        pathnameRef.current.endsWith(`/${TABS[settledPage].name}`)
      ) {
        setFeedVideoGateTab(settledPage);
      } else {
        setFeedVideoGateTab(null);
      }
      if (nearestPage !== visualRef.current) {
        visualRef.current = nearestPage;
        setVisualTabIndex(nearestPage);
      }
    },
    [],
  );
  const onPageSelected = useCallback((index: number) => {
    // البوابة ما تفتحش هنا: ده لحظة إفلات الإصبع والانزلاق لسه
    // شغال — الفتح عند الاستقرار الفعلي من onPageStateChange،
    // فالفيديو يكمل من موضعه لما الصفحة توصل مش وهي بتتزحلق.
    if (
      index === currentPageRef.current &&
      pathnameRef.current.endsWith(`/${TABS[index].name}`)
    ) {
      return;
    }
    currentPageRef.current = index;
    showTabBar();
    // navigate مش push: تبديل تبويب حقيقي ما بيكدّسش نسخ
    router.navigate(TABS[index].href);
  }, []);
  // دوس فوري: الحركة تبدأ عند لمس الزر (onPressIn) والمسار
  // يثبّتها عند اكتمال الدوسة (onPress). pressFromRef بيحفظ
  // صفحة الانطلاق عشان لو الإصبع انزلق بره الزر من غير دوسة
  // مكتملة نرجّع الـ pager والكبسولة والأيقونة لمكانهم —
  // المسار ما اتحرّكش أصلًا في الحالة دي.
  const pressFromRef = useRef<number | null>(null);
  const onTabPressIn = useCallback((index: number) => {
    showTabBar();
    if (!usePagerRef.current || index === currentPageRef.current) return;
    pressFromRef.current = currentPageRef.current;
    // مغادرة التبويب الحالي: فيديوهاته تقف فورًا قبل الانزلاق
    setFeedVideoGateTab(null);
    currentPageRef.current = index;
    // الأيقونة النشطة فورًا مع اللمس، مش عند عبور نص الانزلاق
    visualRef.current = index;
    setVisualTabIndex(index);
    pagerRef.current?.setPage(index);
  }, []);
  const onTabPress = useCallback(() => {
    // دوسة مكتملة: المسار بيتحرك لنفس الهدف من TabTrigger،
    // فمفيش تراجع بعد كده.
    pressFromRef.current = null;
    showTabBar();
  }, []);
  const onTabPressOut = useCallback((index: number) => {
    const from = pressFromRef.current;
    if (from === null || index !== currentPageRef.current) return;
    // onPressOut بييجي قبل onPress في نفس الرفعة، فالتراجع
    // بيتأجل لحظة: لو الدوسة اكتملت onTabPress بيصفّر
    // pressFromRef والتراجع ما يحصلش، ولو الإصبع انزلق بره
    // الزر مفيش onPress أصلًا فنرجّع كل حاجة لمكانها.
    setTimeout(() => {
      if (pressFromRef.current !== from) return;
      if (pathnameRef.current.endsWith(`/${TABS[index].name}`)) {
        pressFromRef.current = null;
        return;
      }
      pressFromRef.current = null;
      currentPageRef.current = from;
      visualRef.current = from;
      setVisualTabIndex(from);
      // بوابة الفيديو تفتح عند استقرار الرجوع على صفحة المسار
      // من onPageStateChange زي أي استقرار.
      pagerRef.current?.setPage(from);
    }, 50);
  }, []);
  // معالجات ثابتة لكل تبويب: أزرار memo ما يعيدوش ريندر عشان
  // closure جديدة مع كل ريندر للشريط.
  const tabPressInHandlers = useMemo(
    () => TABS.map((_, index) => () => onTabPressIn(index)),
    [onTabPressIn],
  );
  const tabPressOutHandlers = useMemo(
    () => TABS.map((_, index) => () => onTabPressOut(index)),
    [onTabPressOut],
  );
  // عناصر الصفحات ثابتة مرة واحدة: ريندر الشريط ما يبنيش الشاشات
  // من جديد ولا يمرّر أطفال جداد للـ pager.
  // كل صفحة مغلفة برقمها: فيديو التغذية يعرف صفحته وبوابة
  // التشغيل تقارنها بالتبويب النشط (الصفحات حية مع بعض و
  // useFocusEffect مش بيـblur بينهم).
  // غلاف كل صفحة معتم ومقصوص (تداخل الصفحات 2026-12-20): نفس
  // colors.bg بتاع AppBackground فالشكل المستقر ما يتغيّرش،
  // لكن الصفحة الجاية ما تبانش من فراغات الحالية أثناء السحبة
  // ولا فيض (ظل/عنصر عايم) يعدّي لجارته. الاعتماد على
  // colors.bg بس: تبديل الثيم يعيد بناء الغلافات، والشاشات
  // memo بلا props فما يعيدوش ريندر. الـ pager نفسه بيحط نفس
  // الخلفية والقصّ على طبقة الإزاحة — طبقتين مقصودتين.
  const pageWrapStyle = useMemo(
    () =>
      ({
        flex: 1,
        overflow: 'hidden',
        backgroundColor: colors.bg,
      }) as const,
    [colors.bg],
  );
  const pagerPages = useMemo(
    () => [
      <View key="home" style={pageWrapStyle} collapsable={false}>
        <TabPageProvider index={0}>
          <HomePage />
        </TabPageProvider>
      </View>,
      <View key="chats" style={pageWrapStyle} collapsable={false}>
        <TabPageProvider index={1}>
          <ChatsPage />
        </TabPageProvider>
      </View>,
      <View key="discover" style={pageWrapStyle} collapsable={false}>
        <TabPageProvider index={2}>
          <DiscoverPage />
        </TabPageProvider>
      </View>,
      <View key="profile" style={pageWrapStyle} collapsable={false}>
        <TabPageProvider index={3}>
          <ProfilePage />
        </TabPageProvider>
      </View>,
    ],
    [pageWrapStyle],
  );
  // الويب: الصفحة نفسها بتسكرول في كل التبويبات (بما فيها
  // المحادثات والبحث)، فبنرصد سكرول النافذة هنا مرة واحدة.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onScroll = () =>
      reportTabBarScroll(
        window.scrollY ||
          document.documentElement.scrollTop ||
          document.body.scrollTop ||
          0,
      );
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  // تاريخ الميلاد المحفوظ محليًا من آخر جلب ناجح — احتياطي للبوابة
  // (نفس المنطق في src/app/index.tsx): لو الجلب الحالي فشل/اتأخر
  // والنسخة المحفوظة فيها تاريخ ميلاد، مفيش تحويل لصفحة إكمال البيانات.
  const [cachedBirthdate, setCachedBirthdate] = useState<string | null>(null);
  const [cacheReady, setCacheReady] = useState(false);

  useEffect(() => {
    let live = true;
    getCachedProfile().then((p) => {
      if (!live) return;
      setCachedBirthdate(p?.birthdate ?? null);
      setCacheReady(true);
    });
    return () => {
      live = false;
    };
  }, []);
  // الجلب فشل (شبكة/قاعدة) — شاشة إعادة محاولة بدل التحويل لصفحة
  // إكمال البيانات (بتغطي كمان الدخول من لينك تأكيد الإيميل).
  if (!loading && session && profileError) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 16,
          paddingHorizontal: 24,
        }}>
        <Text
          style={{ color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold, textAlign: 'center' }}>
          {t('misc.profileLoadFailed')}
        </Text>
        <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, textAlign: 'center', lineHeight: 20 }}>
          {t('misc.checkNetRetry')}
        </Text>
        <NeonButton title={t('common.retry')} onPress={() => void refreshProfile()} />
        <Pressable onPress={() => void signOut()} style={{ paddingVertical: 12 }}>
          <Text style={{ color: colors.faint, fontSize: fonts.sizes.sm }}>{t('misc.logout')}</Text>
        </Pressable>
      </View>
    );
  }
  // حساب موقوف من الإدارة — شاشة الإيقاف (قبل بوابة إكمال البيانات)
  if (!loading && session && suspended) {
    return <Redirect href="/suspended" />;
  }
  // ملفه ناقص تاريخ الميلاد → صفحة إكمال البيانات (بتغطي كمان الدخول من لينك تأكيد الإيميل)
  // — بس لما الجلب يكون نجح (profile موجود من غير birthdate، أو مفيش صف من غير خطأ)،
  // ولو النسخة المحفوظة محليًا فيها تاريخ ميلاد، مفيش تحويل أصلًا.
  if (!loading && cacheReady && session && !profile?.birthdate && !cachedBirthdate) {
    return <Redirect href="/complete-profile" />;
  }
  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      {/* الخلفية الهادية بتيجي من الـ root layout ورا كل حاجة. */}
      <Tabs>
        {usePager ? (
          // ناتيف: الأربع صفحات في pager واحد بيتبع الإصبع،
          // والمسار بيتلحق بالصفحة المستقرة (onPageSelected).
          // كاروسيل صور ماسك السحبة = سحب الـ pager واقف.
          <TabPagerProvider>
            <TabPager
              ref={pagerRef}
              initialPage={activeTabIndex}
              rtl={rtl}
              scrollEnabled={!carouselLocked}
              progress={pageProgress}
              onPageStateChange={onPageStateChange}
              onPageSelected={onPageSelected}>
              {pagerPages}
            </TabPager>
          </TabPagerProvider>
        ) : (
          // ويب + شاشة المجتمع المخفية: المسار العادي زي ما كان،
          // مغلف برقم التبويب الحالي (أو null للمجتمع) عشان بوابة
          // فيديو التغذية تعرف الصفحة دي تبع أنهي تبويب.
          <TabPageProvider index={activeTabIndex >= 0 ? activeTabIndex : null}>
            <TabSlot />
          </TabPageProvider>
        )}
        {isDesktopWeb ? null : (
          <TabBarShell bottomMargin={bottomMargin}>
            <TabList
              style={styles.bar}
              onLayout={(e) => {
                const width = e.nativeEvent.layout.width;
                // نفس العرض = مفيش ريندر (onLayout ممكن يتكرر)
                setBarWidth((prev) => (prev === width ? prev : width));
              }}>
              {/* بلور مخفّف ورا الأيقونات فوق لون الشريط شبه
                  المعتم أصلًا (alpha ‏0.92/0.94، فالشكل ما
                  يتغيّرش عمليًا) — تخفيف 2026-12-20: 40/50 ←
                  24/28. على أندرويد blurMethod الافتراضي 'none'
                  (طبقة شفافة بلا بلور حقيقي ولا تكلفته)، فالتخفيف
                  بيفرق على iOS/الويب بس، وممنوع dimezis هنا
                  لأنه هيضيف تكلفة بلور حقيقي فوق صفحات بتتحرك. */}
              <BlurView
                intensity={resolved === 'light' ? 24 : 28}
                tint={resolved === 'light' ? 'light' : 'dark'}
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, { borderRadius: radius.full }]}
              />
              {/* كبسولة النشط المنزلقة — فوق البلور وتحت الأيقونات */}
              {barWidth > 0 ? (
                <Reanimated.View
                  pointerEvents="none"
                  style={[styles.capsule, { width: capsuleWidth }, capsuleStyle]}
                />
              ) : null}
              {TABS.map((tab, tabIndex) => (
                <TabTrigger
                  key={tab.name}
                  name={tab.name}
                  href={tab.href}
                  asChild>
                  <TabButton
                    active={tabIndex === visualTabIndex}
                    colors={colors}
                    styles={styles}
                    onTabPressIn={tabPressInHandlers[tabIndex]}
                    onTabPress={onTabPress}
                    onTabPressOut={tabPressOutHandlers[tabIndex]}
                    icon={tab.icon}
                    iconFocused={tab.iconFocused}
                    label={t(tab.labelKey)}
                    badge={
                      tab.name === 'chats'
                        ? unreadChats
                        : tab.name === 'profile'
                          ? followRequests
                          : 0
                    }
                  />
                </TabTrigger>
              ))}
            </TabList>
          </TabBarShell>
        )}
      </Tabs>
    </View>
  );
}

const makeStyles = (colors: ThemeColors, bottomMargin = 16) => StyleSheet.create({
  /** شريط مستدير عايم هادي — زي المعاينة المعتمدة */
  bar: {
    flexDirection: 'row',
    // الشريط بينعكس مع اللغة: الرئيسية يمين في العربي وشمال في
    // الإنجليزي (ترتيب TABS منطقي، والانعكاس من اتجاه الواجهة)
    backgroundColor: colors.tabBar,
    shadowColor: '#17141F',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 18,
    elevation: 6,
    borderRadius: radius.full,
    // قصّ البلور على شكل الحبة — من غيره الـ BlurView بيطلع مربع من الأطراف
    overflow: 'hidden',
    marginHorizontal: spacing.md,
    // على الموبايل: الشريط بيعوم فوق شريط إيماءات أندرويد بمسافة
    // الأمان السفلية؛ على الويب الـ inset صفر وبيفضل زي ما هو.
    marginBottom: bottomMargin,
    height: 56,
    paddingBottom: 4,
    paddingTop: 4,
    // على الويب: الشريط لازم يبقى مثبّت في أسفل الشاشة — من غيره
    // بيتقص تحت في المحفظة وبيختفي مع السكرول في المتجر (الصفحة
    // نفسها هي اللي بتسكرول، مش الـ TabSlot). على الموبايل بيفضل
    // في التدفق الطبيعي زي ما هو.
    ...(Platform.OS === 'web'
      ? ({
          position: 'fixed',
          left: spacing.md,
          right: spacing.md,
          bottom: 16,
          marginHorizontal: 0,
          marginBottom: 0,
          zIndex: 10,
        } as unknown as ViewStyle)
      : {}),
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 1, zIndex: 1 },
  tabPressed: { opacity: 0.75, transform: [{ scale: 0.92 }] },
  // كبسولة النشط: ارتفاع 46 في نص الشريط (56) زي المعاينة
  capsule: {
    position: 'absolute',
    top: 5,
    // حافة البداية المنطقية — مش left (بيتبدّل في RTL، شوف slotX)
    start: 0,
    height: 46,
    borderRadius: radius.full,
    backgroundColor: colors.tabActiveBg,
    borderWidth: 1,
    borderColor: colors.tabActiveBorder,
  },
  iconWrap: { position: 'relative' },
  // شارة عدد الرسايل غير المقروءة — نص أبيض على بنفسجي التطبيق،
  // بحلقة من لون الشريط تفصلها عن الأيقونة.
  badge: {
    position: 'absolute',
    top: -6,
    end: -10,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.primary,
    borderWidth: 1.5,
    borderColor: colors.tabBar,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  badgeText: { color: colors.onPrimary, fontSize: 10, fontWeight: fonts.weights.bold },
  label: { fontSize: 10, fontWeight: fonts.weights.medium },
  labelActive: { fontWeight: '800' },
});
