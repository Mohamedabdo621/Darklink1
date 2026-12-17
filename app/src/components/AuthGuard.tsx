// DARKLINK — حارس مصادقة مركزي للشاشات المحمية.
// قبل كده الحماية كانت في index والتبويبات بس: رابط مباشر لأي
// شاشة تانية (إعدادات/محادثة/إشعارات...) كان بيفتحها من غير جلسة
// وبيعرض فراغ/هيكل أبدي. الحارس هنا بيقرر قبل تركيب الـ Stack:
// - تحميل الجلسة: هيكل الرئيسية (فتح فوري زي ما هو، بلا شاشة أيقونة)
// - مفيش جلسة: تحويل لتسجيل الدخول
// - موقوف: تحويل لشاشة الإيقاف (الدعم مسموح للاستئناف)
// - فشل جلسة/ملف: خطأ + إعادة محاولة + خروج
// المسارات العامة (دخول/تسجيل/قانوني/استقبال) بتعدي زي ما هي.
import React from 'react';
import { Redirect, usePathname } from 'expo-router';
import { useAuth } from '../contexts/AuthContext';
import { HomeSkeleton } from './Skeleton';
import { LoadError } from './LoadError';

const PUBLIC_PATHS = new Set([
  '/',
  '/onboarding',
  '/login',
  '/register',
  '/forgot-password',
  '/check-email',
  '/set-password',
  '/legal',
  '/auth-callback',
  '/suspended', // ليها حارسها الخاص (جلسة + حالة إيقاف)
]);

/** تطبيع المسار: شيل مجموعات expo-router ((tabs)/(auth)) */
function normalize(pathname: string): string {
  const clean = pathname.replace(/\((tabs|auth)\)\//g, '').replace(/\/$/, '');
  return clean === '' ? '/' : clean;
}

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const pathname = normalize(usePathname() ?? '/');
  const {
    session,
    loading,
    sessionError,
    retrySession,
    profileError,
    suspended,
    refreshProfile,
    signOut,
  } = useAuth();

  if (PUBLIC_PATHS.has(pathname)) return <>{children}</>;

  // الدعم هو مسار الاستئناف — الموقوف لازم يوصله بجلسته.
  const allowSuspended = pathname === '/support';

  if (loading) return <HomeSkeleton />;
  if (sessionError && !session) {
    return (
      <LoadError
        onRetry={() => void retrySession()}
        onSignOut={() => void signOut()}
      />
    );
  }
  if (!session) return <Redirect href="/(auth)/login" />;
  if (suspended && !allowSuspended) return <Redirect href="/suspended" />;
  if (profileError && !allowSuspended) {
    return (
      <LoadError
        onRetry={() => void refreshProfile()}
        onSignOut={() => void signOut()}
      />
    );
  }
  return <>{children}</>;
}
