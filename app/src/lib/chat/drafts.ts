// DARKLINK — مسودات الرسائل (v1.6.0)
// النص اللي بتكتبه في شات وبتطلع من غير ما تبعته بيفضل محفوظ محليًا،
// ولو فتحت الشات تاني بيرجع زي ما هو. الإرسال بيمسح المسودة.
//
// عزل الحساب: المفتاح فيه معرّف الحساب + المحادثة، فحساب تاني على
// نفس الموبايل ما يشوفش مسودة غيره أبدًا. من غير معرّف حساب مفيش
// حفظ ولا قراءة. المفاتيح القديمة بلا حساب بتتمسح عند أول لمس ليها
// (كانت ممكن تتسرب لحساب تاني، فما بتتورثش).
//
// سباق المسح (خروج): كل عمليات المسودات بتعدّي على سلسلة واحدة
// بالترتيب، ومسح الخروج (clearAllDraftsForAccount) بيرفع «جيل»
// المسودات وبيمنع حفظ حسابه لمدة قصيرة — حفظ مؤجل (blur/unmount)
// بدأ قبل الخروج أو انطلق أثناءه ما يرجّعش مسودة اتمسحت قصدًا.
// ملحوظة: الحماية دي بتشتغل بس لو مسح الخروج عدّى من هنا؛ مسح
// مفاتيح darklink:draft:* من AsyncStorage مباشرة بيعدّي القفل.
//
// سقف العدد: مسودات كل حساب مسقوفة (MAX_DRAFTS_PER_ACCOUNT) وبعد
// كل حفظ بيُخلى الأقدم لو العدد عدّاه. عشان الإخلاء يعرف الأقدم،
// القيمة المحفوظة بقت JSON {t, at} — والقراءة لسه بتفهم النص
// الخام القديم (بيتعامل كأقدم حاجة عند الإخلاء).
import AsyncStorage from '@react-native-async-storage/async-storage';

const PREFIX = 'darklink:draft:';
const key = (accountId: string, conversationId: string) =>
  `${PREFIX}${accountId}:${conversationId}`;
const legacyKey = (conversationId: string) => `${PREFIX}${conversationId}`;

/** سقف مسودات كل حساب — الأقدم (بوقت الحفظ) بيُخلى بعد الحفظ. */
export const MAX_DRAFTS_PER_ACCOUNT = 50;

/** مدة منع الحفظ لحساب اتمسحت مسوداته لسه (خروج): حفظ مؤجل انطلق
 *  بعد طلب المسح نفسه ما يرجّعش المسودة. إسقاط مسودة في النافذة
 *  دي أهون من إرجاع مسودة حساب خرج على جهاز ممكن يدخله غيره. */
const CLEAR_SUPPRESS_MS = 5_000;

type StoredDraft = { __darklinkDraft: 1; t: string; at: number };

function parseStored(raw: string | null): StoredDraft | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<StoredDraft>;
    if (
      p &&
      p.__darklinkDraft === 1 &&
      typeof p.t === 'string' &&
      typeof p.at === 'number'
    ) {
      return { __darklinkDraft: 1, t: p.t, at: p.at };
    }
  } catch {
    // مش JSON — نص خام من قبل صيغة {t, at}
  }
  return { __darklinkDraft: 1, t: raw, at: 0 };
}

// ---------- سلسلة عمليات واحدة + جيل/منع بعد المسح ----------

let opChain: Promise<unknown> = Promise.resolve();
function enqueueOp<T>(fn: () => Promise<T>): Promise<T> {
  const run = opChain.then(fn);
  opChain = run.catch(() => {});
  return run;
}

/** جيل المسودات لكل حساب (+ جيل عام لمسح بلا معرّف) — بيزيد مع
 *  مسح خروج الحساب. حفظ اتطلب قبل المسح ولسه ما اتنفذش في
 *  السلسلة بيتسقط بدل ما يرجّع الممسوح، وحفظ حساب تاني ما يتأثرش. */
const draftsGenerationByAccount = new Map<string, number>();
let draftsGenerationAll = 0;
const generationOf = (accountId: string): string =>
  `${draftsGenerationAll}:${draftsGenerationByAccount.get(accountId) ?? 0}`;

/** حسابات اتمسحت مسوداتها لسه وممنوع الحفظ ليها مؤقتًا
 *  (null = كل الحسابات، لما الخروج من غير معرّف معروف). */
const suppressedUntil = new Map<string | null, number>();

function isSuppressed(accountId: string): boolean {
  const now = Date.now();
  for (const [k, until] of suppressedUntil) {
    if (until <= now) suppressedUntil.delete(k);
  }
  return suppressedUntil.has(accountId) || suppressedUntil.has(null);
}

/** إخلاء الأقدم لو مسودات الحساب عدّت السقف — بيتنادى جوه السلسلة
 *  بعد الحفظ، والمفتاح لسه محفوظ ما بيتمسحش أبدًا. */
