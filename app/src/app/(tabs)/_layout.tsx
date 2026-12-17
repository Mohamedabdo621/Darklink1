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
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useAuth, getCachedProfile } from '../../contexts/AuthContext';
import { NeonButton } from '../../components/ui';
import { HomeSkeleton } from '../../components/Skeleton';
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
import { TabPagerProvider } from '../../lib/tabPager';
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
// التنقّل على الناتيف بـ pager مخصص بقفل اتجاه مبكر (TabPager.native)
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

const TabButton = forwardRef<
  any,
  TabTriggerSlotProps & {
    icon: string;
    iconFocused: string;
    label: string;
    badge?: number;
    active: boolean;
    /** موضع الخانة وتقدّم الصفحات المستمر — لون الأيقونة والتسمية
     *  بيندمجوا بالتدريج مع السحبة بلا قفزة عند نص الطريق
     *  (نموذج darklink-capsule-smooth، قرار Alex 2026-12-17) */
    index: number;
    progress: SharedValue<number>;
    onTabPress?: () => void;
  }
>(function TabButton({ icon, iconFocused, label, badge, active, index, progress, onTabPress, isFocused: _isFocused, ...props }, ref) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  // قرب الخانة من الصفحة المعروضة: ١ عندها و٠ عند جارتها
  const outlineStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.abs(progress.value - index)),
  }));
  const filledStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, 1 - Math.abs(progress.value - index)),
  }));
  const labelStyle = useAnimatedStyle(() => ({
    color: interpolateColor(
      progress.value,
      [index - 1, index, index + 1],
      [colors.muted, colors.tabActiveFg, colors.muted],
    ),
  }));
  return (
    <Pressable
      ref={ref}
      {...props}
      accessibilityState={{ selected: active }}
      onPress={(e) => {
        Haptics.selectionAsync().catch(() => {});
        // الـ pager يتحرك الأول (انزلاق ناتيف)، وبعدين التنقّل
        // بالمسار يثبّت الحالة — الاتنين لنفس الهدف فمفيش قفزة.
        onTabPress?.();
        props.onPress?.(e);
      }}
      style={({ pressed }) => [
        styles.tab,
        // رد فعل الدوسة محسوس: انكماش بسيط + شفافية لحظية
        pressed ? styles.tabPressed : null,
      ]}>
      <View style={styles.iconWrap}>
        {/* أيقونتين فوق بعض (خط/مليانة) وشفافيتهما بتتبدّل
            بالتدريج مع تقدّم الصفحات — مفيش تبديل فجائي */}
        <Reanimated.View style={outlineStyle}>
          <Ionicons name={icon as never} size={22} color={colors.muted} />
        </Reanimated.View>
        <Reanimated.View style={[styles.iconFilled, filledStyle]}>
          <Ionicons name={iconFocused as never} size={22} color={colors.tabActiveFg} />
        </Reanimated.View>
        {badge != null && badge > 0 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badge > 99 ? '99+' : String(badge)}</Text>
          </View>
        ) : null}
      </View>
      <Reanimated.Text
        style={[styles.label, active ? styles.labelActive : null, labelStyle]}>
        {label}
      </Reanimated.Text>
    </Pressable>
  );
});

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
  // الشريط عايم فوق المحتوى (absolute) وبيختفي مع التمرير لتحت
  // ويرجع مع الطلوع (زي Nova): الحركة انزلاق + شفافية بس،
  // من غير أي تغيير في ارتفاع الحاوية — المحتوى ثابت المقاس
  // فمفيش نطة ارتفاع ولا إعادة تخطيط للصفحات وهي بتتسحب.
  const tabBarHidden = useTabBarHidden();
  const [tabBarAnim] = useState(() => new Animated.Value(1));
  useEffect(() => {
    Animated.timing(tabBarAnim, {
      toValue: tabBarHidden ? 0 : 1,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [tabBarHidden, tabBarAnim]);
  // تبديل التبويب بيظهر الشريط دايمًا — شاشة لسه مبلّغتش (محادثات/
  // بحث على الموبايل، الليست بتاعتهم خاصة ومفيش مكوّن مشترك
  // يبلّغ عنهم) مينفعش تستقبل شريط مختفي من الشاشة اللي قبلها.
  const pathname = usePathname();
  useEffect(() => {
    showTabBar();
  }, [pathname]);
  // كبسولة التبويب النشط مربوطة بموضع الصفحات نفسه: pageProgress
  // تقدّم منطقي مستمر (0..3) بييجي من onPageScroll بتاع الـ pager
  // لحظة بلحظة، فالكبسولة بتمشي مع إصبعك بالظبط — في العربي
  // أول تبويب (الرئيسية) على اليمين فالكبسولة بتتحرك شمال مع
  // تقدّم الصفحات، وفي الإنجليزي العكس. على الويب (مفيش pager)
  // نفس القيمة بتتحرك بأنيميشن عند تبديل التبويب.
  // شاشة مش في الشريط (المجتمع) = مفيش كبسولة.
  const activeTabIndex = TABS.findIndex((tab) => pathname.endsWith(`/${tab.name}`));
  const usePager = Platform.OS !== 'web' && activeTabIndex >= 0;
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
  // تأجيل تركيب الصفحات غير المزارة (أداء): قبل كده الأربع صفحات
  // كانت بتتركّب دايمًا فجلبها وrealtime ومشغلاتها بيشتغلوا كلهم
  // من أول فتح. دلوقتي الصفحة بتتركّب أول مرة تبقى هي الأقرب
  // (دوسة تبويب/نص سحبة/تنقّل خارجي) وبعدها بتفضل مركّبة بحالتها.
  // قبل الزيارة مكانها هيكل انتظار خفيف بيتسحب مع الصفحات عادي،
  // فالسحب والكبسولة زي ما هما والـ pager نفسه ما اتلمسش.
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<number>>(
    () => new Set([activeTabIndex >= 0 ? activeTabIndex : 0]),
  );
  const markVisited = useCallback((index: number) => {
    setVisitedTabs((prev) => {
      if (prev.has(index)) return prev;
      const next = new Set(prev);
      next.add(index);
      return next;
    });
  }, []);
  // مزامنة النشط البصري مع المسار أثناء الرندر (نمط React
  // المعتمد بدل setState جوه effect) — السحب بيحرّكه بعد كده
  // من onPageProgress لحد ما المسار يستقر على صفحة جديدة.
  const [syncedActive, setSyncedActive] = useState(activeTabIndex);
  if (activeTabIndex >= 0 && activeTabIndex !== syncedActive) {
    setSyncedActive(activeTabIndex);
    // على الناتيف النشط البصري بيتبع تقدّم السحبة نفسه
    // (onPageProgress) — مزامنته مع المسار فورًا كانت بتقفز
    // بالأيقونة العريضة لهدفها قبل ما الكبسولة توصل (نطة).
    // الويب مفيهوش سحب صفحات فبيتزامن مع المسار على طول.
    if (Platform.OS === 'web') setVisualTabIndex(activeTabIndex);
    // تنقّل خارجي لتبويب لسه ما اتزارش: ركّبه دلوقتي
    if (!visitedTabs.has(activeTabIndex)) {
      const next = new Set(visitedTabs);
      next.add(activeTabIndex);
      setVisitedTabs(next);
    }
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
  const capsuleStyle = useAnimatedStyle(() => ({
    opacity: capsuleOpacity.value,
    transform: [
      {
        translateX: interpolate(
          pageProgress.value,
          [0, TABS.length - 1],
          [capsuleFrom, capsuleTo],
          'clamp',
        ),
      },
    ],
  }));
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
        duration: 340,
        // بلا overshoot: الكبسولة توصل مكانها وتقف، ما تعدّيهوش وترجع
        easing: ReanimatedEasing.out(ReanimatedEasing.cubic),
      });
    } else if (currentPageRef.current !== activeTabIndex) {
      // تنقّل خارجي لتبويب (رابط/زر من شاشة تانية) والـ pager
      // واقف على صفحة تانية: حرّكه بنفس الانزلاق الناتيف.
      currentPageRef.current = activeTabIndex;
      pagerRef.current?.setPage(activeTabIndex);
    }
  }, [activeTabIndex, usePager, pageProgress, capsuleOpacity]);
  // رجوع الـ pager بعد شاشة المجتمع: بيتركّب من جديد على صفحة
  // التبويب الحالي، فالكبسولة تتحط على موضعها فورًا بلا انزلاق
  // من موضع قديم.
  const pagerMountedRef = useRef(false);
  useEffect(() => {
    if (usePager && !pagerMountedRef.current && activeTabIndex >= 0) {
      currentPageRef.current = activeTabIndex;
      // eslint-disable-next-line react-hooks/immutability -- قيمة مشتركة Reanimated، الكتابة عليها هي واجهتها
      pageProgress.value = activeTabIndex;
    }
    pagerMountedRef.current = usePager;
  }, [usePager, activeTabIndex, pageProgress]);
  const pathnameRef = useRef(pathname);
  const usePagerRef = useRef(usePager);
  useEffect(() => {
    pathnameRef.current = pathname;
    usePagerRef.current = usePager;
  }, [pathname, usePager]);
  const onPageProgress = useCallback(
    (progress: number) => {
      // eslint-disable-next-line react-hooks/immutability -- قيمة مشتركة Reanimated، الكتابة عليها هي واجهتها
      pageProgress.value = progress;
      const nearest = Math.round(progress);
      if (nearest !== visualRef.current) {
        visualRef.current = nearest;
        setVisualTabIndex(nearest);
        // الصفحة بقت هي الأقرب (نص السحبة): أول زيارة = تركيب وجلب
        markVisited(nearest);
      }
    },
    [pageProgress, markVisited],
  );
  const onPageSelected = useCallback((index: number) => {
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
  const onTabPress = useCallback(
    (index: number) => {
      showTabBar();
      // ركّب الصفحة قبل الانزلاق عشان جلبها يبدأ مع الحركة
      markVisited(index);
      if (usePagerRef.current && index !== currentPageRef.current) {
        currentPageRef.current = index;
        pagerRef.current?.setPage(index);
      }
    },
    [markVisited],
  );
  // عناصر الصفحات: ريندر الشريط ما يبنيش الشاشات من جديد (الصفحات
  // memo بلا props)، والقائمة بتتبني بس لما صفحة تتزار أول مرة.
  // غير المزارة مكانها هيكل خفيف — لا جلب ولا realtime ولا مشغلات.
  const pagerPages = useMemo(() => {
    const pages = [HomePage, ChatsPage, DiscoverPage, ProfilePage];
    return pages.map((Page, i) => (
      <View key={TABS[i].name} style={{ flex: 1 }} collapsable={false}>
        {visitedTabs.has(i) ? (
          <Page />
        ) : (
          <View
            style={{ flex: 1, paddingHorizontal: spacing.md, paddingTop: 72, gap: 14 }}>
            {[0, 1, 2, 3].map((row) => (
              <View
                key={row}
                style={{
                  height: 64,
                  borderRadius: radius.lg,
                  backgroundColor: colors.surface,
                }}
              />
            ))}
          </View>
        )}
      </View>
    ));
  }, [visitedTabs, colors.surface]);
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
  // حارس مصادقة التبويبات: أثناء تحميل الجلسة هيكل الرئيسية
  // (فتح فوري)، ومن غير جلسة تحويل لتسجيل الدخول — التبويبات
  // مبتتركّبش ولا بتجلب بيانات قبل الجلسة.
  if (loading) return <HomeSkeleton />;
  if (!session) return <Redirect href="/(auth)/login" />;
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
              onPageProgress={onPageProgress}
              onPageSelected={onPageSelected}>
              {pagerPages}
            </TabPager>
          </TabPagerProvider>
        ) : (
          // ويب + شاشة المجتمع المخفية: المسار العادي زي ما كان
          <TabSlot />
        )}
        {isDesktopWeb ? null : (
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
          <TabList
            style={styles.bar}
            onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}>
            {/* بلور خفيف ورا الأيقونات فوق لون الشريط شبه المعتم
                (حبة عايمة زي المعاينة المعتمدة). */}
            <BlurView
              intensity={resolved === 'light' ? 40 : 50}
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
                  index={tabIndex}
                  progress={pageProgress}
                  onTabPress={() => onTabPress(tabIndex)}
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
          </Animated.View>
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
  iconWrap: { position: 'relative', width: 22, height: 22 },
  iconFilled: { position: 'absolute', top: 0, start: 0 },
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
