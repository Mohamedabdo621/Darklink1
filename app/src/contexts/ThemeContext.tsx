// DARKLINK — نظام الثيمات: عائلتان («ليل هادي» / «أزرق ملكي»)،
// كل واحدة داكن+فاتح — الافتراضي ليل هادي الداكن.
// الاختيار يتحفظ محليًا (AsyncStorage) ويُزامَن مع profiles.theme_preference
// عشان يتبع المستخدم على أي جهاز. لو العمود لسه مش موجود في القاعدة
// (قبل تطبيق الـ migration) المزامنة بتفشل بصمت والاختيار المحلي بيكفي.
// قيم قديمة محفوظة ('system' / 'classic') بتتجاهل وبتقع على الافتراضي (داكن).
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import {
  darkColors,
  fonts,
  themePalettes,
  type ResolvedMode,
  type ThemeColors,
  type ThemeFamily,
  type ThemeMode,
} from '../theme';
import { useAuth } from './AuthContext';

const THEME_STORAGE_KEY = 'darklink:theme-preference';
/** عائلة الثيم محلية بس — عمود الخادم theme_preference بيحمل
 *  الداكن/الفاتح فقط، ومفيش تغيير خادم في البند ده. */
const FAMILY_STORAGE_KEY = 'darklink:theme-family';
const FONT_STORAGE_KEY = 'darklink:font-size';
export const WALLPAPER_KEY = 'darklink:chat-wallpaper';
// مرة واحدة: خلفية الشات القديمة كانت ممكن تفضل محبوسة على 'dark' فالشات
// يفضل غامق حتى في الوضع الفاتح — أول تحميل بعد التحديث بيرجّعها
// للافتراضي (حسب الثيم) وبيعلّم إنه اتعملت عشان متتكررش.
const WALLPAPER_MIGRATION_KEY = 'darklink:wallpaper-v2-migrated';

export type FontSize = 'small' | 'medium' | 'large';
/** خلفية الشات: افتراضي (حسب الثيم) / صورة فاتحة / صورة غامقة / من غير صورة */
export type ChatWallpaper = 'default' | 'light' | 'dark' | 'none';

const FONT_SCALES: Record<FontSize, number> = {
  small: 0.88,
  medium: 1,
  large: 1.16,
};

/** مقاسات الخط الأصلية — بيتعمل منها نسخة مكبّرة/مصغّرة على حسب الاختيار */
const BASE_SIZES: Record<string, number> = { ...fonts.sizes };

/** بيطبّق مقياس الخط على fonts.sizes نفسها (اللي كل الشاشات بتقرأ منها)،
 *  فالاختيار بيسري على التطبيق كله من غير ما كل ملف يتعدّل. */
function applyFontScale(scale: number) {
  const sizes = fonts.sizes as unknown as Record<string, number>;
  for (const k of Object.keys(BASE_SIZES)) {
    sizes[k] = Math.max(8, Math.round(BASE_SIZES[k] * scale));
  }
}

export async function loadChatWallpaper(): Promise<ChatWallpaper> {
  try {
    const v = await AsyncStorage.getItem(WALLPAPER_KEY);
    if (v === 'light' || v === 'dark' || v === 'none' || v === 'default') return v;
  } catch {
    // تجاهل — الافتراضي
  }
  return 'default';
}

export async function saveChatWallpaper(w: ChatWallpaper): Promise<void> {
  try {
    await AsyncStorage.setItem(WALLPAPER_KEY, w);
  } catch {
    // تجاهل
  }
}

function isFontSize(v: string | null | undefined): v is FontSize {
  return v === 'small' || v === 'medium' || v === 'large';
}

interface ThemeState {
  mode: ThemeMode;
  /** عائلة الثيم: ليل هادي / أزرق ملكي */
  family: ThemeFamily;
  resolved: ResolvedMode;
  colors: ThemeColors;
  ready: boolean;
  setMode: (m: ThemeMode) => Promise<void>;
  setFamily: (f: ThemeFamily) => Promise<void>;
  fontSize: FontSize;
  fontScale: number;
  setFontSize: (s: FontSize) => Promise<void>;
}

const Ctx = createContext<ThemeState>({
  mode: 'dark',
  family: 'calm',
  resolved: 'dark',
  colors: darkColors,
  ready: false,
  setMode: async () => {},
  setFamily: async () => {},
  fontSize: 'medium',
  fontScale: 1,
  setFontSize: async () => {},
});

export const useTheme = () => useContext(Ctx);

function isThemeMode(v: string | null | undefined): v is ThemeMode {
  return v === 'light' || v === 'dark';
}

