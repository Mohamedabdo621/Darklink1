// DARKLINK — قلب تحليلات الخصوصية (نقي، قابل للاختبار).
// القواعد ثابتة: مفيش جمع من غير موافقة صريحة، أحداث مسموحة
// بالاسم بس، ومفيش محتوى رسائل/منشورات ولا معرّفات شخصية أبدًا.

/** الأحداث الوحيدة المسموح تتبّعها — أي اسم تاني بيترمي */
export const ALLOWED_EVENTS = [
  'app_open',
  'tab_view',
  'post_created',
  'story_created',
  'chat_opened',
  'search_used',
] as const;

export type AnalyticsEvent = (typeof ALLOWED_EVENTS)[number];

const FORBIDDEN_PROP = /id|name|email|phone|text|body|content|message|username|code/i;

/** تنقية خصائص الحدث: قيم بسيطة بس، ومفاتيح حساسة بتترمي */
export function sanitizeProps(
  props?: Record<string, unknown>,
): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!props) return out;
  for (const [k, v] of Object.entries(props)) {
    if (FORBIDDEN_PROP.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 40);
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

export function isAllowedEvent(name: string): name is AnalyticsEvent {
  return (ALLOWED_EVENTS as readonly string[]).includes(name);
}

/** الموافقة: 'yes' بس هي اللي تفعّل — أي حاجة تانية = لا */
export function consentAllows(stored: string | null): boolean {
  return stored === 'yes';
}
