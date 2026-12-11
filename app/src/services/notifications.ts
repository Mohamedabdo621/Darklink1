import { supabase } from '../lib/supabase';
import type { AppNotification } from '../lib/types';

/** الإشعارات بتنتهي بعد 3 أيام — القايمة والشارة بيخفوا القديم،
 *  والتنضيف الفعلي من الداتابيز بيتم أسبوعيًا (weekly-backup.py)
 *  عشان RLS مش بيسمح للمستخدم يمسح صوفوه بنفسه. */
export const NOTIFICATION_RETENTION_DAYS = 3;

function retentionCutoffISO(): string {
  return new Date(
    Date.now() - NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
}

export async function fetchNotifications(userId: string): Promise<AppNotification[]> {
  const { data } = await supabase
    .from('notifications')
    .select('*')
    .eq('user_id', userId)
    .gte('created_at', retentionCutoffISO())
    .order('created_at', { ascending: false })
    .limit(60);
  return (data ?? []) as AppNotification[];
}

export async function fetchUnreadNotifications(userId: string): Promise<number> {
  const { count } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('is_read', false)
    .gte('created_at', retentionCutoffISO());
  return count ?? 0;
}

export async function markAllNotificationsRead(userId: string): Promise<void> {
  await supabase
    .from('notifications')
    .update({ is_read: true })
    .eq('user_id', userId)
    .eq('is_read', false);
}

/** تعليم إشعار واحد كمقروء عند فتحه (البند 67 — القسم الرابع):
 *  مغادرة الشاشة مبتعلّمش الكل كمقروء بصمت. */
export async function markNotificationRead(id: string): Promise<void> {
  await supabase.from('notifications').update({ is_read: true }).eq('id', id);
}
