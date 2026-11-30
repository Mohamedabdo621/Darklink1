import { Platform, useWindowDimensions } from 'react-native';

/** نقطة تحوّل الديسكتوب على الويب — شاشة عريضة = شريط جانبي + محتوى */
export const WEB_DESKTOP_BREAKPOINT = 1024;
/** عرض الشريط الجانبي على الويب الديسكتوب */
export const WEB_SIDEBAR_WIDTH = 280;
/** أقصى عرض لمنطقة المحتوى على الويب الديسكتوب */
export const WEB_CONTENT_MAX_WIDTH = 1100;

export function useIsWeb(): boolean {
  return Platform.OS === 'web';
}

/** true على الويب بس لما العرض ≥ 1024 — بيتحدّث مع تغيير حجم النافذة.
 *  على الموبايل (تطبيق أو ويب) بيرجع false دايمًا. */
export function useIsDesktopWeb(): boolean {
  const { width } = useWindowDimensions();
  return Platform.OS === 'web' && width >= WEB_DESKTOP_BREAKPOINT;
}
