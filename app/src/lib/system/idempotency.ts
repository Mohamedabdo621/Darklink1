// DARKLINK — منع التكرار: نفس الفعل ما يتنفذش مرتين حتى لو
// المستخدم ضغط مرتين أو الشبكة أعادت المحاولة. المفتاح ثابت
// للفعل الواحد، والمتجر بيحتفظ بالنتيجة فترة قصيرة.
export function createIdempotencyKey(prefix: string, seed?: string): string {
  const clean = prefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'action';
  const rand =
    seed ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${clean}:${rand}`;
}

type Entry<T> = { promise: Promise<T>; expiresAt: number };

export class IdempotencyStore {
  entries = new Map<string, Entry<unknown>>();
  ttlMs: number;
  constructor(ttlMs = 5 * 60_000) { this.ttlMs = ttlMs; }

  async runOnce<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const existing = this.entries.get(key) as Entry<T> | undefined;
    if (existing && existing.expiresAt > now) return existing.promise;
    const promise = fn();
    this.entries.set(key, { promise, expiresAt: now + this.ttlMs });
    try {
      return await promise;
    } catch (error) {
      // الفشل ما يتخزنش: المحاولة الجاية تقدر تنجح.
      this.entries.delete(key);
      throw error;
    }
  }

  prune(now = Date.now()): number {
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }
}
