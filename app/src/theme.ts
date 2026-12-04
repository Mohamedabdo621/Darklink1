// DARKLINK — نظام التصميم: Deep Black × Neon Purple × Glassmorphism
// (ستايل Muse المرجعي: أسود فضائي عميق، توهج نيون، زجاج، حركات ناعمة)
// v1.6.0: نظام ثيمات فاتح/داكن — نفس الهوية (تدرج السلسلة البنفسجي)
// في الوضعين، والفاتح يستخدم بطاقات بيضاء بظل بنفسجي خفيف بدل التوهج.
// Vibely (2026-12-04): لغة تصميم Vibely — خط Plus Jakarta Sans +
// Inter، حواف 24/28 للكروت وحبوب 999 للأزرار/الشيبس — لكن ألوان
// DARKLINK البنفسجية هي الأساس (قرار أليكس 13:37 EET): الوردي
// #FF3D7F لون ثانوي بس (لايك، حلقة ستوري)، والليموني #C6F432
// لتاجات صغيرة بس. الثيم الكلاسيك الذهبي زي ما هو من غير تغيير.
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
  /** وردي Vibely الساخن #FF3D7F — لون ثانوي بس (قرار أليكس):
   *  قلب اللايك النشط، حلقة الستوري (ممزوج مع تدرج DARKLINK)،
   *  مش زر أساسي ولا لون تبويب نشط. في الكلاسيك = الذهبي. */
  vibelyPink: string;
  /** ليموني Vibely #C6F432 — تاجات/شارات صغيرة بس (زي "Nature"/
   *  "Design" في المعاينة)، سطح صغير بنص غامق، مش لون أساسي.
   *  في الكلاسيك = أخضر ميرمية مطفي. */
  lime: string;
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

export const darkColors: ThemePalette = {
  bg: '#030014',
  bgDeep: '#02000a',
  surface: '#0d0221',
  surfaceLight: '#170736',
  // زجاج: خلفية شفافة + حد فاتح — فوق أي خلفية متوهجة
  glass: 'rgba(255, 255, 255, 0.06)',
  glassStrong: 'rgba(255, 255, 255, 0.09)',
  glassBorder: 'rgba(255, 255, 255, 0.12)',
  glassBorderStrong: 'rgba(232, 121, 249, 0.35)',
  card: 'rgba(168, 85, 247, 0.08)',
  stroke: 'rgba(168, 85, 247, 0.30)',
  primary: '#a855f7',
  primaryBright: '#c084fc',
  primaryCalm: '#7e6ba8',
  accent: '#e879f9',
  magenta: '#d946ef',
  pink: '#f472b6',
  violet: '#7c3aed',
  cyan: '#22d3ee',
  gold: '#fbbf24',
  text: '#f5efff',
  muted: '#b3a1d1',
  faint: '#7a6a96',
  danger: '#fb4d6d',
  dangerSoft: 'rgba(251, 77, 109, 0.80)',
  success: '#34d399',
  vibelyPink: '#FF3D7F',
  lime: '#C6F432',
  white: '#ffffff',
  onPrimary: '#ffffff',
  /** الشريط السفلي معتم تمامًا — الشفاف كان بيخلّي المحتوى اللي بيسكرول
   *  تحته (زي بوستر الدعوة) يبان من وراه ويضعّف وضوح الأيقونات والنص */
  tabBar: '#0d0218',
  glowTop: 'rgba(124,58,237,0.28)',
  glowMid: 'rgba(34,211,238,0.10)',
  glowBottom: 'rgba(217,70,239,0.18)',
};

/** الوضع الفاتح: أبيض-لافندر، نص بنفسجي غامق، نفس التدرج البنفسجي للأزرار.
 * التوهجات هنا أعمق وأكثر تشبعًا (بنفسجي/وردي فقط، بلا سماوي باهت) عشان
 * الخلفية تقرأ DARKLINK مش صفحة بيضاء عامة.
 * الأسطح (بطاقات/شريط علوي/شريط تبويبات) رصاصي هادي مش أبيض ناصع —
 * طلب أليكس 2026-11-27: الأبيض كان صارخ على الخلفية الزجاجية. */
