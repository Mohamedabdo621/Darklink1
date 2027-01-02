import { supabase } from '../lib/supabase';
import type { PostReportRow } from '../lib/types';
import { sortReportQueue } from '../lib/reportQueue';

export { reportQueueScore, sortReportQueue } from '../lib/reportQueue';

// ---------------- لوحة الإدارة (كل الدوال محمية خادميًا بـ is_admin) --------
// (أقسام المحفظة/الهدايا/الدفع/البرومو/الدعوات/المسابقة اتشالت
// 2026-12-06 مع إزالة المحفظة والهدايا؛ RPCs بتاعتها اتحذفت.)

export interface AdminStats {
  users_total: number;
  users_today: number;
  open_reports: number;
}

export async function fetchAdminStats(): Promise<AdminStats | null> {
  const { data, error } = await supabase.rpc('admin_stats');
  if (error) throw error;
  if (!data) return null;
  return data as AdminStats;
}

export interface AdminUser {
  id: string;
  shown_name: string;
  email: string;
  is_suspended: boolean;
  created_at: string;
}

export async function searchAdminUsers(q: string): Promise<AdminUser[]> {
  const { data, error } = await supabase.rpc('admin_search_users', { q });
  if (error) throw error;
  if (!data) return [];
  return data as AdminUser[];
}

export async function setSuspended(
  userId: string,
  suspended: boolean,
  reason?: string | null,
  expiresAt?: string | null,
): Promise<boolean> {
  const { error } = await supabase.rpc('admin_set_suspended', {
    p_user: userId,
    p_suspended: suspended,
    p_reason: suspended ? (reason ?? null) : null,
    p_expires_at: suspended ? (expiresAt ?? null) : null,
  });
  return !error;
}

export interface AdminTicket {
  id: string;
  user_id: string;
  category: string;
  body: string;
  status: string;
  admin_reply: string | null;
  created_at: string;
  updated_at: string;
}

export async function fetchAdminTickets(
  status?: 'open' | 'answered' | 'closed',
): Promise<AdminTicket[]> {
  const { data, error } = await supabase.rpc('admin_list_tickets', {
    p_status: status ?? null,
    p_limit: 50,
  });
  if (error) throw error;
  if (!data) return [];
  return data as AdminTicket[];
}

export async function replyAdminTicket(
  ticketId: string,
  reply: string,
): Promise<boolean> {
  const { error } = await supabase.rpc('admin_reply_ticket', {
    p_ticket: ticketId,
    p_reply: reply,
  });
  return !error;
}

export interface AdminAction {
  id: string;
  admin_id: string;
  target_user_id: string | null;
  action: string;
  reason: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

export async function fetchAdminActions(): Promise<AdminAction[]> {
  const { data, error } = await supabase.rpc('admin_list_actions', {
    p_limit: 50,
  });
  if (error) throw error;
  if (!data) return [];
  return data as AdminAction[];
}

export interface AdminReport {
  id: string;
  reporter_id: string;
  reported_user_id: string | null;
  message_id: string | null;
  reason: string;
  status: string;
  priority: 'low' | 'normal' | 'high';
  created_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  open_against_user: number;
}

export type ReportStatusFilter = 'open' | 'reviewed' | 'actioned' | 'all';

export async function fetchAdminReports(
  status: ReportStatusFilter = 'open',
): Promise<AdminReport[]> {
  const { data, error } = await supabase.rpc('admin_list_reports', {
    p_status: status === 'all' ? null : status,
    p_limit: 100,
  });
  if (error) throw error;
  if (!data) return [];
  return sortReportQueue(data as AdminReport[]);
}

export async function setReportStatus(
  reportId: string,
  status: 'open' | 'reviewed' | 'actioned',
): Promise<boolean> {
  const { error } = await supabase.rpc('admin_set_report_status', {
    p_report: reportId,
    p_status: status,
  });
  return !error;
}

export async function fetchAdminConfig(): Promise<Record<string, string>> {
  const { data, error } = await supabase.rpc('admin_get_config');
  if (error) throw error;
  if (!data) return {};
  return data as Record<string, string>;
}

export async function setAdminConfig(key: string, value: string): Promise<boolean> {
  const { error } = await supabase.rpc('admin_set_config', {
    p_key: key,
    p_value: value,
  });
  return !error;
}

/** بلاغات البوستات (للأدمن) */
export async function fetchAdminPostReports(): Promise<PostReportRow[]> {
  const { data, error } = await supabase.rpc('admin_list_post_reports', {
    p_limit: 50,
  });
  if (error) throw error;
  if (!data) return [];
  return data as PostReportRow[];
}

/** قفل بلاغات بوست بالمراجعة — بتختفي من الطابور */
export async function reviewAdminPostReports(postId: string): Promise<boolean> {
  const { error } = await supabase.rpc('admin_review_post_reports', {
    p_post: postId,
  });
  return !error;
}

/** إحصاءات Nova AI (للمشرف فقط — عبر RPC آمن) */
export interface AdminAiStats {
  total_messages: number;
  today_messages: number;
  users_count: number;
  conversations_count: number;
  errors_today: number;
  providers_today: { provider: string; requests: number; tokens: number }[];
}
export async function fetchAdminAiStats(): Promise<AdminAiStats | null> {
  const { data, error } = await supabase.rpc('admin_ai_stats');
  if (error) throw error;
  if (!data) return null;
  return data as AdminAiStats;
}

/** قاعدة معرفة الذكاء الاصطناعي (للمشرف فقط) */
export interface AiKbRow {
  id: string;
  topic: string;
  question: string;
  answer: string;
  keywords: string;
  lang: string;
  is_active: boolean;
  updated_at: string;
}
export async function fetchAdminAiKb(): Promise<AiKbRow[]> {
  const { data, error } = await supabase.rpc('admin_ai_kb_list');
  if (error) throw error;
  if (!data) return [];
  return data as AiKbRow[];
}
export async function upsertAdminAiKb(row: Omit<AiKbRow, 'updated_at'>): Promise<boolean> {
  const { error } = await supabase.rpc('admin_ai_kb_upsert', {
    p_id: row.id || null,
    p_topic: row.topic,
    p_question: row.question,
    p_answer: row.answer,
    p_keywords: row.keywords,
    p_lang: row.lang,
    p_is_active: row.is_active,
  });
  return !error;
}
export async function deleteAdminAiKb(id: string): Promise<boolean> {
  const { error } = await supabase.rpc('admin_ai_kb_delete', { p_id: id });
  return !error;
}
