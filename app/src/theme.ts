// DARKLINK — نظام التصميم (إعادة تصميم 2026-12-11): هادئ وراقي،
// صور هي البطلة، لون لافندر واحد بس (#8B7BE8) كلون تمييز.
// فاتح #FAFAFD / غامق #0B0A14. ثيمات: داكن / فاتح — بس.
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
  /** لافندر مصمت — خلفية الأزرار الأساسية المملية */
  primaryCalm: string;
  accent: string;
  /** لون التمييز وقت الضغط */
  accentPressed: string;
  /** خلفية الشيب/الحبة النشطة — #EDEAFB فاتح، لافندر شفاف غامق */
  tint: string;
  /** تعتيم خلفية الشيتات والحوارات */
  backdrop: string;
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
  /** أسود ثابت (عارض العرض-مرة / ماسح QR) — نفس القيمة في الوضعين */
  black: string;
  /** تعتيم داكن فوق الوسائط والاقتباسات وشرائط الستوري */
  scrim: string;
  scrimStrong: string;
  scrimLight: string;
  /** حدود/خلفية بيضاء شفافة فوق سطح بلون التمييز */
  onPrimaryBorder: string;
  onPrimaryFill: string;
  /** خلفية شريط التبويبات السفلي */
  tabBar: string;
  /** توهجات خلفية الشاشة — خافتة جدًا بلون اللافندر */
  glowTop: string;
  glowMid: string;
  glowBottom: string;
}

/** الداكن: #0B0A14 + أسطح #14121F + نص #F4F1FF،
 *  واللافندر #8B7BE8 كلون تمييز بس. */
export const darkColors: ThemePalette = {
  bg: '#0B0A14',
  bgDeep: '#0B0A14',
  surface: '#14121F',
  surfaceLight: '#1E1B31',
  glass: 'rgba(255, 255, 255, 0.05)',
  glassStrong: 'rgba(255, 255, 255, 0.08)',
  glassBorder: 'rgba(255, 255, 255, 0.08)',
  glassBorderStrong: 'rgba(139, 123, 232, 0.40)',
  card: '#14121F',
  stroke: 'rgba(255, 255, 255, 0.08)',
  primary: '#8B7BE8',
  primaryBright: '#B3A8F5',
  primaryCalm: '#8B7BE8',
  accent: '#8B7BE8',
  accentPressed: '#7566D6',
  tint: 'rgba(139, 123, 232, 0.18)',
  backdrop: 'rgba(11, 10, 20, 0.55)',
  magenta: '#d946ef',
  pink: '#f472b6',
  violet: '#8B7BE8',
  cyan: '#22d3ee',
  gold: '#d4af37',
  text: '#F4F1FF',
  muted: '#8A86A0',
  faint: '#6E6A85',
  danger: '#fb4d6d',
  dangerSoft: 'rgba(251, 77, 109, 0.80)',
  success: '#34d399',
  white: '#ffffff',
  onPrimary: '#ffffff',
  black: '#000000',
  scrim: 'rgba(0,0,0,0.45)',
  scrimStrong: 'rgba(0,0,0,0.55)',
  scrimLight: 'rgba(0,0,0,0.25)',
  onPrimaryBorder: 'rgba(255,255,255,0.4)',
  onPrimaryFill: 'rgba(255,255,255,0.16)',
  tabBar: '#14121F',
  glowTop: 'rgba(139,123,232,0.06)',
  glowMid: 'rgba(139,123,232,0.03)',
  glowBottom: 'rgba(139,123,232,0.04)',
};

/** الفاتح: #FAFAFD + كروت بيضاء + نص #14121F،
 *  ونفس اللافندر #8B7BE8 كلون تمييز. */
