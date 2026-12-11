import React, { useEffect, useRef, useState } from 'react';
import { ErrorUtils, Platform, View } from 'react-native';
import { router, Stack } from 'expo-router';
import * as Linking from 'expo-linking';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppBackground } from '../components/AppBackground';
import AppDialog from '../components/AppDialog';
import { AppLockGate } from '../components/AppLockGate';
import { ConnectivityToast } from '../components/ConnectivityToast';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { WebShell } from '../components/WebShell';
import UpdateScreen from '../components/UpdateScreen';
import i18n, { initI18n } from '../i18n';
import { AuthProvider } from '../contexts/AuthContext';
import { ThemeProvider, useTheme } from '../contexts/ThemeContext';
import {
  handleLaunchNotification,
  setNavReady,
  setupNotificationHandler,
} from '../services/push';
import { checkForUpdate, type UpdateInfo } from '../services/updateCheck';
import { logError } from '../services/errorLog';
import { supabase } from '../lib/supabase';

// بند 33 — شاشة البداية (Expo SDK 58، expo-splash-screen ~58.0.15):
// preventAutoHideAsync في نطاق الوحدة (قبل أول رسمة)، وsetOptions
// للتلاشي، وhideAsync بعد ما i18n يجهز (مفيش خطوط مخصصة في التطبيق
// — i18n هو المورد الوحيد اللي بيستنى). لو الإخفاء فشل لأي سبب،
// بنحاول تاني بعد مهلة قصيرة عشان التطبيق ميفضلش عالق على البداية.
SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ duration: 400, fade: true });

/** مهلة التحديث (بند 17): 3 أيام من أول مرة يشوف فيها المستخدم
 *  نسخة معينة. بتتسجّل على الخادم عبر RPC `record_update_seen`
 *  (جدول update_grace عند الوكيل A)؛ لو الـ RPC لسه مش موجود،
 *  التخزين المحلي بديل (ممكن يتمسح — الخادم هو المرجع لما يتوفر). */
const GRACE_DAYS = 3;
const GRACE_MS = GRACE_DAYS * 24 * 60 * 60 * 1000;

async function isGraceExpired(version: string): Promise<boolean> {
  try {
    const { data } = await supabase.rpc('record_update_seen', {
      p_version: version,
    });
    const firstSeen = (data as { first_seen_at?: string } | null)?.first_seen_at;
    if (firstSeen) {
      return Date.now() - new Date(firstSeen).getTime() >= GRACE_MS;
    }
  } catch {
    // الـ RPC لسه مش موجود — نقع على المحلي
  }
  try {
    const key = `darklink:update-seen:${version}`;
    const raw = await AsyncStorage.getItem(key);
    if (!raw) {
      await AsyncStorage.setItem(key, new Date().toISOString());
      return false;
    }
    return Date.now() - new Date(raw).getTime() >= GRACE_MS;
  } catch {
    return false;
  }
}

/** روابط البوستات (بند 51): darklink://post/<id> + روابط App Links
 *  https://darklinkeg.vercel.app/post/<id> — الاتنين بيفتحوا
 *  شاشة البوست جوه التطبيق. الـ intent filters في app.json عند
 *  الوكيل B، وملف assetlinks عند الوكيل F. */
