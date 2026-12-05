// DARKLINK — نظام التصميم: Deep Black × Neon Purple × Glassmorphism
// (ستايل Muse المرجعي: أسود فضائي عميق، توهج نيون، زجاج، حركات ناعمة)
// v1.6.0: نظام ثيمات فاتح/داكن — نفس الهوية (تدرج السلسلة البنفسجي)
// في الوضعين، والفاتح يستخدم بطاقات بيضاء بظل بنفسجي خفيف بدل التوهج.
import type { TextStyle, ViewStyle } from 'react-native';

export type ThemeMode = 'light' | 'dark' | 'system' | 'classic';
export type ResolvedMode = 'light' | 'dark' | 'classic';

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
  /** لون النص/الأيقونة اللي بيقعد فوق سطح ذهبي (primary) — أبيض في
   *  الفاتح/الداكن، وغامق (#141414) في الكلاسيك عشان الذهبي الفاتح */
  onPrimary: string;
  /** خلفية شريط التبويبات السفلي (شبه شفافة) */
  tabBar: string;
  /** توهجات خلفية الشاشة (الفقاعات الزخرفية) — بنفسجي/وردي بهوية التطبيق */
  glowTop: string;
  glowMid: string;
  glowBottom: string;
}

/** REDESIGN 2026-12-05 (Alex: pixel-faithful to the 5 mockups) — Dark =
 *  pure black #000000 with purple primary #7C3AED / #8B5CF6 sampled from
 *  the screenshots (bg #000000–#040404, pill/follow #7C3AED-range).
 *  Light = same layout, white bg, dark text, same purple primary.
 *  Classic (gold) is kept untouched as a separate option. */
export const darkColors: ThemePalette = {
  bg: '#000000',
  bgDeep: '#000000',
  surface: '#121214',
  surfaceLight: '#1E1E22',
  // زجاج: خلفية شفافة + حد فاتح — فوق أي خلفية متوهجة
  glass: 'rgba(255, 255, 255, 0.06)',
  glassStrong: 'rgba(255, 255, 255, 0.10)',
  glassBorder: 'rgba(255, 255, 255, 0.10)',
  glassBorderStrong: 'rgba(124, 58, 237, 0.45)',
  card: '#16161A',
  stroke: 'rgba(124, 58, 237, 0.35)',
  primary: '#7C3AED',
  primaryBright: '#8B5CF6',
  primaryCalm: '#7C3AED',
  accent: '#A855F7',
  magenta: '#D946EF',
  pink: '#EC4899',
  violet: '#7C3AED',
  cyan: '#22d3ee',
  gold: '#fbbf24',
  text: '#FFFFFF',
  muted: '#A1A1AA',
  faint: '#71717A',
  danger: '#fb4d6d',
  dangerSoft: 'rgba(251, 77, 109, 0.80)',
  success: '#34d399',
  white: '#ffffff',
  onPrimary: '#ffffff',
  /** الشريط السفلي معتم تمامًا — الشفاف كان بيخلّي المحتوى اللي بيسكرول
   *  تحته (زي بوستر الدعوة) يبان من وراه ويضعّف وضوح الأيقونات والنص */
  tabBar: '#000000',
  glowTop: 'rgba(124,58,237,0.28)',
  glowMid: 'rgba(34,211,238,0.10)',
  glowBottom: 'rgba(217,70,239,0.18)',
};

/** REDESIGN 2026-12-05 — الوضع الفاتح لنفس التصميم: خلفية بيضاء، نص
 *  بنفسجي-غامق جدًا (#17112A — تباين 15:1 على الأبيض)، ونفس البنفسجي
 *  #7C3AED للأزرار والشارات. الأسطح بيضاء/رمادي فاتح جدًا، مش لافندر
 *  مشبّع، عشان النص يفضل مقروء بوضوح. */
export const lightColors: ThemePalette = {
  bg: '#FFFFFF',
  bgDeep: '#F4F2F7',
  surface: '#F5F3F8',
  surfaceLight: '#ECE8F1',
  glass: 'rgba(124, 58, 237, 0.06)',
  glassStrong: 'rgba(124, 58, 237, 0.10)',
  glassBorder: 'rgba(124, 58, 237, 0.15)',
  glassBorderStrong: 'rgba(124, 58, 237, 0.40)',
  card: '#FFFFFF',
  stroke: 'rgba(124, 58, 237, 0.25)',
  primary: '#7C3AED',
  primaryBright: '#7C3AED',
  primaryCalm: '#7C3AED',
  accent: '#9333EA',
  magenta: '#C026D3',
  pink: '#DB2777',
  violet: '#7C3AED',
  cyan: '#0891b2',
  gold: '#B45309',
  text: '#17112A',
  muted: '#5E5470',
  faint: '#8B819E',
  danger: '#e11d48',
  dangerSoft: 'rgba(225, 29, 72, 0.80)',
  success: '#059669',
  white: '#ffffff',
  onPrimary: '#ffffff',
  tabBar: '#FFFFFF',
  /** توهجات خلفية الشاشة — في الفاتح أخف بكتير من الغامق عشان الدواير
   *  الباستيل كانت بتعدّي على الكروت والنص وتضعّف التباين. */
  glowTop: 'rgba(124,58,237,0.10)',
  glowMid: 'rgba(217,70,239,0.05)',
  glowBottom: 'rgba(192,38,211,0.08)',
};

