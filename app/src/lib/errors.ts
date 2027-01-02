// DARKLINK — أنواع أخطاء موحدة. أي خطأ يتصنف هنا مرة واحدة،
// والواجهة تعرض رسالة هادية من غير تفاصيل تقنية، والسجل يحتفظ
// بالسبب الحقيقي. الفشل العابر يتصلح تلقائيًا بصمت (retryable).
export type ErrorKind =
  | 'network'
  | 'auth'
  | 'permission'
  | 'rate_limit'
  | 'validation'
  | 'not_found'
  | 'server'
  | 'unknown';

export interface ClassifiedError {
  kind: ErrorKind;
  /** يستاهل إعادة محاولة تلقائية صامتة؟ */
  retryable: boolean;
  messageAr: string;
  messageEn: string;
  /** السبب الحقيقي للسجل فقط — ما يتعرضش للمستخدم */
  cause: string;
}

const MESSAGES: Record<ErrorKind, { ar: string; en: string; retryable: boolean }> = {
  network: { ar: 'الاتصال ضعيف، هنحاول تاني لوحدنا', en: 'Weak connection, retrying automatically', retryable: true },
  auth: { ar: 'سجل دخولك تاني عشان تكمل', en: 'Please sign in again to continue', retryable: false },
  permission: { ar: 'مش مسموح تعمل كده', en: 'You are not allowed to do that', retryable: false },
  rate_limit: { ar: 'استنى شوية وحاول تاني', en: 'Wait a bit and try again', retryable: true },
  validation: { ar: 'راجع اللي كتبته وحاول تاني', en: 'Check what you entered and try again', retryable: false },
  not_found: { ar: 'الحاجة دي مش موجودة', en: 'This no longer exists', retryable: false },
  server: { ar: 'حصلت مشكلة عندنا، هنحاول تاني', en: 'Something went wrong on our side, retrying', retryable: true },
  unknown: { ar: 'حصلت مشكلة، حاول تاني', en: 'Something went wrong, try again', retryable: true },
};

function rawText(error: unknown): string {
  if (error instanceof Error) return `${error.name} ${error.message}`;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error ?? '');
  } catch {
    return String(error);
  }
}

function statusOf(error: unknown): number | null {
  if (error && typeof error === 'object') {
    const e = error as Record<string, unknown>;
    for (const key of ['status', 'statusCode', 'code']) {
      const v = e[key];
      if (typeof v === 'number' && v >= 100 && v < 600) return v;
    }
  }
  return null;
}

export function classifyError(error: unknown): ClassifiedError {
  const cause = rawText(error);
  const lower = cause.toLowerCase();
  const status = statusOf(error);
  let kind: ErrorKind = 'unknown';
  if (
    lower.includes('network') || lower.includes('fetch failed') ||
    lower.includes('timeout') || lower.includes('timed out') ||
    lower.includes('offline') || lower.includes('econnreset')
  ) kind = 'network';
  else if (status === 401 || lower.includes('jwt') || lower.includes('invalid login') || lower.includes('session')) kind = 'auth';
  else if (status === 403 || lower.includes('row-level security') || lower.includes('permission denied') || lower.includes('not allowed')) kind = 'permission';
  else if (status === 429 || lower.includes('rate limit') || lower.includes('too many')) kind = 'rate_limit';
  else if (status === 404 || lower.includes('not found')) kind = 'not_found';
  else if (status === 400 || status === 422 || lower.includes('invalid input') || lower.includes('violates check')) kind = 'validation';
  else if (status !== null && status >= 500) kind = 'server';
  const m = MESSAGES[kind];
  return { kind, retryable: m.retryable, messageAr: m.ar, messageEn: m.en, cause };
}

export class AppError extends Error {
  readonly classified: ClassifiedError;
  constructor(error: unknown) {
    const classified = classifyError(error);
    super(classified.cause);
    this.name = 'AppError';
    this.classified = classified;
  }
}
