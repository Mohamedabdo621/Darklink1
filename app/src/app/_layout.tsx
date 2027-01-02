import 'react-native-get-random-values';
import React, { Suspense, useEffect, useState } from 'react';
import { ErrorUtils, Platform, View } from 'react-native';
import { Stack, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { QueryClientProvider } from '@tanstack/react-query';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { queryClient } from '../lib/queryClient';
import { AppBackground } from '../components/AppBackground';
import AppDialog from '../components/AppDialog';
import { AppLockGate } from '../components/AppLockGate';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { LikeCelebrationHost } from '../components/LikeCelebration';
import { OfflineBanner } from '../components/OfflineBanner';
import { WebShell } from '../components/WebShell';
import i18n, { initI18n } from '../i18n';
import { isAppRTL } from '../lib/direction';
import { installNavGuard, releaseNavLock } from '../lib/guards/navGuard';
import { AuthProvider } from '../contexts/AuthContext';
import { ThemeProvider, useTheme } from '../contexts/ThemeContext';
import {
  registerMessageReplyCategory,
  setNavReady,
  setupNotificationHandler,
} from '../services/push';
import { checkForUpdate, type UpdateInfo } from '../services/updateCheck';
import { logError } from '../services/errorLog';
import { initSentry } from '../lib/sentry';
import { startOfflineQueue } from '../lib/system/offlineQueue';
import { initAnalytics, trackEvent } from '../lib/system/analytics';
import { deferNonCritical } from '../lib/system/defer';

// شاشة التحديث نادرة: تتحمّل كسولًا عند الحاجة بس، مش مع فتح التطبيق.
const UpdateScreen = React.lazy(() => import('../components/UpdateScreen'));

// انتقال ناعم من شاشة فتح النظام لشاشة تحميل التطبيق — من غير
// ما نمسك الشاشة أو نأخّر الفتح (مفيش preventAutoHide).
// حارس دوسة مزدوجة: نفس الشاشة ما تتكدّسش مرتين بدوسة سريعة
installNavGuard();
// Sentry: صامت تمامًا من غير DSN (مفيش شبكة)، أخطاء JS بس معاه
initSentry();

try {
  SplashScreen.setOptions({ duration: 350, fade: true });
} catch {
  // غير متاح (ويب/Expo Go) — التجاهل آمن
}

function ThemedRoot() {
  const { resolved } = useTheme();
  const pathname = usePathname();
  // قفل الدوسة المزدوجة العام: يتحرر بعد استقرار الشاشة الجديدة
  // (700ms بعد تغيّر المسار) فالدوس أثناء الانتقال ما يكدّسش،
  // والدوسة المقصودة بعد الوصول تشتغل فورًا.
  useEffect(() => {
    const t = setTimeout(releaseNavLock, 700);
    return () => clearTimeout(t);
  }, [pathname]);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  /** مفتاح إعادة بناء شجرة التنقل: تغيير اللغة بيقلب الاتجاه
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

  // طابور الأفعال الأوفلاين: يبدأ بعد أول رسمة، ويرسل عند رجوع النت
  useEffect(
    () =>
      deferNonCritical(() => {
        startOfflineQueue();
        // تحليلات الخصوصية: صامتة من غير مفتاح وموافقة صريحة
        if (initAnalytics()) trackEvent('app_open');
      }, 1500),
    [],
  );

  // فحص التحديث مرة واحدة بعد التحميل — ساكت تمامًا لو مفيش نت أو
  // المفاتيح مش موجودة؛ على الويب بيرجع 'none' على طول.
  useEffect(() => {
    let live = true;
    // فحص التحديث مش مستعجل: بعد استقرار الفتح بثانيتين ونص
    const cancel = deferNonCritical(() => {
      checkForUpdate().then((info) => {
        if (live && info.status !== 'none') setUpdate(info);
      });
    }, 2500);
    return () => {
      live = false;
      cancel();
    };
  }, []);

  // تحديث إجباري = شاشة مانعة قبل أي بوابة (auth / complete-profile)
  if (update?.status === 'forced') {
    return (
      <View style={{ flex: 1 }}>
        <AppBackground />
        <StatusBar style={resolved === 'light' ? 'dark' : 'light'} />
        <Suspense fallback={null}><UpdateScreen info={update} onDismiss={() => {}} /></Suspense>
        <AppDialog />
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      {/* خلفية ليل هادي/فاتح هادي مرة واحدة هنا — ورا الـ Stack كله،
          فبتغطي الشاشة بالكامل في كل مكان؛ الشاشات نفسها شفافة. */}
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
            // التنقل للأمام بينعكس مع اللغة: من الشمال في العربي
            animation: isAppRTL() ? 'slide_from_left' : 'slide_from_right',
            gestureEnabled: true,
          }}>
          {/* مجموعة التبويبات بلا أنيميشن Stack: تبديل التبويب
              (سحب/شريط) انتقاله هو حركة الصفحة مع الإصبع وكبسولة
              الشريط — أنيميشن الـ Stack فوقها كان انتقال مزدوج
              بيعلّق ويداخل الشاشات (فيديو Alex 2026-12-16). */}
          <Stack.Screen name="(tabs)" options={{ animation: 'none' }} />
        </Stack>
      </WebShell>
      {update?.status === 'optional' && !updateDismissed ? (
        <Suspense fallback={null}><UpdateScreen info={update} onDismiss={() => setUpdateDismissed(true)} /></Suspense>
      ) : null}
      <OfflineBanner />
      {/* احتفال اللايك: طبقة عامة pointerEvents="none" في نفس
          النافذة (مش Modal) فالتمرير والدوس تحتها شغالين أثناءه */}
      <LikeCelebrationHost />
      <AppDialog />
      <AppLockGate />
    </View>
  );
}

export default function RootLayout() {
  // مفيش شاشة انتظار هنا خالص: الشجرة بتتركّب فورًا والتطبيق بيفتح
  // على المحتوى على طول — الفيديو الافتتاحي اتشال (2026-12-05).
  // i18n بتتحمّل في الخلفية، ولما تخلص بنسمح بالتنقل من الإشعارات.
  useEffect(() => {
    initI18n().finally(() => {
      // التنقل من الإشعارات مسموح فقط بعد اكتمال التحميل
      setNavReady();
      // فئة زر الرد تتعاد بعد اللغة عشان عناوينها تبقى مترجمة
      // حقيقي، مش مفاتيح i18n من قبل اكتمال التحميل.
      void registerMessageReplyCategory();
    });
    setupNotificationHandler();
    // احتياطي (ويب بس): شيل اللودر الثابت من غلاف HTML (public/index.html)
    // لو الـ MutationObserver مشالوش لأي سبب — بيتنفذ بعد أول فريم.
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.getElementById('darklink-static-loader')?.remove();
    }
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
          <BottomSheetModalProvider>
          <KeyboardProvider>
            <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <ThemeProvider>
                <ThemedRoot />
              </ThemeProvider>
            </AuthProvider>
            </QueryClientProvider>
          </KeyboardProvider>
          </BottomSheetModalProvider>
        </GestureHandlerRootView>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}
