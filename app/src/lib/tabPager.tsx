import React, { createContext, useContext } from 'react';

// DARKLINK — هل الشاشة دي مرسومة جوه pager التبويبات؟
// الـ layout بيغلّف صفحات الـ pager بالمزوّد ده، وTabSwipe
// بيقراه: جوه الـ pager السحبة الأفقية للـ pager الناتيف نفسه،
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
