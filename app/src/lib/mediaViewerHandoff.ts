/**
 * تسليم وسائط العارض في الذاكرة بدل تمرير روابط موقّعة طويلة في
 * باراميترات التنقل (بتتسرب لسجل التنقل/الروابط العميقة وبتفضل
 * صالحة لحد انتهاء التوقيع). المستدعي بيخزّن الحمولة وبيمرر رمزًا
 * قصيرًا بس؛ العارض بيقرأها من هنا. الحمولة بتموت مع العملية —
 * استعادة تنقل بعد موت التطبيق بتلاقي عارض فاضي بزر إغلاق، وده
 * مقصود (رابط موقّع ما ينفعش يعيش في حالة محفوظة).
 */
export interface MediaViewerItem {
  url: string;
  type: string;
}

export interface MediaViewerHandoff {
  items: MediaViewerItem[];
  index: number;
  /** قرار الخصوصية من المستدعي (صورة بروفايل الغير = false) */
  downloadable: boolean;
  viewOnce: boolean;
}

const TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 8;
const store = new Map<string, { handoff: MediaViewerHandoff; at: number }>();
let seq = 0;

export function stashMediaViewer(handoff: MediaViewerHandoff): string {
  const now = Date.now();
  for (const [k, v] of store) {
    if (now - v.at > TTL_MS) store.delete(k);
  }
  while (store.size >= MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
  seq += 1;
  const token = `mv${now.toString(36)}-${seq.toString(36)}${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  store.set(token, { handoff, at: now });
  return token;
}

/** قراءة من غير مسح — العارض ممكن يتركّب أكتر من مرة لنفس الفتحة. */
export function readMediaViewer(
  token: string | null | undefined,
): MediaViewerHandoff | null {
  if (!token) return null;
  const hit = store.get(token);
  if (!hit) return null;
  if (Date.now() - hit.at > TTL_MS) {
    store.delete(token);
    return null;
  }
  return hit.handoff;
}