async function pruneDrafts(accountId: string, keepKey: string): Promise<void> {
  const prefix = `${PREFIX}${accountId}:`;
  const keys = (await AsyncStorage.getAllKeys()).filter((k) =>
    k.startsWith(prefix),
  );
  if (keys.length <= MAX_DRAFTS_PER_ACCOUNT) return;
  const pairs = await AsyncStorage.multiGet(keys);
  const stamped = pairs
    .map(([k, raw]) => ({ k, at: parseStored(raw)?.at ?? 0 }))
    .sort((a, b) => a.at - b.at);
  const excess = stamped
    .slice(0, keys.length - MAX_DRAFTS_PER_ACCOUNT)
    .filter((e) => e.k !== keepKey)
    .map((e) => e.k);
  if (excess.length) await AsyncStorage.multiRemove(excess);
}

export async function loadDraft(
  accountId: string,
  conversationId: string,
): Promise<string> {
  if (!accountId) return '';
  return enqueueOp(async () => {
    try {
      void AsyncStorage.removeItem(legacyKey(conversationId)).catch(() => {});
      const raw = await AsyncStorage.getItem(key(accountId, conversationId));
      return parseStored(raw)?.t ?? '';
    } catch {
      return '';
    }
  });
}

/**
 * كل مسودات محادثات حساب واحد دفعة واحدة (معاينة «مسودة: …» في
 * قائمة المحادثات) — خريطة conversationId → نص. خانات غير الشات
 * (تعليق بوست/كومبوزر) بتتستبعد: مفتاحها مش UUID محادثة.
 * بتعدّي على نفس سلسلة العمليات، فقراءة بعد حفظ خروج الشات
 * بتشوف الحفظ اللي اتطلب قبلها دايمًا.
 */
export async function loadAllChatDrafts(
  accountId: string,
): Promise<Record<string, string>> {
  if (!accountId) return {};
  return enqueueOp(async () => {
    try {
      const prefix = `${PREFIX}${accountId}:`;
      const keys = (await AsyncStorage.getAllKeys()).filter((k) => {
        if (!k.startsWith(prefix)) return false;
        const slot = k.slice(prefix.length);
        return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slot);
      });
      if (!keys.length) return {};
      const pairs = await AsyncStorage.multiGet(keys);
      const out: Record<string, string> = {};
      for (const [k, raw] of pairs) {
        const text = parseStored(raw)?.t ?? '';
        if (text.trim()) out[k.slice(prefix.length)] = text;
      }
      return out;
    } catch {
      return {};
    }
  });
}

export async function saveDraft(
  accountId: string,
  conversationId: string,
  text: string,
): Promise<void> {
  if (!accountId) return;
  const generationAtCall = generationOf(accountId);
  await enqueueOp(async () => {
    // مسح خروج حصل بعد طلب الحفظ، أو الحساب لسه في نافذة منع ما
    // بعد المسح — اسقط الحفظ بدل إرجاع مسودة اتمسحت قصدًا
    if (generationAtCall !== generationOf(accountId) || isSuppressed(accountId)) {
      return;
    }
    try {
      const k = key(accountId, conversationId);
      if (!text) {
        await AsyncStorage.removeItem(k);
      } else {
        const stored: StoredDraft = { __darklinkDraft: 1, t: text, at: Date.now() };
        await AsyncStorage.setItem(k, JSON.stringify(stored));
        await pruneDrafts(accountId, k);
      }
    } catch {
      // تجاهل — المسودة رفاهية مش أساسية
    }
  });
}

export async function clearDraft(
  accountId: string,
  conversationId: string,
): Promise<void> {
  if (!accountId) return;
  await enqueueOp(async () => {
    try {
      await AsyncStorage.removeItem(key(accountId, conversationId));
    } catch {
      // تجاهل
    }
  });
}

/**
 * مسح مسودات حساب واحد عند الخروج (والمسودات القديمة بلا حساب
 * دايمًا — كانت قابلة للتسرب). من غير معرّف معروف بنمسح الكل:
 * الخروج أهم من الاحتفاظ. بيعدّي على نفس سلسلة العمليات ويرفع
 * الجيل ويمنع حفظ الحساب مؤقتًا، فحفظ مؤجل ما يرجّعش الممسوح.
 * ده البديل الآمن عن مسح مفاتيح المسودات من بره الملف ده.
 */
export async function clearAllDraftsForAccount(
  accountId: string | null,
): Promise<void> {
  if (accountId) {
    draftsGenerationByAccount.set(
      accountId,
      (draftsGenerationByAccount.get(accountId) ?? 0) + 1,
    );
  } else {
    draftsGenerationAll++;
  }
  suppressedUntil.set(accountId, Date.now() + CLEAR_SUPPRESS_MS);
  await enqueueOp(async () => {
    try {
      const keys = await AsyncStorage.getAllKeys();
      const hit = keys.filter((k) => {
        if (!k.startsWith(PREFIX)) return false;
        if (!accountId) return true;
        const rest = k.slice(PREFIX.length);
        // قديمة بلا حساب (جزء واحد) أو بتاعة الحساب الخارج
        return !rest.includes(':') || rest.startsWith(`${accountId}:`);
      });
      if (hit.length) await AsyncStorage.multiRemove(hit);
    } catch {
      // تجاهل — المفاتيح معزولة بالحساب أصلًا
    }
  });
}
