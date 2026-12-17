// DARKLINK — معاينة روابط آمنة.
// قبل كده أي رابط في رسالة كان بيُجلب تلقائيًا زي ما هو: http عادي،
// عناوين محلية/خاصة (SSRF من جهاز المستلم)، إعادة توجيه لأي مكان،
// وصفحة بأي حجم بتتنزّل كاملة في الذاكرة. دلوقتي:
// - https بس، ومنفذ 443 بس، ومن غير بيانات دخول في الرابط.
// - منع localhost والنطاقات المحلية وكل نطاقات IP الخاصة/المحجوزة
//   (بما فيها الصيغ الرقمية المضغوطة زي 2130706433 و0x7f000001).
// - إعادة التوجيه يدوية (حد أقصى خطوتين) وكل خطوة بتتفحص بنفس
//   القواعد قبل ما تتنفذ.
// - مهلة قصيرة، ورفض المحتوى الكبير/غير HTML، وقصّ النص قبل البحث
//   عن العنوان.
// حدود صريحة: اسم نطاق عام ممكن يحلّ DNS لعنوان خاص (rebinding) —
// العميل معندوش API لحلّ DNS قبل الجلب، فده ما يتحلش هنا؛ والجلب
// نفسه بيكشف IP المستلم لخادم الرابط (زي أي معاينة من العميل).
// الحل الجذري لاحقًا: معاينة من الخادم. لحد ما تحصل، القواعد دي
// بتقفل الباب المباشر.

const MAX_URL_LENGTH = 2048;
const MAX_REDIRECTS = 2;
const TIMEOUT_MS = 3000;
const MAX_CONTENT_LENGTH = 256 * 1024;
const MAX_HTML_SCAN = 64 * 1024;

const URL_RE = /(https?:\/\/[^\s<>"']+)/i;

/** أول رابط في النص (للعرض/الفتح بلمسة المستخدم) — الجلب أضيق من كده. */
export function extractUrl(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = URL_RE.exec(text);
  return m ? m[1].replace(/[),.;!?]+$/, '') : null;
}

function parseIpv4Part(part: string): number | null {
  if (/^0x[0-9a-f]+$/i.test(part)) return parseInt(part, 16);
  if (/^0[0-7]+$/.test(part) && part.length > 1) return parseInt(part, 8);
  if (/^\d+$/.test(part)) return parseInt(part, 10);
  return null;
}

/** IPv4 بأي صيغة يقبلها المتصفح (1-4 أجزاء، عشري/ثماني/ست عشري)
 *  → أربع بايتات، أو null لو مش IP أصلًا. */
export function parseIpv4(host: string): number[] | null {
  const parts = host.split('.');
  if (parts.length > 4) return null;
  const nums: number[] = [];
  for (const p of parts) {
    const n = parseIpv4Part(p);
    if (n === null) return null;
    nums.push(n);
  }
  // الصيغة المضغوطة: آخر جزء بيغطي باقي البايتات (2130706433 = 127.0.0.1)
  const last = nums[nums.length - 1];
  const tailBytes = 4 - (nums.length - 1);
  if (last >= 256 ** tailBytes) return null;
  for (let i = 0; i < nums.length - 1; i++) {
    if (nums[i] > 255) return null;
  }
  const bytes = nums.slice(0, -1);
  for (let i = tailBytes - 1; i >= 0; i--) {
    bytes.push(Math.floor(last / 256 ** i) % 256);
  }
  return bytes;
}

function isPrivateIpv4([a, b]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127) return true; // this-host/private/loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10
  if (a === 169 && b === 254) return true; // link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private 172.16/12
  if (a === 192 && (b === 0 || b === 168)) return true; // 192.0.0/24 + private
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking 198.18/15
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

function isPrivateIpv6(host: string): boolean {
  const h = host.toLowerCase();
  if (h === '::' || h === '::1') return true;
  // IPv4-mapped/compatible: ::ffff:127.0.0.1
  const mapped = /^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/.exec(h);
  if (mapped) {
    const v4 = parseIpv4(mapped[1]);
    return v4 ? isPrivateIpv4(v4) : true;
  }
  // الصيغة المُطبَّعة من URL parser: ::ffff:7f00:1 = ::ffff:127.0.0.1
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isPrivateIpv4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
  }
  const first = h.split(':')[0];
  const head = first === '' ? 0 : parseInt(first, 16);
  if (Number.isNaN(head)) return true; // صيغة غريبة — ارفض
  if ((head & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((head & 0xfe00) === 0xfc00) return true; // unique-local fc00::/7
  if ((head & 0xff00) === 0xff00) return true; // multicast ff00::/8
  if (h.startsWith('2001:db8:') || h === '2001:db8::') return true; // documentation
  return false;
}

const LOCAL_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.intranet',
  '.home',
  '.lan',
  '.corp',
];

/** هل الرابط ده آمن للجلب التلقائي؟ https عام على 443 بس. */
export function isSafePreviewUrl(raw: string): boolean {
  if (!raw || raw.length > MAX_URL_LENGTH) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  if (u.port && u.port !== '443') return false;
  let host = u.hostname.toLowerCase();
  if (!host) return false;
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (host.includes('%')) return false; // zone id / ترميز ملتبس
  if (host === 'localhost') return false;
  if (LOCAL_SUFFIXES.some((s) => host.endsWith(s))) return false;
  if (host.includes(':')) return !isPrivateIpv6(host.replace(/^\[|\]$/g, ''));
  const v4 = parseIpv4(host);
  if (v4) return !isPrivateIpv4(v4);
  // اسم نطاق: لازم نقطة على الأقل (اسم جهاز واحد = شبكة محلية غالبًا)
  if (!host.includes('.')) return false;
  return true;
}

function titleFromHtml(html: string): string | null {
  const m = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(html.slice(0, MAX_HTML_SCAN));
  if (!m) return null;
  const t = m[1]
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return t || null;
}

/** عنوان الصفحة أو null — بيفشل بصمت دايمًا، وعمره ما يجلب رابط
 *  غير آمن ولا يتبع توجيه لعنوان غير آمن. */
export async function fetchLinkTitle(rawUrl: string): Promise<string | null> {
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isSafePreviewUrl(current)) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(current, {
        signal: ctrl.signal,
        redirect: 'manual',
        headers: { Accept: 'text/html' },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) return null;
        current = new URL(loc, current).toString();
        continue;
      }
      if (!res.ok) return null;
      // لو المنصة تجاهلت manual وتبعت التوجيه، افحص الوجهة النهائية
      if (res.url && !isSafePreviewUrl(res.url)) return null;
      const type = res.headers.get('content-type') ?? '';
      if (type && !/text\/html|application\/xhtml/i.test(type)) return null;
      const len = Number(res.headers.get('content-length') ?? '0');
      if (len > MAX_CONTENT_LENGTH) return null;
      const html = await res.text();
      return titleFromHtml(html);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}
