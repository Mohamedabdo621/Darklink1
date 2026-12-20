// DARKLINK — نظام التصميم المعتمد 2026-12-15: «ليل هادي» / «فاتح هادي»
// ستايل خاص سمبل وهادي: بنفسجي #7C3AED→#A855F7 للنشط والمهم فقط،
// من غير خطوط/حدود/كروت مؤطرة، وأيقونات خط رفيع (ممنوع الإيموجي في الواجهة).
// (حسب صورة التصميم المرجعية 1000122811_2_f0q4: نفس الشاشة الرئيسية
// بالداكن والفاتح — خلفية سادة من غير توهج نيون، والبنفسجي بس لحلقات
// الستوري وزر + والتبويب النشط واللوجو).
// ثيمات (2026-12-20): عائلتان، كل واحدة داكن+فاتح —
// «ليل هادي» (بنفسجي، الافتراضي) و«أزرق ملكي» (#2563EB→#38BDF8
// على كحلي #070D1C). لا كلاسيك ذهبي، ولا خيار "حسب النظام".
// كل التدرجات بتتاخد من لوحة الثيم الحالي (primary/accent) —
// مفيش ألوان تدرج ثابتة برّه الملف ده.
import type { TextStyle, ViewStyle } from 'react-native';

export type ThemeMode = 'light' | 'dark';
export type ResolvedMode = 'light' | 'dark';
/** عائلة الثيم: ليل هادي (calm) / أزرق ملكي (royal) */
export type ThemeFamily = 'calm' | 'royal';

export interface ThemePalette {
  bg: string;
  bgDeep: string;
  surface: string;
  surfaceLight: string;
  glass: string;
  glassStrong: string;
  glassBorder: string;
  glassBorderStrong: string;
  card: string;
  stroke: string;
  primary: string;
  primaryBright: string;
  /** لون التمييز الأساسي مصمت هادئ — خلفية فقاعاتي المرسلة عند الحاجة لسطح مصمت */
  primaryCalm: string;
  /** درجة فاتحة جدًا من لون التمييز — علامتا القراءة فوق فقاعتي، وحدود الأسطح المضيئة */
  primaryPale: string;
  accent: string;
  magenta: string;
  pink: string;
  violet: string;
  cyan: string;
  gold: string;
  text: string;
  muted: string;
  faint: string;
  danger: string;
  /** نسخة شفافة من الأحمر — زر الحذف في سحب المحادثات (الشفافية على الزر مش على الصف) */
  dangerSoft: string;
  success: string;
  white: string;
  /** لون النص/الأيقونة اللي بيقعد فوق سطح بلون التمييز (primary) — أبيض في الوضعين */
  onPrimary: string;
  /** خلفية شريط التبويبات السفلي — شفافة (فوقها BlurView) */
  tabBar: string;
  /** كبسولة التبويب النشط — بنفسجي شفاف خفيف خلف الأيقونة والتسمية */
  tabActiveBg: string;
  /** حدّ كبسولة التبويب النشط */
  tabActiveBorder: string;
  /** لون أيقونة/تسمية التبويب النشط — أعمق وواضح في الوضعين */
  tabActiveFg: string;
  /** سطح صلب هادي للشيتات والحوارات والقوائم — معتم تمامًا، بلا شفافية/توهج */
  sheet: string;
  /** مقبض سحب الشيت السفلي */
  sheetHandle: string;
  /** تعتيم الخلفية ورا الشيت/الحوار */
  backdrop: string;
  /** فاصل خفيف بين صفوف الشيت/القائمة */
  divider: string;
  /** توهجات خلفية الشاشة — شبه معدومة في الثيم الجديد (التصميم مسطّح
   *  أسود/أبيض سادة)؛ الحقول باقية عشان الواجهة متوافقة. */
  glowTop: string;
  glowMid: string;
  glowBottom: string;
}

