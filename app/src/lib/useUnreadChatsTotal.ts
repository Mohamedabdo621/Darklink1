import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from './supabase';
import { fetchConversations, fetchUnreadCount } from '../services/chat';
import { ROW_FETCH_TIMEOUT_MS, withTimeout } from './withTimeout';

/** مجموع الرسايل غير المقروءة في كل المحادثات — نفس العدد اللي بيظهر
 *  على كل صف في قائمة المحادثات (صف واحد لكل زوج، بنطاق هوية الفاتح
 *  الحالية)، بس متجمع عشان شارة تبويب المحادثات.
 *  بيتحدث لحظيًا: رسالة جديدة (INSERT) بترفعه، وقراية رسالة (UPDATE
 *  على read_at) بتنزّله، ومع رجوع التطبيق للواجهة. المحادثات المكتومة
 *  بتتحسب برضه — fetchUnreadCount مبيستثنيش الكتم. */
export function useUnreadChatsTotal(): number {
  const { profile: me, activeIdentityId } = useAuth();
  const [total, setTotal] = useState(0);
  const runRef = useRef(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    if (!me) return;
    const runId = ++runRef.current;
    try {
      const totalNow = await withTimeout(
        (async () => {
          const convs = await fetchConversations(me.id);
          const myScope = me.identity_mode === 'ghost' ? 'ghost' : 'public';
          // نفس تجميع قائمة المحادثات: صف واحد لكل زوج، بخيط الهوية الحالية
          const byPeer = new Map<string, typeof convs>();
          for (const c of convs) {
            const otherId =
              c.user_a === activeIdentityId || c.user_b === activeIdentityId
                ? c.user_a === activeIdentityId
                  ? c.user_b
                  : c.user_a
                : c.user_a === me.id
                  ? c.user_b
                  : c.user_a;
            const arr = byPeer.get(otherId) ?? [];
            arr.push(c);
            byPeer.set(otherId, arr);
          }
          const counts = await Promise.all(
            [...byPeer.values()].map(async (threads) => {
              // خيط الهوية الحالية أولًا؛ لو مفيش، خيط الشبح اللي أنا
              // طرف فيه (حقيقي أو شبح) — وإلا رسايل الشبح متتحسبش.
              const mine =
                threads.find((c) => c.scope === myScope) ??
                threads.find((c) => c.is_ghost);
              if (!mine) return 0;
              // القارئ هو الهوية المشاركة في الخيط ده: الشبح لو الخيط
              // شبح وأنا الطرف الشبح، وإلا معرّف ملفي الحقيقي.
              const readerId =
                mine.is_ghost &&
                (mine.user_a === activeIdentityId || mine.user_b === activeIdentityId)
                  ? activeIdentityId
                  : me.id;
              try {
                return await fetchUnreadCount(mine.id, readerId);
              } catch {
                return 0;
              }
            }),
          );
          return counts.reduce((a, b) => a + b, 0);
        })(),
        ROW_FETCH_TIMEOUT_MS,
        'unread-total',
      );
      // نتيجة قديمة (تجديد أحدث بدأ بعدها) — متطبقش
      if (runId === runRef.current) setTotal(totalNow);
    } catch {
      // فشل/مهلة — العدد القديم بيفضل زي ما هو
    }
  }, [me, activeIdentityId]);

  // دفعة رسايل ورا بعض متضربش تجديد لكل رسالة
  const refreshSoon = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void refresh(), 400);
  }, [refresh]);

  useEffect(() => {
    // أول جلب بعد الماونت — متأخر عن جسم الـ effect نفسه، لأن قاعدة
    // react-hooks بتمنع setState متزامن جوة الـ effect
    const t = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(t);
  }, [refresh]);

  useEffect(() => {
    if (!me) return;
    // اسم فريد لكل اشتراك — نفس سبب الإصلاح في قائمة المحادثات
    // وشاشة الشات: قناة بنفس الاسم ولسه مشتركة بتضرب خطأ عند إعادة الاشتراك
    const channel = supabase
      .channel(`chats-badge-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        () => refreshSoon(),
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages' },
        () => refreshSoon(),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [me, refreshSoon]);

  // رجوع التطبيق من الخلفية — العدد يتحدث حتى لو الريلتايم فاته حاجة
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    [],
  );

  return total;
}