export const lightColors: ThemePalette = {
  bg: '#faf7ff',
  bgDeep: '#f3eefe',
  surface: '#dcd9e4',
  surfaceLight: '#ece2fb',
  glass: 'rgba(124, 58, 237, 0.08)',
  glassStrong: 'rgba(124, 58, 237, 0.12)',
  glassBorder: 'rgba(124, 58, 237, 0.20)',
  glassBorderStrong: 'rgba(168, 85, 247, 0.45)',
  card: 'rgba(124, 58, 237, 0.09)',
  stroke: 'rgba(124, 58, 237, 0.28)',
  primary: '#a855f7',
  primaryBright: '#9333ea',
  primaryCalm: '#7e6ba8',
  accent: '#c026d3',
  magenta: '#d946ef',
  pink: '#db2777',
  violet: '#7c3aed',
  cyan: '#0891b2',
  gold: '#d97706',
  text: '#2a0a4a',
  muted: '#6b5a8a',
  faint: '#9a8ab5',
  danger: '#e11d48',
  dangerSoft: 'rgba(225, 29, 72, 0.80)',
  success: '#059669',
  vibelyPink: '#FF3D7F',
  lime: '#C6F432',
  white: '#ffffff',
  onPrimary: '#ffffff',
  tabBar: '#dcd9e4',
  /** توهجات خلفية الشاشة — في الفاتح أخف بكتير من الغامق عشان الدواير
   *  الباستيل كانت بتعدّي على الكروت والنص وتضعّف التباين. */
  glowTop: 'rgba(124,58,237,0.15)',
  glowMid: 'rgba(217,70,239,0.06)',
  glowBottom: 'rgba(192,38,211,0.12)',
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
  // الكلاسيك: الوردي الثانوي والليموني بصيغة ذهبية/ميرمية مطفية —
  // الهوية الذهبية تفضل سليمة، والقيم دي للاستخدامات الثانوية بس.
  vibelyPink: '#D4AF37',
  lime: '#7a8a6d',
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
  // حلقة الستوري على طريقة Vibely: وردي ساخن ممزوج مع تدرج
  // DARKLINK البنفسجي (قرار أليكس: الوردي ثانوي، مش أساسي).
  storyRing: ['#FF3D7F', '#e879f9', '#a855f7', '#7c3aed'] as const,
  gold: ['#f59e0b', '#fbbf24', '#fde68a'] as const,
  // ذهبي لامع للثيم الكلاسيك (بدل التدرجات البنفسجي) — أزرار/شارات/لوجو
  // وفقاعات مرسلة؛ النص الغامق فوق أفتح درجة (11.26:1) وأغمق درجة (5.36:1)
  classicGold: ['#a8862e', '#d4af37', '#e8c85a'] as const,
  bgGlow: ['rgba(124,58,237,0.40)', 'rgba(3,0,20,0)'] as const,
  bgGlowPink: ['rgba(217,70,239,0.28)', 'rgba(3,0,20,0)'] as const,
  glassSheen: ['rgba(255,255,255,0.14)', 'rgba(255,255,255,0.02)'] as const,
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
/** حواف Vibely: 8 للأزرار/الحقول الصغيرة، 12 للكروت الصغيرة،
 *  24 للكروت الكبيرة، 28 للشيتات/الكروت المميزة، 999 للحبوب
 *  (أزرار/شيبس/حلقات ستوري/توجل). */
export const radius = { sm: 8, md: 12, lg: 24, xl: 28, full: 999 } as const;

export const fonts = {
  sizes: { xs: 11, sm: 13, md: 15, lg: 17, xl: 20, xxl: 26, hero: 34 },
  weights: { regular: '400', medium: '600', bold: '700', black: '900' },
  /** عائلات خطوط Vibely — كل وزن ملف منفصل، فلما تستعمل
   *  fontFamily من هنا متحطّش fontWeight معاه (الوزن متضمّن
   *  في اسم العائلة؛ fontWeight مع خط مخصص بيبوّظ العرض
   *  على أندرويد/iOS). Plus Jakarta Sans للعناوين والنص،
   *  Inter للنصوص الصغيرة (كابشن/ليبل). */
  families: {
    jakarta: 'PlusJakartaSans_400Regular',
    jakartaMedium: 'PlusJakartaSans_500Medium',
    jakartaSemiBold: 'PlusJakartaSans_600SemiBold',
    jakartaBold: 'PlusJakartaSans_700Bold',
    jakartaExtraBold: 'PlusJakartaSans_800ExtraBold',
    inter: 'Inter_400Regular',
    interMedium: 'Inter_500Medium',
    interSemiBold: 'Inter_600SemiBold',
    interBold: 'Inter_700Bold',
  },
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