/** الداكن: أسود سادة (#000000) + كروت رمادي غامق + نص أبيض،
 *  والبنفسجي #a855f7 كلون تمييز بس (حلقات الستوري، زر +، التبويب
 *  النشط، اللوجو). زي الشاشة الشمال في الصورة المرجعية. */
export const darkColors: ThemePalette = {
  // «ليل هادي» (معتمد 2026-12-15): خلفية #0B0B12، نص #F4F2FF،
  // ثانوي #9B97B3، بنفسجي #7C3AED→#A855F7 للنشط والمهم بس،
  // أسطح بيضاء شفافة .05-.09، من غير حدود/خطوط.
  bg: '#0B0B12',
  bgDeep: '#0B0B12',
  surface: 'rgba(255, 255, 255, 0.06)',
  surfaceLight: 'rgba(255, 255, 255, 0.09)',
  glass: 'rgba(255, 255, 255, 0.05)',
  glassStrong: 'rgba(255, 255, 255, 0.09)',
  glassBorder: 'transparent',
  glassBorderStrong: 'transparent',
  card: 'rgba(255, 255, 255, 0.06)',
  stroke: 'transparent',
  primary: '#7C3AED',
  primaryBright: '#C4B5FD',
  primaryCalm: '#7C3AED',
  primaryPale: '#C4B5FD',
  accent: '#A855F7',
  magenta: '#A855F7',
  pink: '#C4B5FD',
  violet: '#7C3AED',
  cyan: '#C4B5FD',
  gold: '#C4B5FD',
  text: '#F4F2FF',
  muted: '#9B97B3',
  faint: '#6E6A87',
  danger: '#FF5C6C',
  dangerSoft: 'rgba(255, 92, 108, 0.80)',
  success: '#34D399',
  white: '#ffffff',
  onPrimary: '#ffffff',
  tabBar: 'rgba(28, 26, 42, 0.92)',
  tabActiveBg: 'rgba(124, 58, 237, 0.20)',
  tabActiveBorder: 'rgba(168, 85, 247, 0.28)',
  tabActiveFg: '#A855F7',
  sheet: '#171423',
  sheetHandle: 'rgba(255, 255, 255, 0.22)',
  backdrop: 'rgba(3, 0, 8, 0.62)',
  divider: 'rgba(255, 255, 255, 0.06)',
  glowTop: 'transparent',
  glowMid: 'transparent',
  glowBottom: 'transparent',
};

/** الفاتح: أبيض سادة (#ffffff) + كروت رمادي فاتح + نص أسود،
 *  ونفس البنفسجي #a855f7 كلون تمييز. زي الشاشة اليمين في الصورة المرجعية. */
export const lightColors: ThemePalette = {
  // «فاتح هادي» (معتمد 2026-12-15): خلفية #FBFAFD، نص #17141F،
  // ثانوي #6E6A87، نفس البنفسجي، أسطح داكنة شفافة .045-.06،
  // شريط تابات أبيض شبه معتم بظل خفيف. نفس توزيع الداكن بالظبط.
  bg: '#FBFAFD',
  bgDeep: '#FBFAFD',
  surface: 'rgba(23, 20, 31, 0.05)',
  surfaceLight: 'rgba(23, 20, 31, 0.06)',
  glass: 'rgba(23, 20, 31, 0.045)',
  glassStrong: 'rgba(23, 20, 31, 0.06)',
  glassBorder: 'transparent',
  glassBorderStrong: 'transparent',
  card: 'rgba(23, 20, 31, 0.045)',
  stroke: 'transparent',
  primary: '#7C3AED',
  primaryBright: '#7C3AED',
  primaryCalm: '#7C3AED',
  primaryPale: '#DDD6FE',
  accent: '#A855F7',
  magenta: '#A855F7',
  pink: '#7C3AED',
  violet: '#7C3AED',
  cyan: '#7C3AED',
  gold: '#7C3AED',
  text: '#17141F',
  muted: '#6E6A87',
  faint: '#8A86A3',
  danger: '#E11D48',
  dangerSoft: 'rgba(225, 29, 72, 0.80)',
  success: '#059669',
  white: '#ffffff',
  onPrimary: '#ffffff',
  tabBar: 'rgba(255, 255, 255, 0.94)',
  tabActiveBg: 'rgba(124, 58, 237, 0.12)',
  tabActiveBorder: 'rgba(124, 58, 237, 0.22)',
  tabActiveFg: '#7C3AED',
  sheet: '#FFFFFF',
  sheetHandle: 'rgba(23, 20, 31, 0.18)',
  backdrop: 'rgba(23, 20, 31, 0.45)',
  divider: 'rgba(23, 20, 31, 0.07)',
  glowTop: 'transparent',
  glowMid: 'transparent',
  glowBottom: 'transparent',
};

