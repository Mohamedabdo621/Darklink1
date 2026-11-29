// ============================================================
// الهامش السفلي للكمبوزر حسب حالة الكيبورد — عشان يظبط على
// كل أجهزة أندرويد (المشكلة كانت في نسخة الاختبار #9: البوكس
// كان طاير فوق الكيبورد المفتوح بمسافة كبيرة).
//
// القاعدة:
// - الكيبورد مفتوح: 6dp ثابتة على كل الموبايلات (زي واتساب —
//   البوكس لازق في الكيبورد). الـ insets هنا ملهاش معنى لأن
//   الكيبورد نفسه مغطي منطقة شريط التنقل، وأي رقم مبني على
//   insets.bottom بيختلف من جهاز للتاني (إيماءات ~16-24dp،
//   أزرار ~48dp، وبيختلف حسب الشركة) فمستحيل يظبط على الكل.
// - الكيبورد مقفول: closedBottom (عادة insets.bottom + 8) —
//   فوق شريط التنقل / الإيماءات بتاع الجهاز ده بالذات.
//
// التبديل بيتحرك مع انزلاق الكيبورد نفسه (progress من
// react-native-keyboard-controller: 0 مقفول ← 1 مفتوح)،
// فمفيش قفزة — البوكس بينزل ويطلع مع الكيبورد.
// ============================================================
import { useEffect } from 'react';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';

/** المسافة تحت الكمبوزر والكيبورد مفتوح — ثابتة على كل الأجهزة. */
export const COMPOSER_KEYBOARD_OPEN_MARGIN = 6;

export function useComposerBottomMargin(closedBottom: number) {
  const { progress } = useReanimatedKeyboardAnimation();
  const closed = useSharedValue(closedBottom);

  // insets.bottom ممكن يتغير (تدوير الشاشة / تغيير وضع التنقل) —
  // بنزامنه في shared value عشان الـ worklet يشوف القيمة الجديدة.
  useEffect(() => {
    closed.value = closedBottom;
  }, [closedBottom, closed]);

  return useAnimatedStyle(() => ({
    marginBottom: interpolate(
      progress.value,
      [0, 1],
      [closed.value, COMPOSER_KEYBOARD_OPEN_MARGIN],
      Extrapolation.CLAMP,
    ),
  }));
}
