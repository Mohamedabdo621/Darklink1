import React, { useEffect, useMemo, useState } from 'react';
import {
  I18nManager,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { router, usePathname } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { Avatar } from './Avatar';
import { Logo } from './ui';
import { WebScrollToTop } from './WebPageScroll';
import {
  WEB_CONTENT_MAX_WIDTH,
  WEB_SIDEBAR_WIDTH,
  useIsDesktopWeb,
} from '../lib/useWebLayout';
import { fonts, radius, spacing, type ThemeColors } from '../theme';

/**
 * غلاف الويب (ويب بس — على الموبايل بيرجّع الأطفال زي ما هم من غير أي تغيير):
 * - على الديسكتوب (≥1024px) ومسجّل دخول: شريط جانبي ثابت على الشمال
 *   (اتجاه LTR ثابت زي شريط التبويبات) + منطقة محتوى بعرض أقصى 1100px.
 * - على موبايل الويب: بيعدّي الأطفال زي ما هم، بس بيحقن CSS الويب
 *   (سكرول بار، focus، منع السكرول الأفقي، تقليل الحركة) وعنوان الصفحة.
 * - مبيظهرش الشريط الجانبي على شاشات الدخول/التسجيل/الترحيب/إكمال البيانات.
 */

type NavItem = {
  key: string;
  href: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  iconActive: React.ComponentProps<typeof Ionicons>['name'];
  labelKey: string;
  /** بادئات مسارات بتخلي العنصر نشط (غير الـ href نفسه) */
  matchPrefixes?: string[];
};

// الشريط الجانبي — نفس تقسيمة الشريط السفلي الجديد (إعادة تصميم
// 2026-12-04): المجتمع اتدمج في الرئيسية، والمحفظة بتتفتح من البروفايل.
const NAV_ITEMS: NavItem[] = [
  { key: 'home', href: '/(tabs)/home', icon: 'home-outline', iconActive: 'home', labelKey: 'tabs.home' },
  { key: 'discover', href: '/(tabs)/discover', icon: 'search-outline', iconActive: 'search', labelKey: 'tabs.search', matchPrefixes: ['/user/'] },
  { key: 'chats', href: '/(tabs)/chats', icon: 'chatbubbles-outline', iconActive: 'chatbubbles', labelKey: 'tabs.chats', matchPrefixes: ['/chat/'] },
  { key: 'notifications', href: '/notifications', icon: 'notifications-outline', iconActive: 'notifications', labelKey: 'notifications.title' },
  { key: 'store', href: '/store', icon: 'storefront-outline', iconActive: 'storefront', labelKey: 'store.title', matchPrefixes: ['/manual-pay', '/my-orders', '/transfer'] },
  { key: 'settings', href: '/settings', icon: 'settings-outline', iconActive: 'settings', labelKey: 'home.settings', matchPrefixes: ['/edit-profile', '/quests', '/leaderboard', '/legal', '/admin'] },
];

const MORE_ITEMS: NavItem[] = [
  { key: 'wallet', href: '/(tabs)/wallet', icon: 'diamond-outline', iconActive: 'diamond', labelKey: 'tabs.wallet' },
  { key: 'ai', href: '/ai-chat', icon: 'sparkles-outline', iconActive: 'sparkles', labelKey: 'ai.title' },
];

/** مسارات مبيظهرش فيها الشريط الجانبي حتى لو مسجّل دخول */
function isBareRoute(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/onboarding' ||
    pathname === '/complete-profile' ||
    pathname === '/auth-callback' ||
    pathname.startsWith('/(auth)') ||
    pathname.startsWith('/(auth)/')
  );
}

