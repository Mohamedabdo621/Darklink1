import React, { useEffect, useState } from 'react';
import { ErrorUtils, Platform } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from '@expo-google-fonts/inter';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import AppDialog from '../components/AppDialog';
import { AppLockGate } from '../components/AppLockGate';
import { ErrorBoundary } from '../components/ErrorBoundary';
import SplashIntro from '../components/SplashIntro';
import { WebShell } from '../components/WebShell';
import UpdateScreen from '../components/UpdateScreen';
import i18n, { initI18n } from '../i18n';
import { AuthProvider } from '../contexts/AuthContext';
import { ThemeProvider, useTheme } from '../contexts/ThemeContext';
import { setNavReady, setupNotificationHandler } from '../services/push';
import { checkForUpdate, type UpdateInfo } from '../services/updateCheck';
import { logError } from '../services/errorLog';

function ThemedRoot() {
  const { colors, resolved } = useTheme();
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  // الفيديو الافتتاحي: مرة واحدة عند فتح التطبيق من البرد بس —
  // على الويب مفيش فيديو أصلًا (SplashIntro.web.tsx بيرجع null،
  // وشاشة التحميل الخفيفة في index.tsx هي اللي بتظهر)، فالحالة
  // بتبدأ false على الويب. على الموبايل بتفضل true زي ما هي.
  const [showIntro, setShowIntro] = useState(Platform.OS !== 'web');
  /** مفتاح إعادة بناء شجرة التنقل: تغيير اللغة بيقلب I18nManager.isRTL
   *  (عن طريق applyDirection في setLanguage) لكن ريأكت نيتف مبيعيدش
   *  تخطيط الشاشات الحالية — تغيير المفتاح ده بيعيد بناء الـ Stack
   *  فورًا من غير إعادة تشغيل، ومن غير ما يلمس AuthProvider/ThemeProvider
   *  (الجلسة والثيم بيفضلوا زي ما هم؛ بس حالة التنقل الحالية بتتصفّر). */
  const [directionKey, setDirectionKey] = useState(0);

  useEffect(() => {
    // i18n.init بيطلع 'initialized' (+ 'languageChanged') — إعادة بناء
    // الـ Stack هنا بتضمن إن اتجاه الواجهة (RTL) يتطبّق من أول فتحة
    // حتى لو اللغة اتحمّلت بعد أول رسمة (الفيديو الافتتاحي مغطي
    // الشاشة في اللحظة دي أصلًا).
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
    checkForUpdate().then((info) => {
      if (live && info.status !== 'none') setUpdate(info);
    });
    return () => {
      live = false;
    };
  }, []);

  // تحديث إجباري = شاشة مانعة قبل أي بوابة (auth / complete-profile)
  if (update?.status === 'forced') {
    return (
      <>
        <StatusBar style={resolved === 'light' ? 'dark' : 'light'} />
        <UpdateScreen info={update} onDismiss={() => {}} />
        <AppDialog />
      </>
    );
  }

  return (
    <>
      <StatusBar style={resolved === 'light' ? 'dark' : 'light'} />
      {/* WebShell: على الديسكتوب بيحط الشريط الجانبي حوالين الـ Stack؛
          على الموبايل (تطبيق أو ويب) بيعدّي الـ Stack زي ما هو. */}
      <WebShell>
        <Stack
          key={directionKey}
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.bg },
            animation: 'slide_from_right',
            gestureEnabled: true,
          }}
        />
      </WebShell>
      {update?.status === 'optional' && !updateDismissed ? (
        <UpdateScreen info={update} onDismiss={() => setUpdateDismissed(true)} />
      ) : null}
      <AppDialog />
      <AppLockGate />
      {showIntro ? <SplashIntro onDone={() => setShowIntro(false)} /> : null}
    </>
  );
}

export default function RootLayout() {
  // خطوط Vibely (Plus Jakarta Sans + Inter) — تحميل غير مانع:
  // الفيديو الافتتاحي بيغطي الشاشة أثناء التحميل، ولو التحميل
  // فشل لأي سبب الخطوط بتفضل خطوط النظام والواجهة شغالة عادي.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  // مفيش شاشة انتظار هنا خالص: الشجرة بتتركّب فورًا والفيديو الافتتاحي
  // (SplashIntro جوه ThemedRoot) هو أول حاجة بتظهر على البارد — i18n
  // بتتحمّل في الخلفية وراه (الفيديو ملوش لغة أصلًا)، ولما تخلص بنسمح
  // بالتنقل من الإشعارات. الشاشة السودا + السبينر اللي كانوا هنا
  // (حوالي ثانية بين السبلاش والفيديو) اتشالوا نهائيًا.
  useEffect(() => {
    initI18n().finally(() => {
      // التنقل من الإشعارات مسموح فقط بعد اكتمال التحميل
      setNavReady();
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
