import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../supabase';

/** عدد طلبات المتابعة الواردة — مصدر واحد مشترك لكل الشارات
 *  (تبويب البروفايل، زر ⋮، الصف البارز في البروفايل) عشان
 *  العدّادات ما تختلفش عن بعضها. بيتحدث لحظيًا: طلب جديد بييجي
 *  معاه إشعار follow_request على جدول notifications (مفعّل
 *  realtime)، والقبول/الرفض من شاشة الطلبات بينادي التجديد،
 *  ورجوع التطبيق للواجهة بيجدّد كمان. */
let count = 0;
let ownerId: string | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

function getCount() {
  return count;
}

export async function refreshFollowRequestsCount(): Promise<void> {
  const { data, error } = await supabase.rpc('list_follow_requests');
  if (error || !Array.isArray(data)) return;
  if (data.length !== count) {
    count = data.length;
    emit();
  }
}

export function useFollowRequestsCount(): number {
  const { profile: me } = useAuth();
  const value = useSyncExternalStore(subscribe, getCount);

  useEffect(() => {
    if (!me) {
      if (count !== 0) {
        count = 0;
        emit();
      }
      ownerId = null;
      return;
    }
    // حساب اتغيّر — صفّر لحد ما العدد الحقيقي ييجي
    if (ownerId !== me.id) {
      ownerId = me.id;
      if (count !== 0) {
        count = 0;
        emit();
      }
    }
    const t = setTimeout(() => void refreshFollowRequestsCount(), 0);
    const channel = supabase
      .channel(`follow-requests-badge-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${me.id}`,
        },
        (payload) => {
          const row = payload.new as { type?: string; user_id?: string };
          if (row.type === 'follow_request' && row.user_id === me.id) {
            void refreshFollowRequestsCount();
          }
        },
      )
      .subscribe();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshFollowRequestsCount();
    });
    return () => {
      clearTimeout(t);
      supabase.removeChannel(channel);
      sub.remove();
    };
  }, [me]);

  return me ? value : 0;
}
