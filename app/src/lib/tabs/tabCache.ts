import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * كاش أولي لتبويبات التطبيق (cache-first):
 * كل تبويب بيحفظ آخر بيانات ناجحة على الجهاز، فأول فتحة بعد التشغيل
 * تعرض البيانات المحفوظة فورًا (من غير هياكل/صفحة فاضية)، وبعدها
 * التحديث بييجي في الخلفية بصمت. المفاتيح فيها معرّف المستخدم عشان
 * بيانات حساب متتسربش لحساب تاني بعد تبديل الحساب.
 *
 * ملحوظة صريحة: أول فتحة بعد التثبيت لسه بتحمّل مرة واحدة من الشبكة
 * (مفيش كاش أصلًا). والروابط الموقّعة المحفوظة صلاحيتها ساعة — لو
 * انتهت، الصورة بتقع على بديل الحرف الأول وبييجي رابط جديد مع
 * التحديث الخلفي.
 *
 * انتهاء العمر (أوفلاين): مفيش كاش بيتقبل بأي عمر — كل نوع ليه سقف
 * عمر أقصى (MAX_AGE_BY_KIND تحت)، والمنتهي بيترفض وبيتمسح عند
 * القراءة بدل ما يعرض محتوى قديم/محذوف للأبد. الفيد ٧ أيام،
 * والستوري جوه كاش الرئيسية منتهية بعد ٢٤ ساعة (المستدعي بيفلترها
 * بـ expiresAt/عمر الكاش — القاعدة دي قائمة ومش بتتغير هنا).
 *
 * سقف المفاتيح: مفاتيح tabcache: كلها مسقوفة (MAX_TAB_CACHE_KEYS)
 * وبعد كل كتابة بيتم إخلاء الأقدم لو العدد عدّى السقف — تبديل
 * حسابات كتير على نفس الجهاز ما يراكمش كاشات بلا حد. كاش رسائل
 * الشات (chatcache:) ليه سقفه الخاص في chatMessageCache.
 *
 * سباق المسح (خروج): كل الكتابات والمسح بيعدّوا على سلسلة واحدة،
 * والمسح بيرفع «جيل» الكاش وبيمنع كتابات لنفس النطاق لمدة قصيرة —
 * كتابة مؤجلة (debounce) بدأت قبل الخروج أو انطلقت أثناءه ما
 * ترجّعش كاش الحساب الخارج بعد مسحه. ملحوظة: الحماية دي بتشتغل
 * بس لو المسح عدّى من هنا (clearAccountCaches)؛
 * مسح AsyncStorage مباشرة من بره بيعدّي القفل ده.
 */

/** أقل مدة بين تحديثين من الشبكة لنفس التبويب (إلا لو تحديث مقصود). */
export const TAB_CACHE_TTL_MS = 60_000;

/** إصدار مخطط الكاش — كاش بإصدار أحدث من اللي الكود يعرفه (رجوع
 *  لنسخة أقدم) أو شكل تالف بيترفض بدل ما يكسر شاشة. غياب الإصدار
 *  = كاش قديم قبل الإصدارات، بيُقبل مرة وبيتكتب بالإصدار الجديد. */
export const TAB_CACHE_VERSION = 1;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * سقف عمر كل نوع كاش (من savedAt) — بعده القراءة بترجع null
 * والمفتاح بيتمسح:
 * - homefeed/timeline: بوستات — ٧ أيام (نفس قاعدة الفيد القائمة؛
 *   محتوى أقدم من أسبوع أوفلاين مضلّل أكتر ما هو مفيد).
 * - home: أفاتار/غير مقروء/ستوري — ٧ أيام للغلاف كله، والستوري
 *   نفسها ٢٤ ساعة بفلترة المستدعي القائمة.
 * - discover: اقتراحات حسابات — ٧ أيام.
 * - chats/profile: قائمة محادثات وبيانات بروفايل — ٣٠ يوم (هوية
 *   شبه ثابتة، والفتح الأوفلاين محتاجها أطول).
 * - chatcache (رسائل شات): ٣٠ يوم.
 * - أي نوع غير معروف: ٧ أيام افتراضيًا — مفيش عمر مفتوح.
 */
const MAX_AGE_BY_KIND: Record<string, number> = {
  homefeed: 7 * DAY_MS,
  timeline: 7 * DAY_MS,
  home: 7 * DAY_MS,
  discover: 7 * DAY_MS,
  chats: 30 * DAY_MS,
  profile: 30 * DAY_MS,
};
export const CHAT_CACHE_MAX_AGE_MS = 30 * DAY_MS;
const DEFAULT_MAX_AGE_MS = 7 * DAY_MS;

/** سقف عدد مفاتيح tabcache: على الجهاز كله (كل الحسابات) — التبويبات
 *  ~٦ لكل حساب، فده يسيب مكان لعدة حسابات ويمسح الأقدم بعدها. */
export const MAX_TAB_CACHE_KEYS = 24;

