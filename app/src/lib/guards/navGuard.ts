import { router } from 'expo-router';
import { getActiveConversation, isChatMounted } from '../chat/activeChat';

/**
 * حارس الدوسة المزدوجة على التنقّل (طلب أليكس 2027-01-01): دوسات
 * سريعة متكررة على نفس الملف الشخصي أو أي حاجة كانت بتفتح الصفحة
 * مرتين فوق بعض. القواعد من مكان واحد وبتغطي كل التطبيق:
 * 1. نفس الهدف بالظبط خلال 1.5 ثانية = مرة واحدة بس (النافذة
 *    أطول من زمن الانتقال على موبايل بطيء، فالدوسة التانية أثناء
 *    ما الشاشة بتفتح بتتلغي).
 * 2. قفل عام قصير: أي فتح شاشة تانية خلال 600ms من اللي قبله
 *    بيتلغي، فالدوس العشوائي السريع ما يكدّسش شاشات مختلفة.
 * 3. الهدف بيتنظّم قبل المقارنة: {pathname:'/user/[id]',params}
 *    و '/user/X' بيبقوا نفس المفتاح.
 * 4. الرجوع بيصفّر الحارس، ففتح نفس الشاشة بعد رجوع مقصود يشتغل
 *    فورًا من غير انتظار.
 * بيغطي push و navigate و replace (بنفس قواعد الهدف)، وبيتركّب
 * مرة واحدة من الـ layout الجذري. مفيش <Link> في التطبيق، كل
 * التنقل router.* فالتغطية كاملة.
 *
 * ورجوع بوجهة احتياطية: router.back من شاشة اتفتحت برابط عميق/
 * إشعار كأول شاشة (مفيش تاريخ وراها) كان بيخرج من التطبيق أو
 * يسيب فراغ. كل router.back بيعدّي على goBackOrHome: فيه تاريخ →
 * رجوع عادي، مفيش → استبدال بالرئيسية. زر الرجوع الهاردوير/
 * إيماءة النظام مش router.back وسلوكهم زي ما هو.
 */
const SAME_TARGET_MS = 1500;
const ANY_TARGET_MS = 900;
let lastKey = '';
let lastAt = 0;
let lastPushAt = 0;
let installed = false;
/** قفل متزامن لفتح شات: من لحظة أول دوسة لحد الرجوع أو مهلة أمان
 *  طويلة — الانتقال على موبايل بطيء ممكن يعدّي نافذة 1.5 ثانية
 *  والقائمة لسه قابلة للدوس، فكانت 4 دوسات تفتح الشات 4 مرات. */
let pendingChatId = '';
let pendingChatAt = 0;
const PENDING_CHAT_MS = 10000;
/** قفل متزامن لأي هدف (رقم 13 في كل حاجة): أول دوسة تقفل الهدف
 *  لحد ما الشاشة توصل/نرجع، ومهلة أمان 4 ثواني — فبروفايل/منشور/
 *  ستوري/إعدادات ما يتكدّسوش مهما طال الانتقال على موبايل بطيء. */
let pendingKey = '';
let pendingAt = 0;
const PENDING_MS = 4000;
let originalBack: typeof router.back | null = null;

type Href = Parameters<typeof router.push>[0];

/** مفتاح موحّد للهدف مهما كانت صيغة الـ href. */
function hrefKey(href: Href): string {
  try {
    if (typeof href === 'string') return href.split('?')[0];
    const obj = href as { pathname?: string; params?: Record<string, unknown> };
    let path = obj.pathname ?? '';
    const params = { ...(obj.params ?? {}) };
    // استبدال مقاطع [param] بقيمها عشان الصيغتين يتطابقوا
    path = path.replace(/\[(\w+)\]/g, (m, name: string) => {
      if (name in params) {
        const v = String(params[name]);
        delete params[name];
        return v;
      }
      return m;
    });
    // باراميترات عابرة مش جزء من هوية الشاشة: via=notification
    // كان بيخلي /chat/X?via=notification مفتاح مختلف عن /chat/X،
    // فحارس التكرار ما يشوفش إنها نفس الشاشة ويتكدّس الشات مرتين
    delete params.via;
    // بذرة الهيدر (اسم/صورة الطرف) مش جزء من هوية الشاشة
    delete params.peerName;
    delete params.peerAvatar;
    delete params.peerId;
    const rest = Object.keys(params)
      .sort()
      .map((k) => `${k}=${String(params[k])}`)
      .join('&');
    return rest ? `${path}?${rest}` : path;
  } catch {
    return String(href);
  }
}

