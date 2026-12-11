import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  View,
  type ScrollViewInstance,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { useIsDesktopWeb } from '../lib/useWebLayout';

/**
 * تمرير الصفحات بنمط المواقع — ويب بس:
 * - على الموبايل (التطبيق): ScrollView زي ما هي بالظبط، مفيش أي تغيير.
 * - على الويب: View عادية في تدفق المستند، فالمحتوى بيكبّر معاه وصفحة
 *   المتصفح نفسها هي اللي بتسكرول (بعد فتح سكرول الـ body في
 *   public/index.html) — بدل السكرولر الداخلي صغير الارتفاع اللي كان
 *   بيخلي الصفحة ثابتة والليست بس هي اللي بتتحرك.
 * الخصائص اللي ScrollView بس بيفهمها (refreshControl) بتتطبق على
 * الموبايل بس؛ على الويب السحب-للتحديث مش موجود أصلًا.
 */
type WebPageScrollProps = Pick<
  ScrollViewProps,
  'style' | 'contentContainerStyle' | 'refreshControl' | 'showsVerticalScrollIndicator'
> & {
  children: React.ReactNode;
  /** مرجع اختياري للـ ScrollView على الموبايل (للسكرول للأعلى عند
   *  إعادة الضغط على التبويب) — على الويب بيتجاهل (السكرول window). */
  scrollViewRef?: React.RefObject<ScrollViewInstance | null>;
};

/** قراية قوية لموضع سكرول الصفحة: window.scrollY هو الأساس،
 *  والبديلان بيغطّوا الحالات اللي بيكون فيها documentElement أو
 *  الـ body هو عنصر السكرول. */
function getWindowScrollY(): number {
  if (typeof window === 'undefined') return 0;
  return (
    window.scrollY ||
    document.documentElement.scrollTop ||
    document.body.scrollTop ||
    0
  );
}

/** المسافة اللي بعدها يظهر زر «الرجوع للأعلى»: كانت 600px — أعلى من
 *  أقصى سكرول ممكن في صفحات زي الرئيسية والمتجر على شاشة ديسكتوب
 *  (الصفحة ~1200–1650px والشاشة ~998px، فأقصى scrollY حوالي
 *  200–650px) فالزرار مكانش بيظهر أبدًا عمليًا. */
const SCROLL_TO_TOP_THRESHOLD = 300;

export function WebPageScroll({
  children,
  style,
  contentContainerStyle,
  refreshControl,
  showsVerticalScrollIndicator,
  scrollViewRef,
}: WebPageScrollProps) {
  if (Platform.OS === 'web') {
    return (
      <View style={[style, contentContainerStyle] as StyleProp<ViewStyle>}>
        {children}
      </View>
    );
  }
  return (
    <ScrollView
      ref={scrollViewRef}
      style={style}
      contentContainerStyle={contentContainerStyle}
      refreshControl={refreshControl}
      showsVerticalScrollIndicator={showsVerticalScrollIndicator}>
      {children}
    </ScrollView>
  );
}

/**
 * تحميل لا نهائي على سكرول الصفحة (ويب بس): بينادي onNearBottom لما
 * المستخدم يقرّب من آخر الصفحة (أقل من 600px من النهاية). على الموبايل
 * مبيعملش أي حاجة — الـ FlatList/ScrollView عندها onEndReached بتاعها.
 * بيفحص مرة أول ما يتركب، فلو المحتوى أقصر من الشاشة بيحمّل المزيد
 * فورًا بدل ما الصفحة تفضل فاضية ومفيش سكرول أصلًا.
 */
export function useWebWindowScrollEndReached(
  onNearBottom: () => void,
  enabled: boolean,
) {
  const cbRef = useRef(onNearBottom);
  const enabledRef = useRef(enabled);
  useEffect(() => {
    cbRef.current = onNearBottom;
    enabledRef.current = enabled;
  });
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    let ticking = false;
    const check = () => {
      ticking = false;
      if (!enabledRef.current) return;
      const distanceToBottom =
        document.documentElement.scrollHeight -
        (window.innerHeight + getWindowScrollY());
      if (distanceToBottom < 600) cbRef.current();
    };
    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(check);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    check();
    return () => window.removeEventListener('scroll', onScroll);
  }, [enabled]);
}

/**
 * زر «الرجوع للأعلى» — ويب بس: بيظهر لما الصفحة تنزل أكتر من 600px،
 * وبيعمل سكرول ناعم لفوق (مع احترام تقليل الحركة). على الموبايل
 * مبيظهرش أصلًا. مكانه ثابت في الشاشة (position:fixed) فوق الشريط
 * السفلي على موبايل الويب. أيقونة بس، من غير نص جديد.
 */
export function WebScrollToTop() {
  const { colors } = useTheme();
  const isDesktop = useIsDesktopWeb();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onScroll = () => setVisible(getWindowScrollY() > SCROLL_TO_TOP_THRESHOLD);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const btnStyle = useMemo(
    () =>
      ({
        position: 'fixed',
        bottom: isDesktop ? 24 : 102,
        end: 20,
        zIndex: 50,
        width: 48,
        height: 48,
        borderRadius: 24,
        backgroundColor: colors.primary,
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: '#000',
        shadowOpacity: 0.35,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 4 },
        elevation: 6,
      }) as unknown as ViewStyle,
    [colors.primary, isDesktop],
  );
  if (Platform.OS !== 'web' || !visible) return null;
  return (
    <Pressable
      onPress={() => {
        if (typeof window === 'undefined') return;
        const reduced = window.matchMedia(
          '(prefers-reduced-motion: reduce)',
        ).matches;
        window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
        // احتياطي: لو عنصر السكرول هو documentElement أو الـ body
        // مش الـ window، السطرين دول بيرجّعوا الصفحة لفوق برضه.
        document.documentElement.scrollTop = 0;
        document.body.scrollTop = 0;
      }}
      style={btnStyle}
      accessibilityRole="button">
      <Ionicons name="arrow-up" size={22} color={colors.onPrimary} />
    </Pressable>
  );
}
