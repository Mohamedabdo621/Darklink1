// DARKLINK — قلب طابور الأفعال الأوفلاين (نقي، قابل للاختبار).
// الفكرة: نخزّن الحالة النهائية المطلوبة مش عدد الضغطات. لايك
// وبعدين إلغاء لايك وانت أوفلاين = صفر أفعال للسيرفر (دمج).
// التصويت: آخر اختيار بس هو اللي يتبعت.

export type SocialActionKind = 'like' | 'save' | 'repost' | 'follow' | 'vote';

export interface OfflineAction {
  kind: SocialActionKind;
  /** postId أو userId حسب النوع */
  target: string;
  /** الحالة النهائية المطلوبة (للتصويت: رقم الاختيار) */
  desired: boolean | number;
  /** الحالة قبل أول ضغطة أوفلاين — لو رجعت لها نمسح الفعل */
  baseline: boolean | number | null;
  accountId: string;
  at: number;
  tries: number;
}

const KINDS: SocialActionKind[] = ['like', 'save', 'repost', 'follow', 'vote'];

/** سقف الطابور — حماية من نمو بلا حد لو النت غاب طويلًا */
export const OFFLINE_QUEUE_CAP = 200;

export function actionKey(a: Pick<OfflineAction, 'kind' | 'target' | 'accountId'>): string {
  return `${a.accountId}:${a.kind}:${a.target}`;
}

/**
 * دمج فعل جديد في الطابور:
 * - نفس الحساب/النوع/الهدف: نحدّث desired بس ونحتفظ بالـbaseline الأصلي.
 * - لو desired رجع للـbaseline: الفعل بيتلغي خالص (مفيش حاجة تتبعت).
 * - السقف: الأقدم يتشال الأول.
 */
export function coalesceAction(
  queue: OfflineAction[],
  next: OfflineAction,
): OfflineAction[] {
  const key = actionKey(next);
  const existing = queue.find((a) => actionKey(a) === key);
  const baseline = existing ? existing.baseline : next.baseline;
  const rest = queue.filter((a) => actionKey(a) !== key);
  if (baseline !== null && next.desired === baseline) return rest;
  const merged: OfflineAction = {
    ...next,
    baseline,
    at: existing ? existing.at : next.at,
    tries: 0,
  };
  const out = [...rest, merged];
  return out.length > OFFLINE_QUEUE_CAP
    ? out.slice(out.length - OFFLINE_QUEUE_CAP)
    : out;
}

function isValidAction(v: unknown): v is OfflineAction {
  if (!v || typeof v !== 'object') return false;
  const a = v as Record<string, unknown>;
  return (
    typeof a.kind === 'string' &&
    (KINDS as string[]).includes(a.kind) &&
    typeof a.target === 'string' &&
    a.target.length > 0 &&
    (typeof a.desired === 'boolean' || typeof a.desired === 'number') &&
    (a.baseline === null ||
      typeof a.baseline === 'boolean' ||
      typeof a.baseline === 'number') &&
    typeof a.accountId === 'string' &&
    a.accountId.length > 0 &&
    typeof a.at === 'number' &&
    typeof a.tries === 'number'
  );
}

/** قراءة آمنة من التخزين — أي بيانات فاسدة بتترمي بصمت */
export function parseOfflineQueue(raw: string | null): OfflineAction[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidAction).slice(-OFFLINE_QUEUE_CAP);
  } catch {
    return [];
  }
}

export function serializeOfflineQueue(queue: OfflineAction[]): string {
  return JSON.stringify(queue.slice(-OFFLINE_QUEUE_CAP));
}
