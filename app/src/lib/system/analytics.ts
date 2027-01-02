// DARKLINK — PostHog بخصوصية صارمة (اختياري تمامًا).
// - من غير EXPO_PUBLIC_POSTHOG_KEY: صامت، مفيش تهيئة ولا شبكة.
// - من غير موافقة صريحة من المستخدم (إعدادات الخصوصية): صامت.
// - مفيش autocapture ولا session replay ولا أحداث دورة حياة،
//   ومفيش identify — المستخدم مجهول تمامًا عند PostHog.
// - أحداث مسموحة بالاسم بس (analyticsCore) ومن غير أي محتوى.
// الحزمة بتتحمّل كسولًا عند التهيئة بس، فما تثقّلش فتح التطبيق.
import { getFastString, setFastString } from '../fastStorage';
import {
  consentAllows,
  isAllowedEvent,
  sanitizeProps,
  type AnalyticsEvent,
} from './analyticsCore';

const CONSENT_KEY = 'darklink-analytics-consent';

interface PostHogLike {
  capture: (event: string, props?: Record<string, string | number | boolean>) => void;
  optOut: () => Promise<void>;
  reset: () => Promise<void>;
}

let client: PostHogLike | null = null;
let initTried = false;

export function analyticsConsent(): boolean {
  return consentAllows(getFastString(CONSENT_KEY));
}

/** هل التحليلات مهيأة أصلًا بمفتاح؟ (من غيره المفتاح في الإعدادات مخفي) */
export function analyticsConfigured(): boolean {
  return !!process.env.EXPO_PUBLIC_POSTHOG_KEY?.trim();
}

export function initAnalytics(): boolean {
  if (client) return true;
  if (initTried) return false;
  initTried = true;
  const key = process.env.EXPO_PUBLIC_POSTHOG_KEY?.trim();
  if (!key || !analyticsConsent()) return false;
  try {
    // تحميل كسول: الحزمة ما تدخلش مسار فتح التطبيق إلا عند الحاجة
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PostHog } = require('posthog-react-native') as {
      PostHog: new (key: string, options: Record<string, unknown>) => PostHogLike;
    };
    client = new PostHog(key, {
      host: process.env.EXPO_PUBLIC_POSTHOG_HOST?.trim() || 'https://eu.i.posthog.com',
      captureAppLifecycleEvents: false,
      enableSessionReplay: false,
      // دفعات هادية: ضغط أقل على الشبكة والسيرفر
      flushAt: 20,
      flushInterval: 60_000,
    });
    return true;
  } catch {
    client = null;
    return false;
  }
}

/** تفعيل/إيقاف من إعدادات الخصوصية — الإيقاف فوري ويمسح الهوية */
export function setAnalyticsConsent(yes: boolean): void {
  setFastString(CONSENT_KEY, yes ? 'yes' : 'no');
  if (yes) {
    initTried = false;
    initAnalytics();
  } else if (client) {
    const c = client;
    client = null;
    initTried = false;
    void c.optOut().catch(() => {});
    void c.reset().catch(() => {});
  }
}

/** حدث مسموح بس، بخصائص منقّاة — غير كده صامت تمامًا */
export function trackEvent(
  event: AnalyticsEvent,
  props?: Record<string, unknown>,
): void {
  if (!client || !isAllowedEvent(event)) return;
  try {
    client.capture(event, sanitizeProps(props));
  } catch {
    // التحليلات عمرها ما تكسر تجربة المستخدم
  }
}
