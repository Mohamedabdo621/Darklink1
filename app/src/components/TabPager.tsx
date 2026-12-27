import React, { forwardRef, useImperativeHandle } from 'react';
import { View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { useTheme } from '../contexts/ThemeContext';

// DARKLINK — واجهة تنقّل التبويبات بالسحب (pager)
// الناتيف: TabPager.native.tsx (react-native-pager-view الأصلي).
// الويب: الملف ده — الـ layout أصلًا بيستخدم TabSlot على الويب،
// فده مجرد بديل آمن لو اترندر (بيعرض الصفحة الابتدائية بس) عشان
// حزمة الويب ما تستوردش مكوّن ناتيف مش موجود عندها.

export interface TabPagerHandle {
  setPage: (index: number) => void;
  setPageWithoutAnimation: (index: number) => void;
}

export interface TabPagerProps {
  initialPage: number;
  /** اتجاه الواجهة — الصفحة صفر على اليمين في العربي */
  rtl: boolean;
  scrollEnabled: boolean;
  /**
   * تقدّم منطقي مستمر 0..عدد-1 على UI thread، ملك الـ layout:
   * الـ pager بيكتب فيه أثناء السحب/الاستقرار والكبسولة بتقراه
   * مباشرة في نفس الفريم — مفيش عبور لخيط JS مع كل فريم.
   */
  progress: SharedValue<number>;
  /**
   * حالة منفصلة بس، بتتبعت لما تتغيّر فعلًا (مش كل فريم):
   * أقرب صفحة (للأيقونة النشطة)، والصفحة المستقرة تمامًا أو
   * null أثناء الحركة (لبوابة تشغيل الفيديو).
   */
  onPageStateChange: (nearestPage: number, settledPage: number | null) => void;
  onPageSelected: (index: number) => void;
  /**
   * إصبع مسك الصفحة وبدأ سحبة يدوية — نية أحدث من أي دوسة
   * تبويب معلّقة، فالـ layout بيلغيها ويسيب الاستقرار للسحبة.
   */
  onPageDragStart: () => void;
  children: React.ReactNode[];
}

const TabPager = forwardRef<TabPagerHandle, TabPagerProps>(function TabPager(
  { initialPage, children },
  ref,
) {
  useImperativeHandle(ref, () => ({
    setPage: () => {},
    setPageWithoutAnimation: () => {},
  }));
  const { colors } = useTheme();
  const page = children[Math.min(Math.max(initialPage, 0), children.length - 1)];
  // نفس قاعدة الناتيف: صفحة معتمة بلون الخلفية ومقصوصة على
  // حدودها، حتى لو البديل ده اترندر على الويب في أي وقت.
  return (
    <View style={{ flex: 1, overflow: 'hidden', backgroundColor: colors.bg }}>
      {page}
    </View>
  );
});

export default TabPager;
