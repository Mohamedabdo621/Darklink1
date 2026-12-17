import React, { forwardRef, useImperativeHandle } from 'react';
import { View } from 'react-native';

// DARKLINK — واجهة تنقّل التبويبات بالسحب (pager)
// الناتيف: TabPager.native.tsx (pager مخصص بقفل اتجاه مبكر —
// الميلة البسيطة أثناء التمرير ما تبدّلش تبويب).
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
  /** تقدّم منطقي مستمر 0..عدد-1 (منه الكبسولة بتتحرك مع الإصبع) */
  onPageProgress: (progress: number) => void;
  onPageSelected: (index: number) => void;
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
  const page = children[Math.min(Math.max(initialPage, 0), children.length - 1)];
  return <View style={{ flex: 1 }}>{page}</View>;
});

export default TabPager;
