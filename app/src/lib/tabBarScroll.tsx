// DARKLINK — إشارة اتجاه تمرير مشتركة لشريط التبويبات
// الشريط بيختفي مع التمرير لتحت ويرجع مع الطلوع (زي Nova)،
// وبيظهر دايمًا عند قمة الشاشة. الشاشات بتبلّغ موضع تمريرها هنا،
// و_layout بيقرا الحالة وبيحرّك الشريط. عرض بس — مفيش أي منطق بيانات.
import React, { useSyncExternalStore } from 'react';
import {
  Platform,
  View,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';

let hidden = false;
/** آخر موضع اتسجّل عنده قرار (إخفاء/إظهار) — null بعد إعادة الضبط،
 *  فأول بلاغ بعدها بيسجّل الموضع بس من غير قرار (مفيش قفزة لما ترجع
 *  لشاشة كانت متمرّرة لتحت). */
let lastDecisionY: number | null = null;
const listeners = new Set<() => void>();

function setHidden(next: boolean) {
  if (hidden === next) return;
  hidden = next;
  listeners.forEach((fn) => fn());
}

/** بلاغ موضع تمرير من أي شاشة تبويب (نفس عتبات Nova: 6px اتجاه،
 *  وقمة الشاشة لحد 60px الشريط ظاهر دايمًا). */
export function reportTabBarScroll(y: number) {
  if (y <= 60) {
    setHidden(false);
    lastDecisionY = y;
    return;
  }
  if (lastDecisionY === null) {
    lastDecisionY = y;
    return;
  }
  if (y > lastDecisionY + 6) {
    setHidden(true);
    lastDecisionY = y;
  } else if (y < lastDecisionY - 6) {
    setHidden(false);
    lastDecisionY = y;
  }
}

/** إظهار فوري + تصفير مرجع الاتجاه — عند تبديل التبويب، عشان الشريط
 *  ميبقاش مختفي في شاشة لسه مبلّغتش (محادثات/بحث على الموبايل). */
export function showTabBar() {
  lastDecisionY = null;
  setHidden(false);
}

// اشتراك ثابت: مفيش فك/ربط مستمع مع كل ريندر للشريط.
function subscribeHidden(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

export function useTabBarHidden(): boolean {
  return useSyncExternalStore(subscribeHidden, () => hidden, () => false);
}

type TabBarScrollViewProps = Pick<
  ScrollViewProps,
  | 'style'
  | 'contentContainerStyle'
  | 'refreshControl'
  | 'showsVerticalScrollIndicator'
  | 'decelerationRate'
> & { children: React.ReactNode };

/**
 * سكرول شاشة تبويب بيبلّغ إشارة الشريط — نفس سلوك WebPageScroll
 * بالظبط (ويب: View في تدفق المستند والصفحة نفسها بتسكرول،
 * و_layout بيرصد سكرول النافذة هناك؛ موبايل: ScrollView)،
 * زائد تبليغ موضع التمرير على الموبايل.
 */
export function TabBarScrollView({
  children,
  style,
  contentContainerStyle,
  refreshControl,
  showsVerticalScrollIndicator,
  decelerationRate,
}: TabBarScrollViewProps) {
  if (Platform.OS === 'web') {
    return (
      <View style={[style, contentContainerStyle] as StyleProp<ViewStyle>}>
        {children}
      </View>
    );
  }
  return (
    <KeyboardAwareScrollView
      bottomOffset={24}
      keyboardShouldPersistTaps="handled"
      style={style}
      contentContainerStyle={contentContainerStyle}
      refreshControl={refreshControl}
      showsVerticalScrollIndicator={showsVerticalScrollIndicator}
      decelerationRate={decelerationRate}
      scrollEventThrottle={16}
      onScroll={(e) => reportTabBarScroll(e.nativeEvent.contentOffset.y)}>
      {children}
    </KeyboardAwareScrollView>
  );
}
