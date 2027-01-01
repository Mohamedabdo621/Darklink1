// نظام الوقت الموحّد في التطبيق كله (زي فيسبوك) — مساعد واحد
// لكل الأماكن، بيحترم لغة التطبيق (i18n) مش لغة الجهاز،
// أرقام لاتينية دايمًا (1 2 3 — مش ٨:٥٦)، ومن غير ثوانٍ أبدًا.
//
// الأنماط:
// - time (الافتراضي): 08:56 م — فقاعات الشات وNova.
// - relative: الآن / منذ دقيقة / منذ 5 دقائق / منذ ساعة /
//   منذ 5 ساعات / أمس 8:56 م / الأربعاء / 17 ديسمبر /
//   17 ديسمبر 2026 (سنة مختلفة) — الخلاصة والمنشور والتعليقات
//   والإشعارات وزوار البروفايل (مش الشات — الشات بنظامه الخاص تحت).
//   بالإنجليزي: now / 1m / 5m / 1h / 5h / Yesterday 8:56 PM /
//   Wednesday / Dec 17 / Dec 17, 2026.
// - chatList: نظام الشات الخاص — النهاردة ساعة (08:56 م)، أمس،
//   وبعد كده التاريخ (17 ديسمبر / بسنة لو سنة مختلفة).
// - date: 17 ديسمبر 2026 — عضو منذ وفاصل أيام الشات والتواريخ الثابتة.
// - datetime: التاريخ + الوقت بلا ثوانٍ — الدعم والإدارة.
import i18n from '../i18n';
import type { LastSeenLabel } from './types';

export type FormatTimeMode = 'time' | 'date' | 'datetime' | 'relative' | 'chatList';

const MONTHS: Record<'ar' | 'en', string[]> = {
  ar: [
    'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
    'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
  ],
  en: [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ],
};

const WEEKDAYS: Record<'ar' | 'en', string[]> = {
  ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
};

const lang = (): 'ar' | 'en' => (i18n.language?.startsWith('ar') ? 'ar' : 'en');

/** 08:56 م (pad) أو 8:56 م — بلا ثوانٍ أبدًا */
function timeText(d: Date, padHour: boolean): string {
  let h = d.getHours();
  const period = i18n.t(h < 12 ? 'misc.am' : 'misc.pm');
  h = h % 12 || 12;
  const hh = padHour ? String(h).padStart(2, '0') : String(h);
  return `${hh}:${String(d.getMinutes()).padStart(2, '0')} ${period}`;
}

/** 17 ديسمبر 2026 / Dec 17, 2026 — السنة اختيارية */
function dateText(d: Date, withYear: boolean): string {
  const month = MONTHS[lang()][d.getMonth()];
  if (lang() === 'ar') {
    return withYear
      ? `${d.getDate()} ${month} ${d.getFullYear()}`
      : `${d.getDate()} ${month}`;
  }
  return withYear
    ? `${month} ${d.getDate()}, ${d.getFullYear()}`
    : `${month} ${d.getDate()}`;
}

function relativeText(d: Date): string {
  const ar = lang() === 'ar';
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();

  // مستقبل أبعد من دقيقة (بيانات غريبة): تاريخ صريح بدل «الآن» الكاذبة
  if (diffMs < -60_000) return dateText(d, d.getFullYear() !== now.getFullYear());
  if (diffMs < 60_000) return ar ? 'الآن' : 'now';

  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) {
    if (!ar) return `${minutes}m`;
    if (minutes === 1) return 'منذ دقيقة';
    if (minutes === 2) return 'منذ دقيقتين';
    if (minutes <= 10) return `منذ ${minutes} دقائق`;
    return `منذ ${minutes} دقيقة`;
  }

  // فرق الأيام التقويمية (مش 24 ساعة منزلقة) — «أمس» واليوم بيتحسبوا
  // على حدود منتصف الليل زي فيسبوك
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);

  if (dayDiff === 0) {
    const hours = Math.floor(diffMs / 3_600_000);
    if (!ar) return `${hours}h`;
    if (hours === 1) return 'منذ ساعة';
    if (hours === 2) return 'منذ ساعتين';
    if (hours <= 10) return `منذ ${hours} ساعات`;
    return `منذ ${hours} ساعة`;
  }
  if (dayDiff === 1) {
    return ar ? `أمس ${timeText(d, false)}` : `Yesterday ${timeText(d, false)}`;
  }
  if (dayDiff >= 2 && dayDiff <= 6) return WEEKDAYS[lang()][d.getDay()];
  return dateText(d, d.getFullYear() !== now.getFullYear());
}

/** نظام قائمة المحادثات: النهاردة ساعة، أمس، وبعد كده تاريخ */
function chatListText(d: Date): string {
  const now = new Date();
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (dayDiff === 0) return timeText(d, true);
  if (dayDiff === 1) return lang() === 'ar' ? 'أمس' : 'Yesterday';
  return dateText(d, d.getFullYear() !== now.getFullYear());
}

export function formatTimeAr(
  value: string | number | Date,
  mode: FormatTimeMode = 'time',
): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  switch (mode) {
    case 'relative':
      return relativeText(d);
    case 'chatList':
      return chatListText(d);
    case 'date':
      return dateText(d, true);
    case 'datetime':
      return `${dateText(d, true)} · ${timeText(d, false)}`;
    default:
      return timeText(d, true);
  }
}

/**
 * ترجمة وصف آخر ظهور الجاهز من الخادم (last_seen_label) لنص بلغة
 * التطبيق — القيمة الخام (within_week…) ما تظهرش للمستخدم أبدًا.
 * قيمة مش معروفة/فاضية بترجع null عشان المستدعي يقع على بديله
 * (وقت آخر ظهور الدقيق أو لا شيء) بدل ما يعرض نص الخادم.
 */
export function lastSeenLabelText(
  label: LastSeenLabel | string | null | undefined,
): string | null {
  switch (label) {
    case 'online':
      return i18n.t('chat.online');
    case 'recently':
      return i18n.t('privacy.lastSeenRecently');
    case 'within_week':
      return i18n.t('privacy.lastSeenWithinWeek');
    case 'within_month':
      return i18n.t('privacy.lastSeenWithinMonth');
    case 'long_ago':
      return i18n.t('privacy.lastSeenLongAgo');
    default:
      return null;
  }
}