/** مدة منع الكتابة لنطاق اتمسح لسه (خروج): كتابة مؤجلة انطلقت
 *  أثناء/بعد المسح مباشرة ما ترجّعش الكاش. الكاش تحسين سرعة بس،
 *  فإسقاط كتابة في النافذة دي آمن دايمًا. */
const CLEAR_SUPPRESS_MS = 5_000;

export type TabCacheEntry<T> = { data: T; savedAt: number; v?: number };

function maxAgeForKey(key: string): number {
  if (key.startsWith('chatcache:')) return CHAT_CACHE_MAX_AGE_MS;
  // tabcache:<kind>:<accountId>
  const kind = key.split(':')[1];
  return (kind && MAX_AGE_BY_KIND[kind]) || DEFAULT_MAX_AGE_MS;
}

// ---------- سلسلة تعديل واحدة + جيل/منع بعد المسح ----------

/** كل كتابة/مسح بيعدّوا هنا بالترتيب: كتابة بدأت قبل مسح بتخلص
 *  قبله (والمسح يشيلها)، وكتابة بعد المسح بتشوف الحالة الجديدة. */
let mutateChain: Promise<unknown> = Promise.resolve();
function enqueueMutation<T>(fn: () => Promise<T>): Promise<T> {
  const run = mutateChain.then(fn);
  mutateChain = run.catch(() => {});
  return run;
}

/** جيل الكاش — بيزيد مع كل مسح. كتابة اتطلبت قبل مسح ولسه ما
 *  اتنفذتش في السلسلة بتتسقط بدل ما ترجّع الممسوح. */
let cacheGeneration = 0;

/** نطاقات اتمسحت لسه وممنوع الكتابة فيها مؤقتًا (كتابة مؤجلة
 *  انطلقت بعد طلب المسح نفسه — الجيل وحده ما يميزهاش). */
const suppressed: { test: (key: string) => boolean; until: number }[] = [];

function isSuppressed(key: string): boolean {
  const now = Date.now();
  for (let i = suppressed.length - 1; i >= 0; i--) {
    if (suppressed[i].until <= now) suppressed.splice(i, 1);
  }
  return suppressed.some((s) => s.test(key));
}

function suppress(test: (key: string) => boolean): void {
  suppressed.push({ test, until: Date.now() + CLEAR_SUPPRESS_MS });
}

export async function readTabCache<T>(
  key: string,
  opts?: { maxAgeMs?: number },
): Promise<TabCacheEntry<T> | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TabCacheEntry<T>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.savedAt !== 'number' || !Number.isFinite(parsed.savedAt)) return null;
    if (!('data' in parsed) || parsed.data === undefined) return null;
    if (parsed.v !== undefined && (typeof parsed.v !== 'number' || parsed.v > TAB_CACHE_VERSION)) {
      return null;
    }
    const maxAge = opts?.maxAgeMs ?? maxAgeForKey(key);
    const age = Date.now() - parsed.savedAt;
    // منتهي العمر — أو savedAt في المستقبل بفرق كبير (ساعة جهاز
    // اتلخبطت) فعمره الحقيقي مجهول: ارفض وامسح، بس ما تمسحش نسخة
    // أحدث اتكتبت بعد القراءة دي (فحص savedAt جوه سلسلة التعديل).
    if (age > maxAge || age < -DAY_MS) {
      const staleSavedAt = parsed.savedAt;
      void enqueueMutation(async () => {
        try {
          const cur = await AsyncStorage.getItem(key);
          if (!cur) return;
          const curParsed = JSON.parse(cur) as TabCacheEntry<unknown>;
          if (curParsed?.savedAt === staleSavedAt) {
            await AsyncStorage.removeItem(key);
          }
        } catch {
          // الكاش تحسين سرعة بس — فشله مبيوقفش أي حاجة
        }
      });
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * البيانات دي فاضية فعليًا؟ (قائمة فاضية، أو كائن كل قيمه فاضية/صفر/null)
 * الفراغ هنا مش نجاح مؤكد: خدمات كتير بترجع [] عند فشل الشبكة/الجلسة،
 * فالفراغ مينفعش يمسح معروضًا أو محفوظًا غير فارغ ولا يختم طزاجة.
 */
export function isEmptyTabCacheData(data: unknown): boolean {
  if (data === null || data === undefined || data === '' || data === 0) return true;
  if (Array.isArray(data)) return data.length === 0;
  if (typeof data === 'object') {
    const values = Object.values(data as Record<string, unknown>);
    return values.length === 0 || values.every((v) => isEmptyTabCacheData(v));
  }
  return false;
}

/**
 * إخلاء الأقدم لو مفاتيح بادئة معينة عدّت سقفها. بيقرأ savedAt لكل
 * مفتاح (غير القابل للقراءة = الأقدم)، وبيعاود الفحص قبل المسح
 * عشان مفتاح اتكتب من جديد أثناء الإخلاء ما يتمسحش وهو طازج.
 * keepKey (المفتاح لسه مكتوب) ما بيتمسحش أبدًا.
 */
export async function pruneCacheKeys(
  prefix: string,
  maxKeys: number,
  keepKey?: string,
): Promise<void> {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) =>
      k.startsWith(prefix),
    );
    if (keys.length <= maxKeys) return;
    const pairs = await AsyncStorage.multiGet(keys);
    const stamped = pairs.map(([k, raw]) => {
      let savedAt = 0;
      try {
        const p = raw ? (JSON.parse(raw) as TabCacheEntry<unknown>) : null;
        if (typeof p?.savedAt === 'number' && Number.isFinite(p.savedAt)) {
          savedAt = p.savedAt;
        }
      } catch {
        savedAt = 0;
      }
      return { k, savedAt };
    });
    stamped.sort((a, b) => a.savedAt - b.savedAt);
    const excess = stamped
      .slice(0, keys.length - maxKeys)
      .filter((e) => e.k !== keepKey);
    if (!excess.length) return;
    await enqueueMutation(async () => {
      for (const e of excess) {
        try {
          const cur = await AsyncStorage.getItem(e.k);
          if (!cur) continue;
          const p = JSON.parse(cur) as TabCacheEntry<unknown>;
          // اتكتب من جديد بعد فحص الإخلاء — سيبه، الإخلاء الجاي يقرر
          if (typeof p?.savedAt === 'number' && p.savedAt > e.savedAt) continue;
          await AsyncStorage.removeItem(e.k);
        } catch {
          // تجاهل — الإخلاء تحسين مساحة بس
        }
      }
    });
  } catch {
    // الكاش تحسين سرعة بس — فشله مبيوقفش أي حاجة
  }
}