function routePostLink(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = Linking.parse(url);
    const path = (parsed.path ?? '').replace(/^\/+/, '');
    const m = path.match(/^post\/([^/?#]+)/);
    if (m?.[1]) {
      router.push({ pathname: '/post/[id]', params: { id: m[1] } });
      return true;
    }
  } catch {
    // تجاهل — رابط مش صالح
  }
  return false;
}

function ThemedRoot() {
  const { resolved } = useTheme();
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  // بعد 3 أيام من أول مشاهدة للنسخة، الاختياري بيبقى إجباري
  const [graceExpired, setGraceExpired] = useState(false);
  /** مفتاح إعادة بناء شجرة التنقل: تغيير اللغة بيقلب I18nManager.isRTL
   *  (عن طريق applyDirection في setLanguage) لكن ريأكت نيتف مبيعيدش
   *  تخطيط الشاشات الحالية — تغيير المفتاح ده بيعيد بناء الـ Stack
   *  فورًا من غير إعادة تشغيل، ومن غير ما يلمس AuthProvider/ThemeProvider
   *  (الجلسة والثيم بيفضلوا زي ما هم؛ بس حالة التنقل الحالية بتتصفّر). */
  const [directionKey, setDirectionKey] = useState(0);

  useEffect(() => {
    // i18n.init بيطلع 'initialized' (+ 'languageChanged') — إعادة بناء
    // الـ Stack هنا بتضمن إن اتجاه الواجهة (RTL) يتطبّق من أول فتحة
    // حتى لو اللغة اتحمّلت بعد أول رسمة.
    const bump = () => setDirectionKey((k) => k + 1);
    i18n.on('languageChanged', bump);
    i18n.on('initialized', bump);
    return () => {
      i18n.off('languageChanged', bump);
      i18n.off('initialized', bump);
    };
  }, []);

  // فحص التحديث مرة واحدة بعد التحميل — ساكت تمامًا لو مفيش نت أو
  // المفاتيح مش موجودة؛ على الويب بيرجع 'none' على طول.
  useEffect(() => {
    let live = true;
    checkForUpdate().then(async (info) => {
      if (!live || info.status === 'none') return;
      setUpdate(info);
      // اختياري: سجّل أول مشاهدة، ولو المهلة (3 أيام) خلصت
      // الشاشة بتبقى إجبارية من غير «بعدين».
      if (info.status === 'optional') {
        const expired = await isGraceExpired(info.latest);
        if (live) setGraceExpired(expired);
      }
    });
    return () => {
      live = false;
    };
  }, []);

  // روابط البوستات العميقة: الرابط اللي فتح التطبيق + اللي بييجي
  // والتطبيق مفتوح.
  useEffect(() => {
    let live = true;
    Linking.getInitialURL().then((url) => {
      if (live) routePostLink(url);
    });
    const sub = Linking.addEventListener('url', ({ url }) => {
      routePostLink(url);
    });
    return () => {
      live = false;
      sub.remove();
    };
  }, []);

  // تحديث إجباري = شاشة مانعة قبل أي بوابة (auth / complete-profile).
  // الاختياري بعد انتهاء مهلة الـ 3 أيام بيتحوّل لإجباري بنفس الشكل.
  const effectiveUpdate: UpdateInfo | null =
    update?.status === 'optional' && graceExpired
      ? { ...update, status: 'forced' }
      : update;
  if (effectiveUpdate?.status === 'forced') {
    return (
      <View style={{ flex: 1 }}>
        <AppBackground />
        <StatusBar style={resolved === 'light' ? 'dark' : 'light'} />
        <UpdateScreen info={effectiveUpdate} onDismiss={() => {}} />
        <AppDialog />
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      {/* خلفية الأورورا مرة واحدة هنا — ورا الـ Stack كله، فبتغطي
          الشاشة بالكامل في كل مكان (تبويبات، شات، عارض وسائط،
          ستوري، أونبوردنج)؛ الشاشات نفسها خلفيتها شفافة. */}
      <AppBackground />
      <StatusBar style={resolved === 'light' ? 'dark' : 'light'} />
      {/* WebShell: على الديسكتوب بيحط الشريط الجانبي حوالين الـ Stack؛
          على الموبايل (تطبيق أو ويب) بيعدّي الـ Stack زي ما هو. */}
      <WebShell>
        <Stack
          key={directionKey}
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: 'transparent' },
            animation: 'slide_from_right',
            gestureEnabled: true,
          }}>
          {/* التبويبات من غير أنيميشن: أي تغيير مسار لمجموعة
              التبويبات نفسها (ديب لينك لتبويب تاني، دخول من تسجيل
              الدخول) مينزلقش أفقيًا — الشاشات المدفوعة من التبويبات
              (شات، بوست، إعدادات...) بتحتفظ بـ slide_from_right. */}
          <Stack.Screen name="(tabs)" options={{ animation: 'none' }} />
        </Stack>
      </WebShell>
      {update?.status === 'optional' && !updateDismissed ? (
        <UpdateScreen info={update} onDismiss={() => setUpdateDismissed(true)} />
      ) : null}
      <AppDialog />
      <AppLockGate />
      {/* تنبيه اتصال عابر (item 54 CORRECTION): توست مرة واحدة على كل
          تغيير اتصال، بيختفي لوحده بعد ~3 ثواني — مفيش لافتة ثابتة. */}
      <ConnectivityToast />
    </View>
  );
}

