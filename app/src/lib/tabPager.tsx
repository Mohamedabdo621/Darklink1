import React, { createContext, useContext, useEffect, useRef } from 'react';

// DARKLINK — هل الشاشة دي مرسومة جوه pager التبويبات؟
// الـ layout بيغلّف صفحات الـ pager بالمزوّد ده، وTabSwipe
// بيقراه: جوه الـ pager السحبة الأفقية للـ pager نفسه،
// فإيماءة TabSwipe القديمة لازم تسكت تمامًا (وإلا الاتنين
// بيتنافسوا على نفس السحبة). بره الـ pager (ويب/مجتمع) بتفضل
// شغالة زي ما هي.
const TabPagerContext = createContext(false);

export function TabPagerProvider({ children }: { children: React.ReactNode }) {
  return <TabPagerContext.Provider value>{children}</TabPagerContext.Provider>;
}

export function useInTabPager(): boolean {
  return useContext(TabPagerContext);
}

// هل صفحة التبويب دي هي المعروضة دلوقتي؟ الـ pager بيغلّف كل
// صفحة بالمزوّد ده وقيمته بتتقلب أول ما الصفحة تبقى هي الأقرب
// (نص السحبة) أو أول ما تدوس تبويب تاني — ففيديو التغذية يقف
// فورًا عند مغادرة التبويب ويرجع يكمل عند الرجوع (قرار Alex
// 2026-12-17). بره الـ pager (بوست مفرد/مجتمع/ويب) الافتراضي
// true والتحكم بيبقى لتركيز الشاشة نفسه.
const TabPageActiveContext = createContext(true);

export function TabPageActiveProvider({
  active,
  children,
}: {
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <TabPageActiveContext.Provider value={active}>
      {children}
    </TabPageActiveContext.Provider>
  );
}

export function useTabPageActive(): boolean {
  return useContext(TabPageActiveContext);
}

// مرآة ref لنشاط الصفحة — لبوابات useFocusEffect: كل الصفحات
// المركّبة في الـ pager بيضرب لها التركيز مع بعض عند الرجوع من
// شاشة تانية، فمن غير البوابة الأربع صفحات بتجلب في نفس اللحظة.
// الصفحة المعروضة بس تجلب؛ الباقي يجلب لما يبقى هو المعروض
// (التركيز بيضرب تاني عند استقرار السحبة/الدوسة).
export function useTabPageActiveRef(): React.RefObject<boolean> {
  const active = useTabPageActive();
  const ref = useRef(active);
  useEffect(() => {
    ref.current = active;
  }, [active]);
  return ref;
}
