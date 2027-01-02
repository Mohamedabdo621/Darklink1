// DARKLINK — سجل تدقيق: مين عمل إيه وإمتى، من غير محتوى
// رسائل أو أسرار أبدًا. أي مفتاح حساس بيتحذف قبل الحفظ.
const SENSITIVE = /password|token|secret|body|message|content|pin|key/i;

export type AuditEvent = {
  action: string;
  actorId: string | null;
  at: number;
  meta: Record<string, string | number | boolean>;
};

export function sanitizeAuditMeta(
  meta: Record<string, unknown> = {},
): AuditEvent['meta'] {
  const out: AuditEvent['meta'] = {};
  for (const [key, value] of Object.entries(meta)) {
    if (SENSITIVE.test(key)) continue;
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      out[key] = typeof value === 'string' ? value.slice(0, 120) : value;
    }
  }
  return out;
}

export class AuditBuffer {
  events: AuditEvent[] = [];
  max: number;
  constructor(max = 200) { this.max = max; }

  record(
    action: string,
    actorId: string | null,
    meta: Record<string, unknown> = {},
    at = Date.now(),
  ): AuditEvent {
    const event: AuditEvent = {
      action: action.slice(0, 80),
      actorId,
      at,
      meta: sanitizeAuditMeta(meta),
    };
    this.events.push(event);
    if (this.events.length > this.max) {
      this.events.splice(0, this.events.length - this.max);
    }
    return event;
  }

  drain(): AuditEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  get size(): number {
    return this.events.length;
  }
}
