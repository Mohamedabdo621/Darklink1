/**
 * منطق تاريخ الميلاد المشترك بين إنشاء الحساب وتعديل البروفايل —
 * منقول كما هو من مكوّن العجلات القديم (BirthdateWheels، اتشال
 * 2026-12-27 لصالح منتقي أندرويد الأصلي عبر @expo/ui)، من غير أي
 * تغيير في القواعد:
 * - بوابة ١٦+ (MIN_AGE) — المنتقي نفسه مقيّد بحد أقصى = تاريخ من
 *   ١٦ سنة بالضبط، والحفظ/المتابعة بيتحققوا تاني في الشاشتين.
 * - مرة تغيير واحدة إجمالًا بعد أول ضبط حر — الخادم بيحكم عند
 *   الحفظ، والنص هنا بيعرض الحالة بس.
 * - القيمة اللي بتطلع دايمًا تاريخ حقيقي مقيّد (clamp)، فالحفظ ما
 *   يقدرش يبعت ٣١ فبراير أبدًا.
 */

export interface BirthdateValue {
  day: number;
  month: number;
  year: number;
}

/** حالة مرة التغيير الوحيدة (الخادم: أول ضبط حر، تغيير واحد إجمالًا) */
export type BirthdateChangeState = 'first' | 'one' | 'locked' | 'unknown';

/** الحد الأدنى للعمر — بوابة ١٦+ */
export const MIN_AGE = 16;

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function clampBirthdate(v: BirthdateValue): BirthdateValue {
  const month = Math.max(1, Math.min(12, Math.round(v.month) || 1));
  const year = Math.round(v.year) || new Date().getFullYear();
  const day = Math.max(
    1,
    Math.min(daysInMonth(year, month), Math.round(v.day) || 1),
  );
  return { day, month, year };
}

/** ISO لتاريخ مقيّد دايمًا — صالح للحفظ مباشرة */
export function birthdateIso(v: BirthdateValue): string {
  const c = clampBirthdate(v);
  return `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;
}

export function ageOfBirthdate(v: BirthdateValue, now = new Date()): number {
  const c = clampBirthdate(v);
  let age = now.getFullYear() - c.year;
  const m = now.getMonth() + 1 - c.month;
  if (m < 0 || (m === 0 && now.getDate() < c.day)) age -= 1;
  return age;
}

export function parseBirthdateIso(
  iso: string | null | undefined,
): BirthdateValue | null {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return null;
  return clampBirthdate({ day: d, month: m, year: y });
}

/** القيمة الابتدائية لو مفيش تاريخ محفوظ — ١ يناير من ٢٠ سنة */
export function defaultBirthdate(now = new Date()): BirthdateValue {
  return { day: 1, month: 1, year: now.getFullYear() - 20 };
}

/**
 * حدود المنتقي الأصلي:
 * - الأقصى = النهارده من ١٦ سنة بالضبط، فما ينفعش اختيار تاريخ
 *   تحت ١٦ أصلًا. لو القيمة الحالية أحدث من كده (تاريخ محفوظ قديم
 *   تحت ١٦ — ما بيحصلش من الواجهة)، الحد بيوسع لحدها عشان المنتقي
 *   يعرضها صح والمستخدم يقدر يرجع لتاريخ أكبر؛ بوابة الحفظ في
 *   الشاشتين لسه بترفض تحت ١٦.
 * - الأدنى = أول يناير من ١٠٠ سنة، وبيوسع لو المحفوظ أقدم.
 * التواريخ بتتبني ظهرًا محليًا عشان حدود اليوم ما تزحفش مع
 * التوقيت الصيفي/المنطقة الزمنية.
 */
export function birthdateBounds(
  value: BirthdateValue,
  now = new Date(),
): { minimumDate: Date; maximumDate: Date } {
  const c = clampBirthdate(value);
  const maxYear = now.getFullYear() - MIN_AGE;
  const maxMonth = now.getMonth() + 1;
  let maximumDate = new Date(
    maxYear,
    maxMonth - 1,
    Math.min(now.getDate(), daysInMonth(maxYear, maxMonth)),
    12,
  );
  const valueDate = birthdateToDate(c);
  if (valueDate.getTime() > maximumDate.getTime()) maximumDate = valueDate;
  let minimumDate = new Date(now.getFullYear() - 100, 0, 1, 12);
  if (valueDate.getTime() < minimumDate.getTime()) minimumDate = valueDate;
  return { minimumDate, maximumDate };
}

/** BirthdateValue → Date محلي ظهرًا (آمن ضد زحف اليوم) */
export function birthdateToDate(v: BirthdateValue): Date {
  const c = clampBirthdate(v);
  return new Date(c.year, c.month - 1, c.day, 12);
}

/** Date راجع من المنتقي → BirthdateValue باليوم المحلي */
export function birthdateFromDate(d: Date): BirthdateValue {
  return clampBirthdate({
    day: d.getDate(),
    month: d.getMonth() + 1,
    year: d.getFullYear(),
  });
}

const MONTHS_AR = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];
const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** «١٢ مارس ٢٠٠٠» بأرقام غربية زي باقي التطبيق — يوم شهر سنة */
export function formatBirthdate(v: BirthdateValue, ar: boolean): string {
  const c = clampBirthdate(v);
  return `${c.day} ${(ar ? MONTHS_AR : MONTHS_EN)[c.month - 1]} ${c.year}`;
}

/** نص حالة مرة التغيير — نفس النص في الشاشتين */
export function birthdateChangeText(
  state: BirthdateChangeState,
  ar: boolean,
): string {
  switch (state) {
    case 'first':
      return ar
        ? 'أول ضبط حر — وبعد الحفظ فاضل لك تغيير واحد بس'
        : 'First set is free — after saving you get one change';
    case 'one':
      return ar
        ? 'فاضل لك مرة واحدة — التغيير بيتحسب لما تحفظ'
        : 'One change left — it counts when you save';
    case 'locked':
      return ar
        ? 'استخدمت مرة التغيير — تاريخ الميلاد مقفول'
        : 'You used your one change — birthdate is locked';
    default:
      return ar
        ? 'تقدر تغيّره مرة واحدة بس — التغيير بيتحسب لما تحفظ'
        : 'You can change it once — it counts when you save';
  }
}