/** «أزرق ملكي» داكن (2026-12-20، من نموذج الثيمات المعتمد):
 *  كحلي #070D1C، نص #EEF4FF، ثانوي #93A5C4، أزرق #2563EB→سماوي
 *  #38BDF8 للنشط والمهم بس، نفس توزيع «ليل هادي» بالظبط. */
export const royalDarkColors: ThemePalette = {
  bg: '#070D1C',
  bgDeep: '#070D1C',
  surface: 'rgba(255, 255, 255, 0.06)',
  surfaceLight: 'rgba(255, 255, 255, 0.09)',
  glass: 'rgba(255, 255, 255, 0.05)',
  glassStrong: 'rgba(255, 255, 255, 0.09)',
  glassBorder: 'transparent',
  glassBorderStrong: 'transparent',
  card: 'rgba(255, 255, 255, 0.06)',
  stroke: 'transparent',
  primary: '#2563EB',
  primaryBright: '#7DD3FC',
  primaryCalm: '#2563EB',
  primaryPale: '#BAE6FD',
  accent: '#38BDF8',
  magenta: '#38BDF8',
  pink: '#7DD3FC',
  violet: '#2563EB',
  cyan: '#7DD3FC',
  gold: '#7DD3FC',
  text: '#EEF4FF',
  muted: '#93A5C4',
  faint: '#64769C',
  danger: '#FF5C6C',
  dangerSoft: 'rgba(255, 92, 108, 0.80)',
  success: '#34D399',
  white: '#ffffff',
  onPrimary: '#ffffff',
  tabBar: 'rgba(11, 20, 44, 0.92)',
  tabActiveBg: 'rgba(37, 99, 235, 0.20)',
  tabActiveBorder: 'rgba(56, 189, 248, 0.28)',
  tabActiveFg: '#38BDF8',
  sheet: '#101A33',
  sheetHandle: 'rgba(255, 255, 255, 0.22)',
  backdrop: 'rgba(2, 6, 18, 0.62)',
  divider: 'rgba(255, 255, 255, 0.06)',
  glowTop: 'transparent',
  glowMid: 'transparent',
  glowBottom: 'transparent',
};

/** «أزرق ملكي» فاتح: أبيض مزرقّ هادي + نفس الأزرق الملكي.
 *  الـ accent هنا سماوي أعمق (#0EA5E9 بدل #38BDF8) عشان الأيقونات
 *  وعلامات الصح تفضل مقروءة على الأبيض — التدرج نفسه أزرق→سماوي. */
