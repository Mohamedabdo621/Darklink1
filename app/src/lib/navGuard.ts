import { router } from 'expo-router';

/**
 * حارس الدوسة المزدوجة على التنقّل: نفس الهدف بالظبط خلال نافذة
 * قصيرة بيتنفّذ مرة واحدة بس، فدوسة سريعة مكررة (أو إشعار + دوسة)
 * ما تكدّسش نسختين من نفس الشاشة فوق بعض. أهداف مختلفة بتعدي
 * عادي، وبعد النافذة نفس الهدف بيشتغل تاني (رجوع ودخول مقصود).
 * بيتركّب مرة واحدة من الـ layout الجذري وبيغطي كل router.push.
 *
 * ورجوع بوجهة احتياطية (خطوة 12): router.back من شاشة اتفتحت
 * برابط عميق/إشعار كأول شاشة (مفيش تاريخ وراها) كان بيخرج من
 * التطبيق أو يسيب فراغ. دلوقتي كل router.back بيعدّي على
 * goBackOrHome: فيه تاريخ → رجوع عادي، مفيش → استبدال بالرئيسية
 * (replace مش push عشان الشاشة العميقة ما تفضلش في التاريخ).
 * بيغطي كل الشاشات من مكان واحد، بما فيها اللي فيها رجوع تلقائي
 * (نهاية ستوري/نجاح نشر/إلغاء كاميرا) لو اتفتحت كأول شاشة.
 * ملحوظة: زر الرجوع الهاردوير/إيماءة النظام مش router.back،
 * وسلوكهم زي ما هو (خروج من أول شاشة) — برّه نطاق الخطوة دي.
 */
const WINDOW_MS = 700;
let lastKey = '';
let lastAt = 0;
let installed = false;
let originalBack: typeof router.back | null = null;

/** رجوع عادي لو فيه تاريخ، وإلا الرئيسية — وجهة احتياطية للرابط العميق. */
export function goBackOrHome(): void {
  if (router.canGoBack()) {
    (originalBack ?? router.back.bind(router))();
    return;
  }
  router.replace('/(tabs)/home');
}

export function installNavGuard(): void {
  if (installed) return;
  installed = true;
  const original = router.push.bind(router);
  router.push = ((href: Parameters<typeof router.push>[0], options?: Parameters<typeof router.push>[1]) => {
    let key: string;
    try {
      key = JSON.stringify(href);
    } catch {
      key = String(href);
    }
    const now = Date.now();
    if (key === lastKey && now - lastAt < WINDOW_MS) return;
    lastKey = key;
    lastAt = now;
    return original(href, options);
  }) as typeof router.push;
  originalBack = router.back.bind(router);
  router.back = goBackOrHome as typeof router.back;
}
