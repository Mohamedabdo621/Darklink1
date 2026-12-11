// DARKLINK — نظام التصميم: أسود × أبيض + بنفسجي (#a855f7) كلون تمييز فقط
// (حسب صورة التصميم المرجعية 1000122811_2_f0q4: نفس الشاشة الرئيسية
// بالداكن والفاتح — خلفية سادة من غير توهج نيون، والبنفسجي بس لحلقات
// الستوري وزر + والتبويب النشط واللوجو).
// ثيمات: داكن (أسود، الافتراضي) / فاتح (أبيض) — بس. لا كلاسيك ذهبي،
// لا نيون بنفسجي كثيم، ولا خيار "حسب النظام".
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { TextStyle, ViewStyle } from 'react-native';

export type ThemeMode = 'light' | 'dark';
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
  bg: '#000000',
  bgDeep: '#000000',
  surface: '#141414',
  surfaceLight: '#1e1e1e',
  // زجاج: أبيض شفاف جدًا فوق الأسود — من غير أي صبغة بنفسجي
  glass: 'rgba(255, 255, 255, 0.05)',
  glassStrong: 'rgba(255, 255, 255, 0.08)',
  glassBorder: 'rgba(255, 255, 255, 0.10)',
  glassBorderStrong: 'rgba(168, 85, 247, 0.40)',
  /** كروت شفافة (زجاج) — الأورورا بتبان من وراها مش بس في الفراغات.
   *  الغامق: أبيض 8% فوق الخلفية؛ الفاتح: أبيض 60% فوق الأورورا الفاتحة.
   *  (GlowCard أصلًا فوقها BlurView، فالشفافية دي هي اللي بتخلي
   *  الخلفية تبان فعلًا بدل ما الكارت يطلع أسود معتم.) */
  card: 'rgba(255, 255, 255, 0.08)',
  stroke: 'rgba(255, 255, 255, 0.16)',
  primary: '#a855f7',
  primaryBright: '#c084fc',
  primaryCalm: '#7e6ba8',
  accent: '#a855f7',
  magenta: '#d946ef',
  pink: '#f472b6',
  violet: '#7c3aed',
  cyan: '#22d3ee',
  gold: '#d4af37',
  text: '#ffffff',
  muted: '#a3a3a3',
  faint: '#737373',
  danger: '#fb4d6d',
  dangerSoft: 'rgba(251, 77, 109, 0.80)',
  success: '#34d399',
  white: '#ffffff',
  onPrimary: '#ffffff',
  /** خلفية شريط التبويبات السفلي — شفافة (فوقها BlurView) عشان
   *  الأورورا تبان من ورا الشريط. */
  tabBar: 'rgba(8, 2, 18, 0.35)',
  // توهجات شبه معدومة — بنفسجي خافت جدًا، من غير أي نيون
  glowTop: 'rgba(168,85,247,0.06)',
  glowMid: 'rgba(168,85,247,0.03)',
  glowBottom: 'rgba(168,85,247,0.04)',
};

/** الفاتح: أبيض سادة (#ffffff) + كروت رمادي فاتح + نص أسود،
 *  ونفس البنفسجي #a855f7 كلون تمييز. زي الشاشة اليمين في الصورة المرجعية. */
export const lightColors: ThemePalette = {
  bg: '#ffffff',
  bgDeep: '#f4f4f4',
  surface: '#f2f2f2',
  surfaceLight: '#ececec',
  glass: 'rgba(0, 0, 0, 0.03)',
  glassStrong: 'rgba(0, 0, 0, 0.05)',
  glassBorder: 'rgba(0, 0, 0, 0.08)',
  glassBorderStrong: 'rgba(168, 85, 247, 0.45)',
  card: 'rgba(255, 255, 255, 0.60)',
  stroke: 'rgba(0, 0, 0, 0.12)',
  primary: '#a855f7',
  primaryBright: '#9333ea',
  primaryCalm: '#7e6ba8',
  accent: '#9333ea',
  magenta: '#d946ef',
  pink: '#db2777',
  violet: '#7c3aed',
  cyan: '#0891b2',
  gold: '#d97706',
  text: '#111111',
  muted: '#616161',
  faint: '#9a9a9a',
  danger: '#e11d48',
  dangerSoft: 'rgba(225, 29, 72, 0.80)',
  success: '#059669',
  white: '#ffffff',
  onPrimary: '#ffffff',
  tabBar: 'rgba(255, 255, 255, 0.45)',
  // توهجات شبه معدومة — زي الداكن، التصميم مسطّح
  glowTop: 'rgba(168,85,247,0.05)',
  glowMid: 'rgba(168,85,247,0.02)',
  glowBottom: 'rgba(168,85,247,0.03)',
};

/** اللوحة الافتراضية (الداكنة — الأسود) — للتوافق مع أي كود لم يُهاجَر بعد */
export const colors: ThemePalette = darkColors;