export default function RootLayout() {
  // خطوط إعادة التصميم (Cairo للعربي + Inter للاتيني — ملفات متغيرة
  // OFL في assets/fonts): بتتحمّل في الخلفية، والنص بيقع على خط
  // النظام لحد ما تجهز — البداية مبتستناهاش.
  const [fontsLoaded] = useFonts([
    {
      fontFamily: 'Cairo',
      fontDefinitions: [{ path: require('../../assets/fonts/Cairo-Variable.ttf') }],
    },
    {
      fontFamily: 'Inter',
      fontDefinitions: [{ path: require('../../assets/fonts/Inter-Variable.ttf') }],
    },
  ]);
  void fontsLoaded;
  // مفيش شاشة انتظار هنا خالص: الشجرة بتتركّب فورًا والتطبيق بيفتح
  // على المحتوى على طول — الفيديو الافتتاحي اتشال (2026-12-05).
  // i18n بتتحمّل في الخلفية، ولما تخلص بنسمح بالتنقل من الإشعارات.
  const splashHidden = useRef(false);
  const hideSplash = () => {
    if (splashHidden.current) return;
    splashHidden.current = true;
    SplashScreen.hideAsync().catch(() => {});
  };
  useEffect(() => {
    initI18n().finally(() => {
      // التنقل من الإشعارات مسموح فقط بعد اكتمال التحميل
      setNavReady();
      hideSplash();
      // بند 44: ضغطة إشعار والتطبيق مقفول — نقرا الإشعار اللي
      // فتح التطبيق بعد ما الجلسة تستعاد (الدالة بتستنى الجلسة).
      void handleLaunchNotification();
    });
    // أمان: لو i18n علّق لأي سبب، البداية متفضلش عالقة أكتر من 4 ثواني
    const t = setTimeout(hideSplash, 4000);
    setupNotificationHandler();
    // احتياطي (ويب بس): شيل اللودر الثابت من غلاف HTML (public/index.html)
    // لو الـ MutationObserver مشالوش لأي سبب — بيتنفذ بعد أول فريم.
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.getElementById('darklink-static-loader')?.remove();
    }
    return () => clearTimeout(t);
  }, []);

  // معالج الأخطاء العام: بيحافظ على المعالج الافتراضي وبيسجّل الخطأ
  // في error_logs قبل ما يعدّيه (الـ ErrorBoundary بيغطي أخطاء العرض،
  // وده بيغطي اللي برّه شجرة ريأكت).
  useEffect(() => {
    let prev: ((error: Error, isFatal?: boolean) => void) | undefined;
    try {
      prev = ErrorUtils.getGlobalHandler();
      ErrorUtils.setGlobalHandler((error, isFatal) => {
        void logError(error, 'global');
        try {
          prev?.(error, isFatal);
        } catch {
          // تجاهل — المعالج الافتراضي نفسه ضرب
        }
      });
    } catch {
      // ErrorUtils مش متاح — التجاهل آمن
    }
  }, []);

  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <GestureHandlerRootView style={{ flex: 1 }}>
          <KeyboardProvider>
            <AuthProvider>
              <ThemeProvider>
                <ThemedRoot />
              </ThemeProvider>
            </AuthProvider>
          </KeyboardProvider>
        </GestureHandlerRootView>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}
