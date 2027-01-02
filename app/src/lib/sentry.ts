// DARKLINK — Sentry لالتقاط أخطاء الناس الحقيقية (اختياري تمامًا).
// من غير EXPO_PUBLIC_SENTRY_DSN مفيش تهيئة ومفيش أي طلب شبكة —
// التطبيق بيشتغل زي ما هو وسجل error_logs الداخلي شغال.
// مع DSN: أخطاء JS بس، من غير بيانات شخصية ومن غير تتبع أداء
// (tracesSampleRate=0) عشان صفر ضغط إضافي. التقاط الانهيارات
// الأصلية ورفع خرائط المصدر محتاجين إضافة الإعدادات وحساب Sentry
// (organization/project/auth token) — خطوة لاحقة بقرار Alex.
// تحميل كسول: حزمة Sentry ما تتقيّمش عند فتح التطبيق إلا لو
// فيه DSN فعلًا — من غيره صفر تكلفة.
type SentryModule = typeof import('@sentry/react-native');
let Sentry: SentryModule | null = null;

let initialized = false;

export function initSentry(): boolean {
  if (initialized) return true;
  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN?.trim();
  if (!dsn) return false;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    Sentry = require('@sentry/react-native') as SentryModule;
    Sentry.init({
      dsn,
      environment: __DEV__ ? 'development' : 'production',
      tracesSampleRate: 0,
      sendDefaultPii: false,
      maxBreadcrumbs: 20,
      // خصوصية: مفيش مستخدم ولا بيانات طلب تطلع مع الخطأ أبدًا
      beforeSend: (event) => {
        delete event.user;
        delete event.request;
        return event;
      },
    });
    initialized = true;
    return true;
  } catch {
    return false;
  }
}

/** إرسال خطأ لـSentry لو مهيأ — غير كده صامت تمامًا، عمره ما يرمي */
export function captureSentry(error: unknown, route?: string): void {
  if (!initialized || !Sentry) return;
  try {
    Sentry.captureException(error, route ? { tags: { route } } : undefined);
  } catch {
    // تجاهل — تسجيل الخطأ نفسه ما يكسرش التطبيق
  }
}
