// DARKLINK — إظهار/إخفاء شريط التبويبات السفلي مع السكرول (البند 107، زي فيسبوك):
// نازل لتحت → الشريط بينزلق لتحت ويختفي؛ طالع فوق → يرجع فوراً؛ وفي أول
// الصفحة ظاهر دايماً. القيم المشتركة عايشة على مستوى الموديول (زي
// tabSwipeLock) عشان الشاشات الأربع والـ layout يشاركوها من غير
// prop drilling، والهاندلر بيشتغل على خيط الـ UI فمفيش re-render
// في React مع كل حركة سكرول.

import { useEffect, useState } from 'react';
import {
  makeMutable,
  useAnimatedScrollHandler,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

// 1 = ظاهر، 0 = مخفي — الأنيميشن 200ms
export const tabBarVisibleSV: SharedValue<number> = makeMutable(1);
// ارتفاع الشريط المقاس فعلياً (onLayout في الـ layout) — بيحدد مسافة
// الانزلاق والمساحة السفلية للقوائم. صفر لحد ما يتقاس.
export const tabBarHeightSV: SharedValue<number> = makeMutable(0);

const ANIM_MS = 200;
/** بعد كام بكسل نزول تراكمي يختفي الشريط — عشان الاهتزاز البسيط ميخليهوش يرفّ */
const HIDE_AFTER_PX = 10;

export function showTabBar() {
  'worklet';
  if (tabBarVisibleSV.value !== 1) {
    tabBarVisibleSV.value = withTiming(1, { duration: ANIM_MS });
  }
}

export function hideTabBar() {
  'worklet';
  if (tabBarVisibleSV.value !== 0) {
    tabBarVisibleSV.value = withTiming(0, { duration: ANIM_MS });
  }
}

// --- ارتفاع الشريط (للمساحة السفلية للقوائم + موضع زر Nova) ---
let tabBarHeight = 72; // تقدير أولي لحد ما onLayout يقيس الفعلي
const heightListeners = new Set<(h: number) => void>();

export function getTabBarHeight() {
  return tabBarHeight;
}

export function setTabBarHeight(h: number) {
  if (h <= 0 || h === tabBarHeight) return;
  tabBarHeight = h;
  heightListeners.forEach((fn) => fn(h));
}

/** ارتفاع الشريط في state — بيتحدّث لما onLayout يقيسه */
export function useTabBarHeight() {
  const [h, setH] = useState(tabBarHeight);
  useEffect(() => {
    heightListeners.add(setH);
    return () => {
      heightListeners.delete(setH);
    };
  }, []);
  return h;
}

/** هاندلر سكرول لخيط الـ UI: بيقارن موضع السكرول الحالي باللي قبله
 *  وبيخفي/يظهر الشريط من غير أي re-render في React. النزول التراكمي
 *  (من غير أي حركة لفوق في النص) لازم يعدّي 10px قبل الإخفاء؛ وأي
 *  حركة لفوق — حتى لو بكسل واحد — بتظهر الشريط فوراً. */
export function useTabBarScrollHandler() {
  const prevY = useSharedValue(0);
  const downAccum = useSharedValue(0);
  return useAnimatedScrollHandler({
    onScroll: (e) => {
      const y = e.contentOffset.y;
      if (y <= 0) {
        showTabBar();
        downAccum.value = 0;
        prevY.value = y;
        return;
      }
      const dy = y - prevY.value;
      if (dy > 0) {
        downAccum.value += dy;
        if (downAccum.value > HIDE_AFTER_PX) hideTabBar();
      } else if (dy < 0) {
        downAccum.value = 0;
        showTabBar();
      }
      prevY.value = y;
    },
  });
}
