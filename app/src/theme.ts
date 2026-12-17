// DARKLINK — نظام التصميم المعتمد 2026-12-15: «ليل هادي» / «فاتح هادي»
// ستايل خاص سمبل وهادي: بنفسجي #7C3AED→#A855F7 للنشط والمهم فقط،
// من غير خطوط/حدود/كروت مؤطرة، وأيقونات خط رفيع (ممنوع الإيموجي في الواجهة).
// (حسب صورة التصميم المرجعية 1000122811_2_f0q4: نفس الشاشة الرئيسية
// بالداكن والفاتح — خلفية سادة من غير توهج نيون، والبنفسجي بس لحلقات
// الستوري وزر + والتبويب النشط واللوجو).
// ثيمات: داكن (أسود، الافتراضي) / فاتح (أبيض) — بس. لا كلاسيك ذهبي،
// لا نيون بنفسجي كثيم، ولا خيار "حسب النظام".
import type { TextStyle, ViewStyle } from 'react-native';

export type ThemeMode = 'light' | 'dark';
/** الثيمات بالاسم (2026-12-17): ليل هادي (بنفسجي) / أزرق ملكي —
 *  كل ثيم له نسخة غامقة وفاتحة، والوضع (غامق/فاتح) اختيار منفصل. */
export type ThemeName = 'night' | 'royal';
export type ResolvedMode = 'light' | 'dark';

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
  /** بنفسجي هادئ مطفي مصمت — خلفية فقاعاتي المرسلة (مريح للعين، مش باهت ومش ناري) */
  primaryCalm: string;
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
  /** بوكس قسم الثيمات في الإعدادات — سطح صلب أغمق/أفتح من الخلفية بشوية */
  themeBox: string;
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
  themeBox: '#1B1728',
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
  themeBox: '#FFFFFF',
};


/** «أزرق ملكي» غامق (2026-12-17): كحلي #070D1C + أزرق #2563EB→#38BDF8
 *  للنشط والمهم بس — نفس توزيع ليل هادي بالظبط، اللون بس اللي بيتبدّل. */
export const royalDarkColors: ThemePalette = {
  ...darkColors,
  bg: '#070D1C',
  bgDeep: '#070D1C',
  primary: '#2563EB',
  primaryBright: '#38BDF8',
  primaryCalm: '#2563EB',
  accent: '#38BDF8',
  magenta: '#38BDF8',
  pink: '#93C5FD',
  violet: '#2563EB',
  cyan: '#38BDF8',
  gold: '#93C5FD',
  text: '#EEF4FF',
  muted: '#93A5C4',
  faint: '#64748F',
  tabBar: 'rgba(11, 20, 44, 0.92)',
  tabActiveBg: 'rgba(37, 99, 235, 0.24)',
  tabActiveBorder: 'rgba(56, 189, 248, 0.28)',
  tabActiveFg: '#38BDF8',
  sheet: '#101A33',
  backdrop: 'rgba(2, 6, 20, 0.62)',
  themeBox: '#101A33',
};

/** «أزرق ملكي» فاتح: أبيض مزرق #F5F8FE + نفس الأزرق الملكي. */
export const royalLightColors: ThemePalette = {
  ...lightColors,
  bg: '#F5F8FE',
  bgDeep: '#F5F8FE',
  surface: 'rgba(16, 26, 48, 0.05)',
  surfaceLight: 'rgba(16, 26, 48, 0.06)',
  glass: 'rgba(16, 26, 48, 0.045)',
  glassStrong: 'rgba(16, 26, 48, 0.06)',
  card: 'rgba(16, 26, 48, 0.045)',
  primary: '#2563EB',
  primaryBright: '#2563EB',
  primaryCalm: '#2563EB',
  accent: '#0284C7',
  magenta: '#0284C7',
  pink: '#2563EB',
  violet: '#2563EB',
  cyan: '#0284C7',
  gold: '#2563EB',
  text: '#101A30',
  muted: '#64748F',
  faint: '#8CA0BC',
  tabActiveBg: 'rgba(37, 99, 235, 0.13)',
  tabActiveBorder: 'rgba(37, 99, 235, 0.22)',
  tabActiveFg: '#2563EB',
  backdrop: 'rgba(16, 26, 48, 0.45)',
  divider: 'rgba(16, 26, 48, 0.07)',
  sheetHandle: 'rgba(16, 26, 48, 0.18)',
  themeBox: '#FFFFFF',
};

/** لوحات الثيمات بالاسم والوضع — مصدر واحد لاختيار الألوان */
export const themePalettes: Record<ThemeName, Record<ResolvedMode, ThemePalette>> = {
  night: { dark: darkColors, light: lightColors },
  royal: { dark: royalDarkColors, light: royalLightColors },
};

/** اللوحة الافتراضية (الداكنة — الأسود) — للتوافق مع أي كود لم يُهاجَر بعد */
export const colors: ThemePalette = darkColors;

export type ThemeColors = ThemePalette;

export const gradients = {
  primary: ['#A855F7', '#7C3AED'] as const,
  button: ['#A855F7', '#7C3AED'] as const,
  neon: ['#A855F7', '#7C3AED'] as const,
  gold: ['#f59e0b', '#fbbf24', '#fde68a'] as const,
  bgGlow: ['rgba(124,58,237,0.40)', 'rgba(3,0,20,0)'] as const,
  bgGlowPink: ['rgba(217,70,239,0.28)', 'rgba(3,0,20,0)'] as const,
  glassSheen: ['rgba(255,255,255,0.14)', 'rgba(255,255,255,0.02)'] as const,
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 10, md: 16, lg: 22, xl: 30, full: 999 } as const;

export const fonts = {
  sizes: { xs: 11, sm: 13, md: 15, lg: 17, xl: 20, xxl: 26, hero: 34 },
  weights: { regular: '400', medium: '600', bold: '700', black: '900' },
} as const;

export const shadowGlow: ViewStyle = {
  shadowColor: '#a855f7',
  shadowOffset: { width: 0, height: 0 },
  shadowOpacity: 0.25,
  shadowRadius: 18,
  elevation: 10,
};

export const shadowGlowSoft: ViewStyle = {
  shadowColor: '#7c3aed',
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.18,
  shadowRadius: 16,
  elevation: 6,
};

/** نسخ أخف من الظلال للوضع الفاتح (ظل بنفسجي خفيف بدل التوهج) */
export const lightShadowGlow: ViewStyle = {
  shadowColor: '#7c3aed',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.18,
  shadowRadius: 12,
  elevation: 4,
};

export const lightShadowGlowSoft: ViewStyle = {
  shadowColor: '#7c3aed',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.12,
  shadowRadius: 10,
  elevation: 3,
};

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