function titleForPath(pathname: string, t: (key: string) => string): string {
  const match = (item: NavItem) =>
    pathname === item.href ||
    (item.matchPrefixes ?? []).some((p) => pathname.startsWith(p));
  const all = [...NAV_ITEMS, ...MORE_ITEMS];
  const hit = all.find(match);
  if (pathname === '/(tabs)/profile' || pathname.startsWith('/(tabs)/profile'))
    return `DARKLINK — ${t('tabs.profile')}`;
  if (pathname === '/(tabs)/home' || pathname === '/(tabs)' || pathname === '/')
    return `DARKLINK — ${t('tabs.home')}`;
  if (hit) return `DARKLINK — ${t(hit.labelKey)}`;
  if (pathname.startsWith('/chat/')) return `DARKLINK — ${t('tabs.chats')}`;
  if (pathname === '/legal') return `DARKLINK — ${t('web.privacy')} · ${t('web.terms')}`;
  return 'DARKLINK';
}

const WEB_CSS = `
html, body { overscroll-behavior-y: none; }
body { overflow-x: hidden; }
* { scrollbar-width: thin; scrollbar-color: rgba(168, 85, 247, 0.45) transparent; }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-thumb { background: rgba(168, 85, 247, 0.45); border-radius: 8px; }
::-webkit-scrollbar-thumb:hover { background: rgba(168, 85, 247, 0.7); }
::-webkit-scrollbar-track { background: transparent; }
:focus-visible { outline: 2px solid #e879f9; outline-offset: 2px; border-radius: 6px; }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; scroll-behavior: auto !important; }
}
`;

/** زر شريط جانبي مع hover على الويب — onHoverIn/Out هما الطريقة
 *  المكتوبة في أنواع RN 0.88 (حالة hovered مش موجودة في
 *  PressableStateCallbackType). على الموبايل مبتشتغلش أصلًا. */
function SidebarButton({
  onPress,
  style,
  hoverStyle,
  children,
}: {
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  hoverStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[style, hovered && hoverStyle, pressed && { opacity: 0.7 }]}>
      {children}
    </Pressable>
  );
}