/**
 * كتابة الكاش — على نجاح مؤكد بس:
 * نتيجة فاضية لا تُكتب ولا تختم savedAt افتراضيًا، فالمحفوظ القديم
 * وطزاجته يفضلوا زي ما هما والمحاولة الجاية متتخنقش. الاستثناء
 * allowEmpty: المتصل بيأكد إن الفراغ نجاح مؤكد (تحميل اكتمل بلا
 * خطأ، أو حذف آخر محادثة بفعل المستخدم بعد نجاح الخادم) — ده لازم
 * يتسجل وإلا المحذوف/المنتهي يرجع من الكاش.
 * بترجع true لو اتكتبت فعلًا.
 */
export async function writeTabCache(
  key: string,
  data: unknown,
  opts?: { allowEmpty?: boolean },
): Promise<boolean> {
  if (!opts?.allowEmpty && isEmptyTabCacheData(data)) return false;
  const generationAtCall = cacheGeneration;
  const written = await enqueueMutation(async () => {
    // مسح حصل بعد طلب الكتابة (خروج) أو النطاق لسه في نافذة منع
    // ما بعد المسح — اسقط الكتابة بدل إرجاع كاش اتمسح قصدًا
    if (generationAtCall !== cacheGeneration || isSuppressed(key)) return false;
    try {
      await AsyncStorage.setItem(key, JSON.stringify({ data, savedAt: Date.now(), v: TAB_CACHE_VERSION }));
      return true;
    } catch {
      // الكاش تحسين سرعة بس — فشله مبيوقفش أي حاجة
      return false;
    }
  });
  if (written && key.startsWith('tabcache:')) {
    void pruneCacheKeys('tabcache:', MAX_TAB_CACHE_KEYS, key);
  }
  return written;
}

/** الكاش المحفوظ لسه طازج؟ (بيتستخدم لخنق إعادة الجلب من الشبكة) */
export function isCacheFresh(savedAt: number | null, ttlMs = TAB_CACHE_TTL_MS): boolean {
  return savedAt !== null && Date.now() - savedAt < ttlMs;
}

/**
 * مسح كاشات حساب واحد عند الخروج: رسائل شاته (chatcache:<id>:)
 * وكاشات تبويباته (tabcache:<kind>:<id>) — بنفس حماية الجيل/المنع،
 * وكاشات حسابات تانية على الجهاز ما بتتمسش. من غير معرّف معروف
 * بنمسح الكل: الخروج أهم من الاحتفاظ.
 * ده البديل الآمن عن مسح AsyncStorage مباشرة من بره الملف ده.
 */
export async function clearAccountCaches(accountId: string | null): Promise<void> {
  cacheGeneration++;
  const isAccountKey = (k: string): boolean =>
    accountId
      ? k.startsWith(`chatcache:${accountId}:`) ||
        (k.startsWith('tabcache:') && k.endsWith(`:${accountId}`))
      : k.startsWith('chatcache:') || k.startsWith('tabcache:');
  suppress(isAccountKey);
  await enqueueMutation(async () => {
    try {
      const keys = await AsyncStorage.getAllKeys();
      const hit = keys.filter(isAccountKey);
      if (hit.length) await AsyncStorage.multiRemove(hit);
    } catch {
      // الكاش تحسين سرعة بس — فشله مبيوقفش أي حاجة
    }
  });
}