/** معرّف المحادثة لو الهدف شات (/chat/<id>)، وإلا null. */
function chatIdOf(href: Href): string | null {
  const key = hrefKey(href);
  const m = key.match(/^\/chat\/([^/?]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

/** true لو الفتحة دي تكرار ولازم تتلغي. */
function isDuplicate(href: Href): boolean {
  const key = hrefKey(href);
  const now = Date.now();
  const dt = now - lastAt;
  if (now - lastPushAt < ANY_TARGET_MS) return true;
  if (key === lastKey && dt < SAME_TARGET_MS) return true;
  lastKey = key;
  lastAt = now;
  lastPushAt = now;
  return false;
}

/** رجوع عادي لو فيه تاريخ، وإلا الرئيسية — وجهة احتياطية للرابط العميق. */
let lastBackAt = 0;
export function goBackOrHome(): void {
  // رجوع مزدوج سريع ما يطلّعش شاشتين: دوسة واحدة = رجوع واحد
  const nowBack = Date.now();
  if (nowBack - lastBackAt < 600) return;
  lastBackAt = nowBack;
  // رجوع مقصود بيصفّر الحارس: إعادة فتح نفس الشاشة بعده تشتغل فورًا
  lastKey = '';
  lastAt = 0;
  lastPushAt = 0;
  pendingChatId = '';
  pendingChatAt = 0;
  pendingKey = '';
  pendingAt = 0;
  if (router.canGoBack()) {
    (originalBack ?? router.back.bind(router))();
    return;
  }
  router.replace('/(tabs)/home');
}

/** تحرير قفل فتح الشات — بيتنادى لما الشات يتفك أو قائمة
 *  الشاتات ترجع للتركيز (رجوع هاردوير/إيماءة مش router.back). */
/** تحرير قفل الهدف العام — بيتنادى من الـ layout عند تغيّر المسار
 *  (الشاشة وصلت) فالدوسة المقصودة اللي بعدها تشتغل فورًا. */
export function releaseNavLock(): void {
  pendingKey = '';
  pendingAt = 0;
}

export function releaseChatOpenLock(): void {
  pendingChatId = '';
  pendingChatAt = 0;
}

export function installNavGuard(): void {
  if (installed) return;
  installed = true;

  const originalPush = router.push.bind(router);
  router.push = ((href: Href, options?: Parameters<typeof router.push>[1]) => {
    // نفس الشات ما يتكدّسش أبدًا (مش بس خلال نافذة زمنية): دفع
    // شات مركّب أصلًا في الـ Stack — من إشعار وانت جواه، أو من
    // بروفايل فوقه — كان بيفتح نسخة تانية فوقه، والرجوع يخرج
    // من نفس الشات مرتين وكل نسخة بحالة حضور مختلفة.
    const chatId = chatIdOf(href);
    // قفل متزامن قبل أي حاجة: نفس الشات اتطلب فتحه ولسه ما رجعناش
    // منه — دوسات إضافية (نفس الشات أو غيره أثناء الانتقال) تتلغي
    if (pendingChatId && Date.now() - pendingChatAt < PENDING_CHAT_MS) {
      if (chatId) return;
    }
    if (chatId && isChatMounted(chatId)) {
      // هو اللي في المقدمة: إحنا جواه أصلًا، مفيش حاجة تتعمل
      if (getActiveConversation() === chatId) return;
      // تحت شاشة تانية: ارجع له وفك اللي فوقه بدل نسخة جديدة
      lastKey = hrefKey(href);
      lastAt = Date.now();
      lastPushAt = lastAt;
      return router.dismissTo(href as Parameters<typeof router.dismissTo>[0]);
    }
    const key = hrefKey(href);
    if (pendingKey === key && Date.now() - pendingAt < PENDING_MS) return;
    if (isDuplicate(href)) return;
    pendingKey = key;
    pendingAt = Date.now();
    if (chatId) {
      pendingChatId = chatId;
      pendingChatAt = Date.now();
    }
    return originalPush(href, options);
  }) as typeof router.push;

  const originalNavigate = router.navigate.bind(router);
  router.navigate = ((href: Href, options?: Parameters<typeof router.navigate>[1]) => {
    // navigate ما بيكدّسش (تبديل تبويبات/رجوع لشاشة موجودة):
    // نفس الهدف بس بيتلغي، والتبديل السريع بين التبويبات يعدي
    const key = hrefKey(href);
    const now = Date.now();
    if (key === lastKey && now - lastAt < SAME_TARGET_MS) return;
    lastKey = key;
    lastAt = now;
    return originalNavigate(href, options);
  }) as typeof router.navigate;

  const originalReplace = router.replace.bind(router);
  router.replace = ((href: Href, options?: Parameters<typeof router.replace>[1]) => {
    // replace لنفس الهدف بسرعة = تكرار؛ هدف مختلف يعدي دايمًا
    // (تدفقات الدخول/الخروج ما تتعطلش بالقفل العام)
    const key = hrefKey(href);
    const now = Date.now();
    if (key === lastKey && now - lastAt < SAME_TARGET_MS) return;
    lastKey = key;
    lastAt = now;
    return originalReplace(href, options);
  }) as typeof router.replace;

  originalBack = router.back.bind(router);
  router.back = goBackOrHome as typeof router.back;
}