export function WebShell({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const { session, profile } = useAuth();
  const pathname = usePathname();
  const isDesktop = useIsDesktopWeb();
  const { height: winH } = useWindowDimensions();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  // CSS الويب: مرة واحدة بس، على الويب بس
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    if (typeof document === 'undefined') return;
    if (document.getElementById('darklink-web-style')) return;
    const el = document.createElement('style');
    el.id = 'darklink-web-style';
    el.textContent = WEB_CSS;
    document.head.appendChild(el);
  }, []);

  // عنوان الصفحة حسب الشاشة — ويب بس
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    if (typeof document === 'undefined') return;
    document.title = titleForPath(pathname, (k: string) => t(k as never) as string);
  }, [pathname, t]);

  const showSidebar = isDesktop && !!session && !isBareRoute(pathname);
  if (!showSidebar)
    return (
      <>
        {children}
        <WebScrollToTop />
      </>
    );

  const shownName =
    profile?.identity_mode === 'anonymous'
      ? profile?.anonymous_alias
      : profile?.display_name || profile?.anonymous_alias || '';
  const isActive = (item: NavItem) =>
    pathname === item.href ||
    (item.matchPrefixes ?? []).some((p) => pathname.startsWith(p));

  return (
    <View style={styles.shell}>
      {/* الشريط الجانبي: اتجاه LTR ثابت (الرئيسية في أقصى الشمال)
          زي شريط التبويبات — حتى في العربي. على الديسكتوب بقى
          position:sticky بطول الشاشة، فبيفضل ظاهر والصفحة بتسكرول
          تحته (من غيره كان هيتمدد بطول الصفحة كلها والبروفايل المصغّر
          هيقع في آخرها). */}
      <View
        style={[
          styles.sidebar,
          { position: 'sticky', top: 0, height: winH } as unknown as ViewStyle,
        ]}>
        <View style={styles.brand}>
          <Logo size={20} />
        </View>
        <View style={styles.nav}>
          {NAV_ITEMS.map((item) => {
            const active = isActive(item);
            return (
              <SidebarButton
                key={item.key}
                onPress={() => router.push(item.href as never)}
                style={[styles.navItem, active && styles.navItemActive]}
                hoverStyle={styles.navItemHover}>
                <Ionicons
                  name={(active ? item.iconActive : item.icon) as never}
                  size={22}
                  color={active ? colors.primaryBright : colors.muted}
                />
                <Text
                  style={[
                    styles.navLabel,
                    { color: active ? colors.text : colors.muted },
                  ]}>
                  {t(item.labelKey as never)}
                </Text>
              </SidebarButton>
            );
          })}
        </View>
        <Text style={styles.moreLabel}>{t('web.more')}</Text>
        <View style={styles.nav}>
          {MORE_ITEMS.map((item) => {
            const active = isActive(item);
            return (
              <SidebarButton
                key={item.key}
                onPress={() => router.push(item.href as never)}
                style={[styles.navItem, active && styles.navItemActive]}
                hoverStyle={styles.navItemHover}>
                <Ionicons
                  name={(active ? item.iconActive : item.icon) as never}
                  size={22}
                  color={active ? colors.primaryBright : colors.muted}
                />
                <Text
                  style={[
                    styles.navLabel,
                    { color: active ? colors.text : colors.muted },
                  ]}>
                  {t(item.labelKey as never)}
                </Text>
              </SidebarButton>
            );
          })}
        </View>
        <View style={{ flex: 1 }} />
        <SidebarButton
          onPress={() => router.push('/(tabs)/profile')}
          style={styles.miniProfile}
          hoverStyle={styles.navItemHover}>
          <Avatar uri={profile?.avatar_url} name={shownName} size={40} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.miniName} numberOfLines={1}>
              {shownName}
              {profile?.is_vip ? ' 👑' : ''}
            </Text>
            <Text style={styles.miniCode} numberOfLines={1}>
              {profile?.public_code ?? ''}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </SidebarButton>
      </View>
      {/* منطقة المحتوى: عرض أقصى 1100px ومتمركزة */}
      <View style={styles.content}>
        <View style={styles.contentInner}>{children}</View>
      </View>
      <WebScrollToTop />
    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  shell: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: colors.bg,
  },
  sidebar: {
    width: WEB_SIDEBAR_WIDTH,
    flexShrink: 0,
    height: '100%',
    backgroundColor: colors.surface,
    borderRightWidth: 1,
    borderRightColor: colors.stroke,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.md,
    // اتجاه ثابت LTR للشريط نفسه — بيخليه على الشمال دايمًا
    direction: 'ltr',
    // zIndex صريح فوق خلفيات الشاشات: خلفية Screen وخلفيات التبويبات
    // position:fixed وبتغطي الشاشة كلها، وRNW بيدي كل View ز-index 0
    // فالأخوات بتترسم بترتيب الـ DOM — والخلفية (جوّه فرع المحتوى)
    // بتيجي بعد الشريط فكانت بتغطيه وتاكل الكليكات. من غير الـ zIndex
    // ده الشريط موجود في الـ DOM بس مش باين.
    zIndex: 20,
  },
  brand: {
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.stroke,
    marginBottom: spacing.lg,
  },
  nav: { gap: 2 },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  navItemActive: {
    backgroundColor: colors.card,
    borderColor: colors.stroke,
  },
  navItemHover: {
    backgroundColor: colors.glassStrong,
  },
  navLabel: {
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.medium,
    textAlign: 'left',
  },
  moreLabel: {
    color: colors.faint,
    fontSize: fonts.sizes.xs,
    fontWeight: fonts.weights.bold,
    textTransform: 'uppercase',
    letterSpacing: 1,
    paddingHorizontal: spacing.md,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  miniProfile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    backgroundColor: colors.glass,
  },
  miniName: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    textAlign: 'left',
  },
  miniCode: {
    color: colors.muted,
    fontSize: fonts.sizes.xs,
    textAlign: 'left',
    marginTop: 2,
  },
  content: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    // اتجاه المحتوى بيتبع لغة التطبيق (عربي = RTL) — الشريط بس اللي LTR ثابت
    direction: I18nManager.isRTL ? 'rtl' : 'ltr',
  },
  contentInner: {
    flex: 1,
    width: '100%',
    maxWidth: WEB_CONTENT_MAX_WIDTH,
  },
});