/** الوضع الكلاسيك الداكن: أسود فاخر (#0B0B0B) + ذهبي لامع (#D4AF37) —
 *  زي الصورة المرجعية بالظبط (موافقة أليكس 2026-12-01)، من غير نيون
 *  ولا بنفسجي ولا توهج. النص اللي فوق الذهبي غامق (#141414) — تباينه
 *  على #D4AF37 هو 8.76:1 (وعلى أفتح درجة تدرج 11.26:1)، فالذهبي مش
 *  محتاج يتغمّق. faint اتفتّح لـ #98928a عشان النص الصغير يفضل
 *  مقروء (5.9–6.4:1 على الأسطح الغامقة). */
export const classicColors: ThemePalette = {
  bg: '#0B0B0B',
  bgDeep: '#080808',
  surface: '#141414',
  surfaceLight: '#1c1c1c',
  // زجاج شبه مصمت — رمادي دافئ شفاف جدًا، من غير أي صبغة بنفسجي
  glass: 'rgba(255, 255, 255, 0.04)',
  glassStrong: 'rgba(255, 255, 255, 0.06)',
  glassBorder: 'rgba(255, 255, 255, 0.08)',
  glassBorderStrong: 'rgba(201, 162, 39, 0.35)',
  card: '#161616',
  stroke: 'rgba(201, 162, 39, 0.35)',
  primary: '#D4AF37',
  primaryBright: '#d4af37',
  /** فقاعاتي المرسلة — ذهبي لامع زي الصورة، نص غامق فوقه 8.76:1 */
  primaryCalm: '#D4AF37',
  accent: '#d4af37',
  // نغمات مطفية دافئة بدل النيون: وردي مترّب / وردي باهت / طيني / ميرمية
  magenta: '#b0787e',
  pink: '#c08a80',
  violet: '#97855f',
  cyan: '#7a8a6d',
  gold: '#d4af37',
  text: '#f5f1e8',
  muted: '#a8a29a',
  faint: '#98928a',
  danger: '#e05252',
  dangerSoft: 'rgba(224, 82, 82, 0.80)',
  success: '#6fbf73',
  white: '#ffffff',
  onPrimary: '#141414',
  tabBar: '#0b0b0b',
  // توهجات شبه معدومة — ذهبي خافت جدًا، من غير أي بنفسجي
  glowTop: 'rgba(201,162,39,0.05)',
  glowMid: 'rgba(201,162,39,0.03)',
  glowBottom: 'rgba(201,162,39,0.04)',
};

/** اللوحة الافتراضية (الداكنة) — للتوافق مع أي كود لم يُهاجَر بعد */
export const colors: ThemePalette = darkColors;

export type ThemeColors = ThemePalette;

export const gradients = {
  primary: ['#7c3aed', '#a855f7', '#e879f9'] as const,
  button: ['#8b5cf6', '#d946ef'] as const,
  neon: ['#7c3aed', '#c026d3', '#ec4899'] as const,
  // حلقة قوس قزح النيون (حول الصورة الرمزية — مثل المرجع)
  rainbow: ['#22d3ee', '#34d399', '#facc15', '#f472b6', '#a855f7', '#7c3aed'] as const,
  gold: ['#f59e0b', '#fbbf24', '#fde68a'] as const,
  // ذهبي لامع للثيم الكلاسيك (بدل التدرجات البنفسجي) — أزرار/شارات/لوجو
  // وفقاعات مرسلة؛ النص الغامق فوق أفتح درجة (11.26:1) وأغمق درجة (5.36:1)
  classicGold: ['#a8862e', '#d4af37', '#e8c85a'] as const,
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
  shadowOpacity: 0.55,
  shadowRadius: 18,
  elevation: 10,
};

export const shadowGlowSoft: ViewStyle = {
  shadowColor: '#7c3aed',
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.35,
  shadowRadius: 16,
  elevation: 6,
};

export const shadowGlowGold: ViewStyle = {
  shadowColor: '#fbbf24',
  shadowOffset: { width: 0, height: 0 },
  shadowOpacity: 0.45,
  shadowRadius: 14,
  elevation: 8,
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

export const lightShadowGlowGold: ViewStyle = {
  shadowColor: '#d97706',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.2,
  shadowRadius: 10,
  elevation: 4,
};

/** ظلال مسطّحة محايدة للثيم الكلاسيك — أسود عادي من غير أي توهج ملوّن */
export const classicShadowGlow: ViewStyle = {
  shadowColor: '#000000',
  shadowOffset: { width: 0, height: 0 },
  shadowOpacity: 0.4,
  shadowRadius: 12,
  elevation: 6,
};

export const classicShadowGlowSoft: ViewStyle = {
  shadowColor: '#000000',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.3,
  shadowRadius: 10,
  elevation: 4,
};

// توهج نص نيون (للعناوين واللوجو)
export const textGlow: TextStyle = {
  textShadowColor: 'rgba(232, 121, 249, 0.65)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 14,
};

export const lightTextGlow: TextStyle = {
  textShadowColor: 'rgba(168, 85, 247, 0.30)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 8,
};

/** الكلاسيك: من غير أي توهج نص — حروف سادة على الخلفية */
export const classicTextGlow: TextStyle = {
  textShadowColor: 'rgba(0, 0, 0, 0)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 0,
};
