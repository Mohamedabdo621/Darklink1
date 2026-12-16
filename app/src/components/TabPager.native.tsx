import React, { forwardRef, memo, useImperativeHandle, useRef } from 'react';
import { Platform } from 'react-native';
import PagerView from 'react-native-pager-view';
import type { TabPagerHandle, TabPagerProps } from './TabPager';

// DARKLINK — pager التبويبات الأربعة على الناتيف
// (react-native-pager-view: Compose Pager على أندرويد، TabView
// صفحي على iOS). الصفحات بتتبع الإصبع لحظة بلحظة والاستقرار
// ناتيف، والكبسولة في الشريط مربوطة بالتقدّم المستمر من هنا.
//
// اتجاه التقدّم: أندرويد بيبعت position+offset كتقدّم منطقي
// (ترتيب القراءة) في العربي والإنجليزي. iOS بيحسبه من
// contentOffset الفيزيائي (من الشمال)، ففي العربي لازم ينعكس
// حوالين آخر صفحة عشان يبقى منطقي زي أندرويد.
const TabPager = forwardRef<TabPagerHandle, TabPagerProps>(function TabPager(
  { initialPage, rtl, scrollEnabled, onPageProgress, onPageSelected, children },
  ref,
) {
  const pagerRef = useRef<PagerView>(null);
  useImperativeHandle(ref, () => ({
    setPage: (index: number) => pagerRef.current?.setPage(index),
    setPageWithoutAnimation: (index: number) =>
      pagerRef.current?.setPageWithoutAnimation(index),
  }));
  const count = children.length;
  return (
    <PagerView
      ref={pagerRef}
      style={{ flex: 1 }}
      initialPage={initialPage}
      layoutDirection={rtl ? 'rtl' : 'ltr'}
      scrollEnabled={scrollEnabled}
      // صفحة واحدة جاهزة على كل جنب: السحبة تلاقي جارتها مرسومة،
      // والبعيدة ما تستهلكش رسم (حالتها في React بتفضل موجودة).
      offscreenPageLimit={1}
      overScrollMode="never"
      keyboardDismissMode="on-drag"
      onPageScroll={(e) => {
        const raw = e.nativeEvent.position + e.nativeEvent.offset;
        const progress =
          Platform.OS === 'ios' && rtl ? count - 1 - raw : raw;
        onPageProgress(Math.min(Math.max(progress, 0), count - 1));
      }}
      onPageSelected={(e) => onPageSelected(Math.round(e.nativeEvent.position))}>
      {children}
    </PagerView>
  );
});

export default memo(TabPager);