export const royalLightColors: ThemePalette = {
  bg: '#F5F9FF',
  bgDeep: '#F5F9FF',
  surface: 'rgba(11, 27, 51, 0.05)',
  surfaceLight: 'rgba(11, 27, 51, 0.06)',
  glass: 'rgba(11, 27, 51, 0.045)',
  glassStrong: 'rgba(11, 27, 51, 0.06)',
  glassBorder: 'transparent',
  glassBorderStrong: 'transparent',
  card: 'rgba(11, 27, 51, 0.045)',
  stroke: 'transparent',
  primary: '#2563EB',
  primaryBright: '#2563EB',
  primaryCalm: '#2563EB',
  primaryPale: '#BAE6FD',
  accent: '#0EA5E9',
  magenta: '#0EA5E9',
  pink: '#2563EB',
  violet: '#2563EB',
  cyan: '#2563EB',
  gold: '#2563EB',
  text: '#0B1B33',
  muted: '#54688A',
  faint: '#8494B0',
  danger: '#E11D48',
  dangerSoft: 'rgba(225, 29, 72, 0.80)',
  success: '#059669',
  white: '#ffffff',
  onPrimary: '#ffffff',
  tabBar: 'rgba(255, 255, 255, 0.94)',
  tabActiveBg: 'rgba(37, 99, 235, 0.12)',
  tabActiveBorder: 'rgba(37, 99, 235, 0.22)',
  tabActiveFg: '#2563EB',
  sheet: '#FFFFFF',
  sheetHandle: 'rgba(11, 27, 51, 0.18)',
  backdrop: 'rgba(11, 27, 51, 0.45)',
  divider: 'rgba(11, 27, 51, 0.07)',
  glowTop: 'transparent',
  glowMid: 'transparent',
  glowBottom: 'transparent',
};

/** كل اللوحات: عائلة الثيم × داكن/فاتح — مصدر واحد للحقيقة */
export const themePalettes: Record<ThemeFamily, Record<ResolvedMode, ThemePalette>> = {
  calm: { dark: darkColors, light: lightColors },
  royal: { dark: royalDarkColors, light: royalLightColors },
};

/** بيحوّل لون hex (#RRGGBB) من اللوحة لنسخة شفافة منه —
 *  للأسطح الخفيفة بلون التمييز من غير ألوان ثابتة برّه الثيم. */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** اللوحة الافتراضية (ليل هادي الداكنة) — للتوافق مع أي كود لم يُهاجَر بعد */
export const colors: ThemePalette = darkColors;

export type ThemeColors = ThemePalette;

/** التدرجات من لوحة الثيم الحالي — مفيش تدرج ثابت برّه اللوحة.
 *  primary/button/neon: accent→primary (بنفسجي في ليل هادي،
 *  سماوي→أزرق ملكي في الأزرق الملكي). */
export function gradientsFor(c: ThemePalette) {
  return {
    primary: [c.accent, c.primary] as const,
    button: [c.accent, c.primary] as const,
    neon: [c.accent, c.primary] as const,
    bgGlow: [withAlpha(c.primary, 0.4), 'rgba(0,0,0,0)'] as const,
    glassSheen: ['rgba(255,255,255,0.14)', 'rgba(255,255,255,0.02)'] as const,
  };
}

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 10, md: 16, lg: 22, xl: 30, full: 999 } as const;

export const fonts = {
  sizes: { xs: 11, sm: 13, md: 15, lg: 17, xl: 20, xxl: 26, hero: 34 },
  weights: { regular: '400', medium: '600', bold: '700', black: '900' },
} as const;

/** ظل بلون تمييز الثيم الحالي — أخف في الوضع الفاتح */
export function shadowGlowFor(c: ThemePalette, mode: ResolvedMode): ViewStyle {
  return mode === 'light'
    ? { shadowColor: c.primary, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.18, shadowRadius: 12, elevation: 4 }
    : { shadowColor: c.accent, shadowOffset: { width: 0, height: 0 }, shadowOpacity: 0.25, shadowRadius: 18, elevation: 10 };
}

export function shadowGlowSoftFor(c: ThemePalette, mode: ResolvedMode): ViewStyle {
  return mode === 'light'
    ? { shadowColor: c.primary, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 10, elevation: 3 }
    : { shadowColor: c.primary, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.18, shadowRadius: 16, elevation: 6 };
}

// توهج نص نيون (للعناوين واللوجو)
export const textGlow: TextStyle = {
  textShadowColor: 'transparent',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 14,
};

export const lightTextGlow: TextStyle = {
  textShadowColor: 'transparent',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 8,
};
