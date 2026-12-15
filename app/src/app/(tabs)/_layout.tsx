import React, { forwardRef, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect } from 'expo-router';
import { Tabs, TabList, TabTrigger, TabSlot } from 'expo-router/ui';
import type { TabTriggerSlotProps } from 'expo-router/ui';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { useAuth, getCachedProfile } from '../../contexts/AuthContext';
import { NeonButton } from '../../components/ui';
import { useIsDesktopWeb } from '../../lib/useWebLayout';
import { fonts, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import { useUnreadChatsTotal } from '../../lib/useUnreadChatsTotal';
import type { ThemeColors } from '../../theme';
// شريط تبويبات سفلي زجاجي بأيقونات خطية متوهجة (ستايل Muse)
// (مبني على Tabs المدمج في expo-router/ui — بديل material-top-tabs الذي كان
// يفشل عند التسجيل: Couldn't register the navigator)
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
  TabTriggerSlotProps & { icon: string; iconFocused: string; label: string; badge?: number }
>(function TabButton({ icon, iconFocused, label, badge, isFocused, ...props }, ref) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable
      ref={ref}
      {...props}
      onPress={(e) => {
        Haptics.selectionAsync().catch(() => {});
        props.onPress?.(e);
      }}
      style={styles.tab}>
      <View style={styles.iconWrap}>
        <Ionicons
          name={(isFocused ? iconFocused : icon) as never}
          size={25}
          color={isFocused ? colors.primaryBright : colors.muted}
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
          { color: isFocused ? colors.primaryBright : colors.muted },
        ]}>
        {label}
      </Text>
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
  // على الديسكتوب الشريط الجانبي (WebShell) بيحل محل شريط التبويبات
  // السفلي — فالشريط السفلي بيختفي على الويب العريض بس.
  const isDesktopWeb = useIsDesktopWeb();
  // مسافة أمان سفلية على الموبايل — الشريط كان قاعد على حافة الشاشة
  // وبيتداخل مع شريط إيماءات أندرويد.
  const insets = useSafeAreaInsets();
  const styles = useMemo(
    () => makeStyles(colors, Platform.OS === 'web' ? 0 : insets.bottom),
    [colors, insets.bottom],
  );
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
          style={{ color: colors.text, fontSize: 18, fontWeight: '700', textAlign: 'center' }}>
          تعذّر تحميل ملفك
        </Text>
        <Text style={{ color: colors.muted, fontSize: 14, textAlign: 'center', lineHeight: 20 }}>
          اتأكد من النت وحاول تاني
        </Text>
        <NeonButton title="حاول تاني" onPress={() => void refreshProfile()} />
        <Pressable onPress={() => void signOut()} style={{ paddingVertical: 12 }}>
          <Text style={{ color: colors.faint, fontSize: 14 }}>تسجيل خروج</Text>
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
      {/* خلفية الأورورا بتيجي من الـ root layout ورا كل حاجة — مفيش
          لون معتم هنا عشان متغطيش عليها. */}
      <Tabs>
        <TabSlot />
        {isDesktopWeb ? null : (
          <TabList style={styles.bar}>
            {/* بلور حقيقي ورا الأيقونات: BlurView فوق لون الشريط
                الشفاف — الأورورا بتبان من ورا الشريط وهي متبلّرة.
                (على أندرويد من غير blurTarget البلور بيبقى طبقة لون
                شفافة فوق الخلفية؛ لون الشريط الشفاف بيكمّل التأثير.) */}
            <BlurView
              intensity={resolved === 'light' ? 40 : 50}
              tint={resolved === 'light' ? 'light' : 'dark'}
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { borderRadius: radius.full }]}
            />
            {TABS.map((tab) => (
              <TabTrigger
                key={tab.name}
                name={tab.name}
                href={tab.href}
                asChild>
                <TabButton
                  icon={tab.icon}
                  iconFocused={tab.iconFocused}
                  label={t(tab.labelKey)}
                  badge={tab.name === 'chats' ? unreadChats : 0}
                />
              </TabTrigger>
            ))}
          </TabList>
        )}
      </Tabs>
    </View>
  );
}

const makeStyles = (colors: ThemeColors, bottomInset = 0) => StyleSheet.create({
  /** شريط زجاجي مستدير عايم — زي الصورة المرجعية */
  bar: {
    flexDirection: 'row',
    // اتجاه ثابت LTR للشريط نفسه — الرئيسية في أقصى الشمال دايمًا
    // (TABS أصلًا مرتبة كده: home, timeline, discover, chats, profile)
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
    marginBottom: spacing.sm + bottomInset,
    height: 66,
    paddingBottom: 8,
    paddingTop: 6,
    // على الويب: الشريط لازم يبقى مثبّت في أسفل الشاشة — من غيره
    // بيتقص تحت في المحفظة وبيختفي مع السكرول في المتجر (الصفحة
    // نفسها هي اللي بتسكرول، مش الـ TabSlot). على الموبايل بيفضل
    // في التدفق الطبيعي زي ما هو.
    ...(Platform.OS === 'web'
      ? ({
          position: 'fixed',
          left: spacing.md,
          right: spacing.md,
          bottom: spacing.sm,
          marginHorizontal: 0,
          marginBottom: 0,
          zIndex: 10,
        } as unknown as ViewStyle)
      : {}),
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  iconWrap: { position: 'relative' },
  // شارة عدد الرسايل غير المقروءة على أيقونة المحادثات — نص أبيض على
  // بنفسجي التطبيق (ذهبي + نص غامق في الثيم الكلاسيك)، بحد من لون
  // الشريط عشان يبان على الزجاج في كل الثيمات.
  badge: {
    position: 'absolute',
    top: -6,
    right: -10,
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
  label: { fontSize: fonts.sizes.xs, fontWeight: fonts.weights.medium },
});
