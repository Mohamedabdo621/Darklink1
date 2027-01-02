import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../supabase';
import {
  fetchConversations,
  fetchUnreadCountsBatch,
  onConversationRead,
} from '../../services/chat';
import { ROW_FETCH_TIMEOUT_MS, withTimeout } from '../withTimeout';

/** مجموع الرسايل غير المقروءة في كل المحادثات — نفس العدد اللي بيظهر
 *  على كل صف في قائمة المحادثات (صف واحد لكل زوج)، بس متجمع عشان
 *  شارة تبويب المحادثات.
 *  بيتحدث لحظيًا: رسالة جديدة (INSERT) بترفعه، وقراية رسالة (UPDATE
 *  على read_at) بتنزّله، ومع رجوع التطبيق للواجهة. المحادثات المكتومة
 *  بتتحسب برضه — fetchUnreadCount مبيستثنيش الكتم. */
export function useUnreadChatsTotal(): number {
  const { profile: me } = useAuth();
  const [total, setTotal] = useState(0);
  const runRef = useRef(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    if (!me) return;
    const runId = ++runRef.current;
    try {
      const totalNow = await withTimeout(
        (async () => {
          // رقم واحد من الخادم بدل جلب كل المحادثات مع كل رسالة؛
          // أي فشل يرجع للمسار القديم تحت.
          const rpc = await supabase.rpc('get_unread_total');
          if (!rpc.error && typeof rpc.data === 'number') return rpc.data;
          const convs = await fetchConversations(me.id);
          // نفس تجميع قائمة المحادثات: صف واحد لكل زوج، بأحدث شات.
          const byPeer = new Map<string, typeof convs>();
          for (const c of convs) {
            const otherId = c.user_a === me.id ? c.user_b : c.user_a;
            const arr = byPeer.get(otherId) ?? [];
            arr.push(c);
            byPeer.set(otherId, arr);
          }
          const latest = [...byPeer.values()].map((threads) =>
            threads.reduce((a, b) =>
              (a.last_message_at ?? '') >= (b.last_message_at ?? '') ? a : b,
            ),
          );
          // استعلام واحد لكل المحادثات بدل استعلامين لكل محادثة —
          // ده بيشتغل مع كل رسالة ريلتايم، فالـ N+1 كان بيضخّم الحمل.
          // الفشل بيرمي للـ catch الخارجي فيفضل المجموع القديم كله.
          const counts = await fetchUnreadCountsBatch(latest, me.id, me.id);
          return [...counts.values()].reduce((a, b) => a + b, 0);
        })(),
        ROW_FETCH_TIMEOUT_MS,
        'unread-total',
      );
      // نتيجة قديمة (تجديد أحدث بدأ بعدها) — متطبقش
      if (runId === runRef.current) setTotal(totalNow);
    } catch {
      // فشل/مهلة — العدد القديم بيفضل زي ما هو
    }
  }, [me]);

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

  // قراءة محادثة من أي مكان (فتح شات) — الشارة تنزل فورًا من غير
  // انتظار حدث ريلتايم على الرسايل (مع إيصالات مقفولة مفيش UPDATE
  // على messages أصلًا، فكانت الشارة بتفضل معلّقة)
  useEffect(() => onConversationRead(() => refreshSoon()), [refreshSoon]);

  useEffect(() => {
    if (!me) return;
    // اسم فريد لكل اشتراك — نفس سبب الإصلاح في قائمة المحادثات
    // وشاشة الشات: قناة بنفس الاسم ولسه مشتركة بتضرب خطأ عند إعادة الاشتراك
    // قناة خاصة بي وحدي (user:{id}) بدل اشتراك رسائل واسع يفك WAL
    // لكل رسالة؛ اشتراك المحادثات تحت يفضل احتياطيًا للقراءة/الأجهزة.
    void supabase.realtime.setAuth();
    const channel = supabase
      .channel(`user:${me.id}`, { config: { private: true } })
      .on('broadcast', { event: 'new_message' }, () => refreshSoon())
      // علامة قراءتي اتحركت (من جهاز تاني أو إيصالات مقفولة فمفيش
      // UPDATE على الرسايل) — الشارة تتزامن برضه
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'conversations',
          filter: `user_a=eq.${me.id}`,
        },
        () => refreshSoon(),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'conversations',
          filter: `user_b=eq.${me.id}`,
        },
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
