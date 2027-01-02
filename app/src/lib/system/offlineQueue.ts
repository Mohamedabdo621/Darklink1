// DARKLINK — طابور أفعال اجتماعية أوفلاين (لايك/حفظ/إعادة نشر/
// متابعة/تصويت). طابور رسائل الشات موجود لوحده ومش بيتلّمس هنا.
//
// - دائم على الجهاز (MMKV، وAsyncStorage احتياطي) وخاص بالحساب:
//   أفعال حساب ما تتبعتش من حساب تاني، وبتتمسح عند الخروج.
// - بيخزّن الحالة النهائية المطلوبة ويدمج الضغطات المتكررة،
//   فالرجوع للحالة الأصلية أوفلاين = مفيش طلب للسيرفر أصلًا.
// - الإرسال تسلسلي وبمهلة بين المحاولات (backoff) عشان رجوع
//   النت عند ناس كتير ما يضربش السيرفر مرة واحدة.
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { getFastString, setFastString } from '../fastStorage';
import { supabase } from '../supabase';
import {
  coalesceAction,
  parseOfflineQueue,
  serializeOfflineQueue,
  type OfflineAction,
  type SocialActionKind,
} from './offlineQueueCore';

const STORAGE_KEY = 'darklink-offline-actions-v1';

let cache: OfflineAction[] | null = null;
let flushing = false;
let started = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

async function load(): Promise<OfflineAction[]> {
  if (cache) return cache;
  let raw = getFastString(STORAGE_KEY);
  if (raw === null) {
    try {
      raw = await AsyncStorage.getItem(STORAGE_KEY);
    } catch {
      raw = null;
    }
  }
  cache = parseOfflineQueue(raw);
  return cache;
}

async function save(queue: OfflineAction[]): Promise<void> {
  cache = queue;
  const raw = serializeOfflineQueue(queue);
  if (!setFastString(STORAGE_KEY, raw)) {
    try {
      await AsyncStorage.setItem(STORAGE_KEY, raw);
    } catch {
      // التخزين فشل — الطابور في الذاكرة للجلسة دي على الأقل
    }
  }
}

async function currentAccountId(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user.id ?? null;
  } catch {
    return null;
  }
}

/** هل إحنا أوفلاين فعلًا؟ الشك = أونلاين (نحاول الطلب العادي) */
export async function isOfflineNow(): Promise<boolean> {
  try {
    const s = await NetInfo.fetch();
    return s.isConnected === false || s.isInternetReachable === false;
  } catch {
    return false;
  }
}

function scheduleRetry(tries: number): void {
  if (retryTimer) return;
  // 5ث، 10ث، 20ث… بسقف دقيقتين + عشوائية بسيطة ضد التزامن
  const delay = Math.min(120_000, 5_000 * 2 ** Math.min(tries, 5));
  retryTimer = setTimeout(
    () => {
      retryTimer = null;
      void flushOfflineQueue();
    },
    delay + Math.floor(Math.random() * 2_000),
  );
}

const RPC_BY_KIND: Record<
  Exclude<SocialActionKind, 'vote'>,
  { rpc: string; param: string }
> = {
  like: { rpc: 'toggle_post_like', param: 'p_post' },
  save: { rpc: 'toggle_save_post', param: 'p_post' },
  repost: { rpc: 'toggle_repost', param: 'p_post' },
  follow: { rpc: 'toggle_follow', param: 'p_user' },
};

async function sendAction(a: OfflineAction): Promise<'done' | 'retry' | 'drop'> {
  try {
    if (a.kind === 'vote') {
      const { data, error } = await supabase.rpc('vote_poll', {
        p_post: a.target,
        p_option: a.desired as number,
      });
      if (error) return isNetworkError(error.message) ? 'retry' : 'drop';
      return (data as { ok?: boolean } | null)?.ok ? 'done' : 'drop';
    }
    const { rpc, param } = RPC_BY_KIND[a.kind];
    const { error } = await supabase.rpc(rpc, { [param]: a.target });
    if (error) return isNetworkError(error.message) ? 'retry' : 'drop';
    // التبديل وصل مرة واحدة للحالة المطلوبة. لو حالة السيرفر
    // اتغيّرت من جهاز تاني في النص، بنقبل حالة السيرفر بدل
    // ما نبدّل رايح جاي في حلقة.
    return 'done';
  } catch (e) {
    return isNetworkError(e instanceof Error ? e.message : '') ? 'retry' : 'drop';
  }
}

export function isNetworkError(message: string): boolean {
  return /network|fetch|timeout|timed out|connection|offline|abort/i.test(message);
}

/**
 * تسجيل فعل أوفلاين. بيرجع true لو اتخزّن (الواجهة تفضل متفائلة)،
 * وfalse لو مفيش حساب مسجّل (الواجهة ترجع للحالة الأصلية).
 */
export async function enqueueSocialAction(
  kind: SocialActionKind,
  target: string,
  desired: boolean | number,
  baseline: boolean | number | null,
): Promise<boolean> {
  const accountId = await currentAccountId();
  if (!accountId) return false;
  const queue = await load();
  await save(
    coalesceAction(queue, {
      kind,
      target,
      desired,
      baseline,
      accountId,
      at: Date.now(),
      tries: 0,
    }),
  );
  startOfflineQueue();
  return true;
}

/** إرسال الطابور تسلسليًا — أفعال الحساب الحالي بس */
export async function flushOfflineQueue(): Promise<void> {
  if (flushing) return;
  flushing = true;
  try {
    const accountId = await currentAccountId();
    if (!accountId) return;
    if (await isOfflineNow()) return;
    let queue = await load();
    // أفعال حسابات تانية (تبديل حساب من غير خروج نظيف) بتترمي
    if (queue.some((a) => a.accountId !== accountId)) {
      queue = queue.filter((a) => a.accountId === accountId);
      await save(queue);
    }
    while (queue.length > 0) {
      const head = queue[0];
      const result = await sendAction(head);
      if (result === 'retry') {
        const bumped = { ...head, tries: head.tries + 1 };
        queue = [bumped, ...queue.slice(1)];
        await save(queue);
        scheduleRetry(bumped.tries);
        return;
      }
      queue = queue.slice(1);
      await save(queue);
    }
  } finally {
    flushing = false;
  }
}

/** مسح أفعال حساب عند الخروج — ما تتسربش للحساب اللي بعده */
export async function clearOfflineQueueForAccount(
  accountId: string | null,
): Promise<void> {
  if (!accountId) return;
  const queue = await load();
  if (queue.some((a) => a.accountId === accountId)) {
    await save(queue.filter((a) => a.accountId !== accountId));
  }
}

/** تشغيل المستمع مرة واحدة: إرسال عند رجوع النت وعند الفتح */
export function startOfflineQueue(): void {
  if (started) return;
  started = true;
  try {
    NetInfo.addEventListener((state) => {
      if (state.isConnected && state.isInternetReachable !== false) {
        void flushOfflineQueue();
      }
    });
  } catch {
    // NetInfo غير متاح — إعادة المحاولة المجدولة لسه شغالة
  }
  void flushOfflineQueue();
}