export const lightColors: ThemePalette = {
  bg: '#FAFAFD',
  bgDeep: '#F1F0F8',
  surface: '#FFFFFF',
  surfaceLight: '#F1F0F8',
  glass: 'rgba(20, 18, 31, 0.03)',
  glassStrong: 'rgba(20, 18, 31, 0.05)',
  glassBorder: 'rgba(20, 18, 31, 0.08)',
  glassBorderStrong: 'rgba(139, 123, 232, 0.45)',
  card: '#FFFFFF',
  stroke: 'rgba(20, 18, 31, 0.08)',
  primary: '#8B7BE8',
  primaryBright: '#6A5AE0',
  primaryCalm: '#8B7BE8',
  accent: '#8B7BE8',
  accentPressed: '#7566D6',
  tint: '#EDEAFB',
  backdrop: 'rgba(11, 10, 20, 0.45)',
  magenta: '#d946ef',
  pink: '#db2777',
  violet: '#8B7BE8',
  cyan: '#0891b2',
  gold: '#d97706',
  text: '#14121F',
  muted: '#8A86A0',
  faint: '#A9A5C0',
  danger: '#e11d48',
  dangerSoft: 'rgba(225, 29, 72, 0.80)',
  success: '#059669',
  white: '#ffffff',
  onPrimary: '#ffffff',
  black: '#000000',
  scrim: 'rgba(0,0,0,0.45)',
  scrimStrong: 'rgba(0,0,0,0.55)',
  scrimLight: 'rgba(0,0,0,0.25)',
  onPrimaryBorder: 'rgba(255,255,255,0.4)',
  onPrimaryFill: 'rgba(255,255,255,0.16)',
  tabBar: '#FFFFFF',
  glowTop: 'rgba(139,123,232,0.05)',
  glowMid: 'rgba(139,123,232,0.02)',
  glowBottom: 'rgba(139,123,232,0.03)',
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
    primary: '#8B7BE8',
    primaryBright: '#B3A8F5',
    primaryCalm: '#8B7BE8',
    accent: '#8B7BE8',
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
 *  وضع زي ما هي (الفاتح primaryBright عنده #6A5AE0 مش #B3A8F5)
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
  primary: ['#8B7BE8', '#7566D6'] as const,
  button: ['#8B7BE8', '#7566D6'] as const,
  neon: ['#8B7BE8', '#B3A8F5', '#EDEAFB'] as const,
  gold: ['#f59e0b', '#fbbf24', '#fde68a'] as const,
  bgGlow: ['rgba(139,123,232,0.40)', 'rgba(3,0,20,0)'] as const,
  bgGlowPink: ['rgba(139,123,232,0.28)', 'rgba(3,0,20,0)'] as const,
  glassSheen: ['rgba(255,255,255,0.14)', 'rgba(255,255,255,0.02)'] as const,
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
/** الكروت والصور 16–20، الحبوب والأزرار دائرية كاملة */
export const radius = { sm: 10, md: 16, lg: 20, xl: 24, full: 999 } as const;

export const fonts = {
  /** Cairo للعربي (افتراضي)، Inter للاتيني — ملفات متغيرة في
   *  assets/fonts، بتتحمّل من الـ root layout (expo-font) */
  family: { arabic: 'Cairo', latin: 'Inter' },
  sizes: { xs: 11, sm: 13, md: 15, lg: 17, xl: 20, xxl: 26, hero: 34 },
  /** جسم النص 15px بارتفاع سطر 1.6 */
  lineHeights: { body: 24, meta: 18, name: 22 },
  weights: { regular: '400', medium: '600', bold: '700', black: '900' },
} as const;

/** ظلال خفيفة جدًا بلون اللافندر — أسطح مسطّحة، من غير توهج */
export const shadowGlow: ViewStyle = {
  shadowColor: '#8B7BE8',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.25,
  shadowRadius: 12,
  elevation: 6,
};

export const shadowGlowSoft: ViewStyle = {
  shadowColor: '#8B7BE8',
  shadowOffset: { width: 0, height: 1 },
  shadowOpacity: 0.15,
  shadowRadius: 8,
  elevation: 3,
};

/** نسخ أخف من الظلال للوضع الفاتح (ظل بنفسجي خفيف بدل التوهج) */
export const lightShadowGlow: ViewStyle = {
  shadowColor: '#8B7BE8',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.18,
  shadowRadius: 12,
  elevation: 4,
};

export const lightShadowGlowSoft: ViewStyle = {
  shadowColor: '#8B7BE8',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.12,
  shadowRadius: 10,
  elevation: 3,
};

// توهج نص خفيف بلون اللافندر (للعناوين واللوجو)
export const textGlow: TextStyle = {
  textShadowColor: 'rgba(139, 123, 232, 0.35)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 10,
};

export const lightTextGlow: TextStyle = {
  textShadowColor: 'rgba(139, 123, 232, 0.25)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 8,
};