function isThemeFamily(v: string | null | undefined): v is ThemeFamily {
  return v === 'calm' || v === 'royal';
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const { profile } = useAuth();
  // الافتراضي داكن (أسود) لأي مستخدم جديد من غير اختيار محفوظ —
  // على الويب والموبايل زي بعض.
  const [mode, setModeState] = useState<ThemeMode>('dark');
  const [family, setFamilyState] = useState<ThemeFamily>('calm');
  const [fontSize, setFontSizeState] = useState<FontSize>('medium');
  const [ready, setReady] = useState(false);
  const localChoiceRef = useRef<boolean | null>(null);
  const profileId = profile?.id;

  // تحميل الاختيار المحفوظ (أولوية للمحلي، ثم بروفايل المستخدم)
  useEffect(() => {
    (async () => {
      // ترحيل خلفية الشات لمرة واحدة — آمن: أي فشل بيتجاهل بصمت.
      try {
        const migrated = await AsyncStorage.getItem(WALLPAPER_MIGRATION_KEY);
        if (!migrated) {
          await AsyncStorage.setItem(WALLPAPER_KEY, 'default');
          await AsyncStorage.setItem(WALLPAPER_MIGRATION_KEY, '1');
        }
      } catch {
        // تجاهل — الخلفية الافتراضية هتتطبق
      }
      try {
        const stored = await AsyncStorage.getItem(THEME_STORAGE_KEY);
        if (isThemeMode(stored)) {
          localChoiceRef.current = true;
          setModeState(stored);
        } else {
          localChoiceRef.current = false;
        }
      } catch {
        localChoiceRef.current = false;
      }
      try {
        const fam = await AsyncStorage.getItem(FAMILY_STORAGE_KEY);
        if (isThemeFamily(fam)) setFamilyState(fam);
      } catch {
        // تجاهل — ليل هادي الافتراضي
      }
      try {
        const fs = await AsyncStorage.getItem(FONT_STORAGE_KEY);
        if (isFontSize(fs)) {
          setFontSizeState(fs);
          applyFontScale(FONT_SCALES[fs]);
        }
      } catch {
        // تجاهل — الحجم الافتراضي
      }
      setReady(true);
    })();
  }, []);

  // لو مفيش اختيار محلي والبروفايل فيه تفضيل، اعتمده
  const profilePref = profile?.theme_preference;
  useEffect(() => {
    if (!ready || localChoiceRef.current) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isThemeMode(profilePref)) setModeState(profilePref);
  }, [ready, profilePref]);

  const setMode = useCallback(
    async (m: ThemeMode) => {
      setModeState(m);
      localChoiceRef.current = true;
      try {
        await AsyncStorage.setItem(THEME_STORAGE_KEY, m);
      } catch {
        // التخزين المحلي غير متاح — الاختيار يفضل للجلسة الحالية
      }
      if (profileId) {
        // فشل صامت لو العمود لسه مش موجود (قبل الـ migration)
        try {
          await supabase
            .from('profiles')
            .update({ theme_preference: m })
            .eq('id', profileId);
        } catch {
          // تجاهل — الاختيار المحلي كافي
        }
      }
    },
    [profileId],
  );

  const setFamily = useCallback(async (f: ThemeFamily) => {
    setFamilyState(f);
    try {
      await AsyncStorage.setItem(FAMILY_STORAGE_KEY, f);
    } catch {
      // التخزين المحلي غير متاح — الاختيار يفضل للجلسة الحالية
    }
  }, []);

  const setFontSize = useCallback(async (s: FontSize) => {
    setFontSizeState(s);
    applyFontScale(FONT_SCALES[s]);
    try {
      await AsyncStorage.setItem(FONT_STORAGE_KEY, s);
    } catch {
      // التخزين المحلي غير متاح — الاختيار يفضل للجلسة الحالية
    }
  }, []);

  const fontScale = FONT_SCALES[fontSize];

  const resolved: ResolvedMode = mode;
  // نسخة جديدة من لوحة الألوان لما يتغيّر مقياس الخط — عشان كل
  // useMemo(makeStyles(colors)) يعيد الحساب بالمقاسات الجديدة.
  // fontScale هنا عمدًا: تغييره لازم يعيد بناء الألوان حتى لو قيم
  // الألوان نفسها متغيرتش.
  const colors: ThemeColors = useMemo(() => {
    void fontScale;
    return { ...themePalettes[family][resolved] };
  }, [family, resolved, fontScale]);

  const value = useMemo<ThemeState>(
    () => ({ mode, family, resolved, colors, ready, setMode, setFamily, fontSize, fontScale, setFontSize }),
    [mode, family, resolved, colors, ready, setMode, setFamily, fontSize, fontScale, setFontSize],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