export type ThemeColors = ThemePalette;

// ---------------------------------------------------------------------------
// لون التمييز (item 18 — Calm Blue): البنفسجي الافتراضي + Calm Blue.
// الآلية: مخزن وحدة (module store) + useSyncExternalStore، والاختيار
// محفوظ في AsyncStorage (darklink:accent). ThemeContext بيطبّق
// applyAccent() على اللوحة الأساسية فكل توكنات التمييز (primary /
// primaryBright / primaryCalm / accent) بتتحل من اللون المختار، في
// الوضعين الداكن والفاتح. زر الإعدادات (Agent G) بينادي setAccent بس.
// ---------------------------------------------------------------------------
export type AccentName = 'purple' | 'calm-blue';

export interface AccentTokens {
  primary: string;
  primaryBright: string;
  primaryCalm: string;
  accent: string;
}

export const ACCENT_THEMES: Record<AccentName, AccentTokens> = {
  purple: {
    primary: '#a855f7',
    primaryBright: '#c084fc',
    primaryCalm: '#7e6ba8',
    accent: '#a855f7',
  },
  'calm-blue': {
    primary: '#3976B8',
    primaryBright: '#6AA5DC',
    primaryCalm: '#5A7FA3',
    accent: '#3976B8',
  },
};

export const ACCENT_STORAGE_KEY = 'darklink:accent';

/** توكنات التمييز لاسم اللون في وضع معيّن. البنفسجي بيحتفظ بقيم كل
 *  وضع زي ما هي (الفاتح primaryBright/accent عنده #9333ea مش #c084fc)
 *  فالافتراضي مبيتغيّرش شكله؛ Calm Blue نفس القيم الأربع في الوضعين. */
export function accentTokensFor(accent: AccentName, mode: ResolvedMode): AccentTokens {
  if (accent === 'calm-blue') return { ...ACCENT_THEMES['calm-blue'] };
  if (mode === 'light') {
    return {
      primary: lightColors.primary,
      primaryBright: lightColors.primaryBright,
      primaryCalm: lightColors.primaryCalm,
      accent: lightColors.accent,
    };
  }
  return { ...ACCENT_THEMES.purple };
}

/** لوحة كاملة بعد تطبيق لون التمييز — باقي التوكنات (خلفيات، نصوص،
 *  حدود) بتفضل زي اللوحة الأساسية؛ التمييز بس اللي بيتبدّل. */
export function applyAccent(
  base: ThemePalette,
  accent: AccentName,
  mode: ResolvedMode,
): ThemePalette {
  return { ...base, ...accentTokensFor(accent, mode) };
}

let currentAccent: AccentName = 'purple';
let accentLoaded = false;
const accentListeners = new Set<() => void>();

function emitAccent() {
  accentListeners.forEach((l) => l());
}

function subscribeAccent(listener: () => void): () => void {
  accentListeners.add(listener);
  return () => {
    accentListeners.delete(listener);
  };
}

export function getAccent(): AccentName {
  return currentAccent;
}

function isAccentName(v: string | null | undefined): v is AccentName {
  return v === 'purple' || v === 'calm-blue';
}

/** تحميل الاختيار المحفوظ مرة واحدة (بيناديها ThemeProvider عند البدء).
 *  أي فشل بيتجاهل بصمت والافتراضي بنفسجي. */
export async function loadAccent(): Promise<AccentName> {
  if (accentLoaded) return currentAccent;
  accentLoaded = true;
  try {
    const stored = await AsyncStorage.getItem(ACCENT_STORAGE_KEY);
    if (isAccentName(stored) && stored !== currentAccent) {
      currentAccent = stored;
      emitAccent();
    }
  } catch {
    // التخزين مش متاح — الافتراضي
  }
  return currentAccent;
}

/** تغيير لون التمييز + حفظه. بيعيد رسم كل الشاشات فورًا (عبر الـ store). */
export async function setAccent(accent: AccentName): Promise<void> {
  if (accent !== currentAccent) {
    currentAccent = accent;
    emitAccent();
  }
  try {
    await AsyncStorage.setItem(ACCENT_STORAGE_KEY, accent);
  } catch {
    // التخزين مش متاح — الاختيار يفضل للجلسة الحالية
  }
}

/** hook بيرجع لون التمييز الحالي وبيعيد الريندر لما يتغيّر. */
export function useAccent(): AccentName {
  return useSyncExternalStore(subscribeAccent, getAccent);
}

export const gradients = {
  primary: ['#7c3aed', '#a855f7', '#e879f9'] as const,
  button: ['#8b5cf6', '#d946ef'] as const,
  neon: ['#7c3aed', '#c026d3', '#ec4899'] as const,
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
  textShadowColor: 'rgba(232, 121, 249, 0.65)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 14,
};

export const lightTextGlow: TextStyle = {
  textShadowColor: 'rgba(168, 85, 247, 0.30)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 8,
};
