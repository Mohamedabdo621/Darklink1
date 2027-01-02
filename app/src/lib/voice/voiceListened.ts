import { useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * الفويسات اللي سمعتها أنا على الجهاز ده — علامة المايك الزرقاء
 * عند الطرف المستلم فورًا (زي واتساب)، ومعزولة بالحساب. دي
 * الإشارة المحلية بس؛ الإشارة الخادمية played_at بتتزامن منها
 * (markVoicePlayed) فالمايك يزرق عند المرسل كمان، ولو المزامنة
 * فشلت العلامة المحلية دي هي اللي بتعيد المحاولة عند فتح الشات.
 */
const MAX_KEPT = 2000;
const cache = new Map<string, Set<string>>();
const loaded = new Set<string>();
const listeners = new Set<() => void>();

function key(accountId: string) {
  return `darklink:voice-listened:${accountId}`;
}
function emit() {
  listeners.forEach((l) => l());
}
function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

async function ensureLoaded(accountId: string) {
  if (loaded.has(accountId)) return;
  loaded.add(accountId);
  try {
    const raw = await AsyncStorage.getItem(key(accountId));
    const ids: unknown = raw ? JSON.parse(raw) : [];
    const set = cache.get(accountId) ?? new Set<string>();
    if (Array.isArray(ids)) {
      ids.forEach((id) => {
        if (typeof id === 'string') set.add(id);
      });
    }
    cache.set(accountId, set);
    emit();
  } catch {
    // فشل قراءة محلية — العلامة تفضل رمادية، من غير أي تنبيه
  }
}

export function markVoiceListened(accountId: string | null, messageId: string) {
  if (!accountId) return;
  const set = cache.get(accountId) ?? new Set<string>();
  if (set.has(messageId)) return;
  set.add(messageId);
  if (set.size > MAX_KEPT) {
    // شيل الأقدم (ترتيب الإدخال) عشان التخزين ما يكبرش بلا حد
    const excess = set.size - MAX_KEPT;
    let i = 0;
    for (const id of set) {
      if (i++ >= excess) break;
      set.delete(id);
    }
  }
  cache.set(accountId, set);
  emit();
  void AsyncStorage.setItem(key(accountId), JSON.stringify([...set])).catch(
    () => {},
  );
}

export function useVoiceListened(
  accountId: string | null,
  messageId: string,
): boolean {
  useEffect(() => {
    if (accountId) void ensureLoaded(accountId);
  }, [accountId]);
  return useSyncExternalStore(subscribe, () =>
    accountId ? (cache.get(accountId)?.has(messageId) ?? false) : false,
  );
}
