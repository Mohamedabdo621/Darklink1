import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useTranslation } from 'react-i18next';
import Ionicons from '@expo/vector-icons/Ionicons';
import { GlowCard, NeonButton, RetryState, Screen } from '../components/ui';
import { GlassIconChip, type GlassIconName } from '../components/GlassIconButton';
import { useAuth } from '../contexts/AuthContext';
import { appAlert, appPrompt } from '../lib/dialog';
import { formatTimeAr } from '../lib/format';
import {
  deleteAdminAiKb,
  fetchAdminActions,
  fetchAdminAiKb,
  fetchAdminAiStats,
  fetchAdminConfig,
  fetchAdminPostReports,
  fetchAdminReports,
  fetchAdminStats,
  fetchAdminTickets,
  replyAdminTicket,
  reviewAdminPostReports,
  searchAdminUsers,
  setAdminConfig,
  setReportStatus,
  setSuspended,
  upsertAdminAiKb,
  type AdminAction,
  type AdminAiStats,
  type AdminReport,
  type AdminStats,
  type AdminTicket,
  type AdminUser,
  type ReportStatusFilter,
  type AiKbRow,
} from '../services/admin';
import { deletePost } from '../services/timeline';
import { fetchRecentErrors, type ErrorLogRow } from '../services/errorLog';
import type { PostReportRow } from '../lib/types';
import { fonts, radius, spacing } from '../theme';

import { runOnce } from '../lib/guards/actionGuard';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
type Section = 'overview' | 'users' | 'reports' | 'postReports' | 'errors' | 'ai' | 'tickets' | 'actions';

export default function Admin() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile: me, loading: authLoading, profileError, refreshProfile } = useAuth();
  const [section, setSection] = useState<Section>('overview');

  // overview
  const [stats, setStats] = useState<AdminStats | null>(null);
  // users
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<AdminUser[]>([]);
  // reports
  const [reports, setReports] = useState<AdminReport[]>([]);
  const [reportFilter, setReportFilter] = useState<ReportStatusFilter>('open');
  const reportFilterRef = useRef<ReportStatusFilter>('open');
  useEffect(() => { reportFilterRef.current = reportFilter; }, [reportFilter]);
  // post reports
  const [postReports, setPostReports] = useState<PostReportRow[]>([]);
  // settings
  const [config, setConfig] = useState<Record<string, string>>({});
  // errors (سجل الأخطاء — قراءة فقط)
  const [errors, setErrors] = useState<ErrorLogRow[]>([]);
  // Nova AI
  const [aiStats, setAiStats] = useState<AdminAiStats | null>(null);
  const [aiKb, setAiKb] = useState<AiKbRow[]>([]);
  // تذاكر الدعم + سجل إجراءات الإدارة
  const [tickets, setTickets] = useState<AdminTicket[]>([]);
  const [ticketFilter, setTicketFilter] = useState<'open' | 'answered' | 'closed' | 'all'>('open');
  const [ticketReplies, setTicketReplies] = useState<Record<string, string>>({});
  const [actions, setActions] = useState<AdminAction[]>([]);
  /** حالة كل قسم بصدق: «مفيش…» ما تتقالش غير بعد نجاح مؤكد
   *  (loaded)؛ التحميل والفشل ظاهرين، والفشل ما يمسحش بيانات
   *  معروضة — بيظهر فوقها خطأ وإعادة محاولة */
  type SectionState = { loading: boolean; loaded: boolean; error: boolean };
  const [sectionState, setSectionState] = useState<Record<Section, SectionState>>({
    overview: { loading: false, loaded: false, error: false },
    users: { loading: false, loaded: false, error: false },
    reports: { loading: false, loaded: false, error: false },
    postReports: { loading: false, loaded: false, error: false },
    errors: { loading: false, loaded: false, error: false },
    ai: { loading: false, loaded: false, error: false },
    tickets: { loading: false, loaded: false, error: false },
    actions: { loading: false, loaded: false, error: false },
  });
  /** التذاكر/المستخدمين المعروضين بتوع أي فلتر/بحث — فراغ فلتر
   *  ما يتقالش على بيانات فلتر تاني لسه معروضة */
  const [ticketsForFilter, setTicketsForFilter] = useState<string | null>(null);
  const [usersForQuery, setUsersForQuery] = useState<string | null>(null);
  const loadSeqRef = useRef<Partial<Record<Section, number>>>({});
  // البحث صريح بزر «بحث» — الكتابة وحدها ما تعيدش جلب القسم كل حرف
  const queryRef = useRef('');
  useEffect(() => { queryRef.current = query; }, [query]);
  const [aiKbForm, setAiKbForm] = useState({
    id: '',
    topic: '',
    question: '',
    answer: '',
    keywords: '',
    lang: 'ar',
    is_active: true,
  });

  const loadSection = useCallback(
    async (s: Section) => {
      if (!me?.is_admin) return;
      const seq = (loadSeqRef.current[s] ?? 0) + 1;
      loadSeqRef.current[s] = seq;
      const current = () => loadSeqRef.current[s] === seq;
      setSectionState((prev) => ({
        ...prev,
        [s]: { ...prev[s], loading: true, error: false },
      }));
      // فشل الشبكة: المعروض القديم يفضل زي ما هو (الخدمات بترمي
      // الخطأ بدل []/null صالحة تمسح القسم) — والحالة تقول فشل
      try {
        if (s === 'overview') {
          const v = await fetchAdminStats();
          if (!current()) return;
          if (!v) throw new Error('admin_stats_empty');
          setStats(v);
        }
        if (s === 'users') {
          const q = queryRef.current;
          const v = await searchAdminUsers(q);
          if (!current()) return;
          setUsers(v);
          setUsersForQuery(q);
        }
        if (s === 'reports') {
          const v = await fetchAdminReports(reportFilterRef.current);
          if (!current()) return;
          setReports(v);
        }
        if (s === 'postReports') {
          const v = await fetchAdminPostReports();
          if (!current()) return;
          setPostReports(v);
        }
        if (s === 'errors') {
          const v = await fetchRecentErrors(50);
          if (!current()) return;
          setErrors(v);
        }
        if (s === 'ai') {
          // أجزاء مستقلة: نجاح جزء يتعرض، وفشل جزء يبان خطأ —
          // الإعدادات ما تتعرضش بقيم افتراضية كاذبة قبل نجاحها
          const [st, kb, cfg] = await Promise.allSettled([
            fetchAdminAiStats(),
            fetchAdminAiKb(),
            fetchAdminConfig(),
          ]);
          if (!current()) return;
          if (st.status === 'fulfilled' && st.value) setAiStats(st.value);
          if (kb.status === 'fulfilled') setAiKb(kb.value);
          if (cfg.status === 'fulfilled') setConfig(cfg.value);
          if (
            st.status === 'rejected' ||
            !st.value ||
            kb.status === 'rejected' ||
            cfg.status === 'rejected'
          ) {
            throw new Error('admin_ai_partial');
          }
        }
        if (s === 'tickets') {
          const v = await fetchAdminTickets(
            ticketFilter === 'all' ? undefined : ticketFilter,
          );
          if (!current()) return;
          setTickets(v);
          setTicketsForFilter(ticketFilter);
        }
        if (s === 'actions') {
          const v = await fetchAdminActions();
          if (!current()) return;
          setActions(v);
        }
        if (current()) {
          setSectionState((prev) => ({
            ...prev,
            [s]: { loading: false, loaded: true, error: false },
          }));
        }
      } catch {
        if (current()) {
          setSectionState((prev) => ({
            ...prev,
            [s]: { ...prev[s], loading: false, error: true },
          }));
        }
      }
    },
    [me?.is_admin, ticketFilter],
  );

  /** إعادة جلب قاعدة المعرفة بعد إضافة/حذف — فشلها يبان في حالة
   *  القسم والقائمة القديمة تفضل، بدل ابتلاع صامت */
  const refreshAiKb = useCallback(async () => {
    try {
      setAiKb(await fetchAdminAiKb());
    } catch {
      setSectionState((prev) => ({
        ...prev,
        ai: { ...prev.ai, error: true },
      }));
    }
  }, []);

  useEffect(() => {
    // تحميل قسم الداشبورد عند التبديل (نمط جلب بيانات قياسي)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadSection(section);
  }, [section, loadSection]);

  if (!me) {
    // لسه بيتحمّل: مؤشر صريح؛ فشل: خطأ وإعادة محاولة — مش شاشة
    // فاضية، ومش «للإدارة بس» قبل ما نعرف أصلًا
    return (
      <Screen>
        {authLoading && !profileError ? (
          <View style={styles.stateRow}>
            <ActivityIndicator color={colors.primary} />
            <Text style={styles.empty}>{t('common.loading')}</Text>
          </View>
        ) : (
          <RetryState
            icon="cloud-offline-outline"
            text={t('common.loadFailed')}
            onRetry={() => void refreshProfile()}
          />
        )}
      </Screen>
    );
  }
  if (!me.is_admin) {
    return (
      <Screen>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <GlassIconChip name="ban-outline" size={16} danger />
          <Text style={styles.title}>{t('admin.forbidden')}</Text>
        </View>
      </Screen>
    );
  }

  const SECTIONS: { key: Section; label: string; icon: GlassIconName }[] = [
    { key: 'overview', label: t('admin.overview'), icon: 'stats-chart-outline' },
    { key: 'users', label: t('admin.users'), icon: 'people-outline' },
    { key: 'reports', label: t('admin.reports'), icon: 'warning-outline' },
    { key: 'tickets', label: t('admin.tickets'), icon: 'chatbox-ellipses-outline' },
    { key: 'postReports', label: t('admin.postReports'), icon: 'document-text-outline' },
    { key: 'ai', label: 'Nova AI', icon: 'sparkles-outline' },
    { key: 'errors', label: t('misc.adminErrors'), icon: 'bug-outline' },
    { key: 'actions', label: t('admin.actions'), icon: 'list-outline' },
  ];

  /** سطر حالة القسم: تحميل أول مرة / فشل بلا بيانات (RetryState) /
   *  فشل مع بيانات معروضة (خطأ فوقها، ما تتغطاش) */
  const renderSectionStatus = (s: Section, hasData: boolean) => {
    const st = sectionState[s];
    if (st.error) {
      return (
        <RetryState
          icon="cloud-offline-outline"
          text={t('common.loadFailed')}
          onRetry={() => void loadSection(s)}
        />
      );
    }
    if (st.loading && !hasData) {
      return (
        <View style={styles.stateRow}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.empty}>{t('common.loading')}</Text>
        </View>
      );
    }
    if (st.loading && hasData) {
      return (
        <View style={styles.stateRow}>
          <ActivityIndicator color={colors.primary} size="small" />
          <Text style={styles.empty}>{t('common.loading')}</Text>
        </View>
      );
    }
    return null;
  };

  return (
    <Screen>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <GlassIconChip name="construct-outline" size={16} />
        <Text style={styles.title}>{t('admin.title')}</Text>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginBottom: spacing.md }}
        contentContainerStyle={{ gap: spacing.sm }}>
        {SECTIONS.map((s) => (
          <TouchableOpacity
            key={s.key}
            onPress={() => setSection(s.key)}
            style={[styles.chip, section === s.key && styles.chipActive]}>
            <View style={styles.chipContent}>
              <Ionicons
                name={s.icon}
                size={15}
                color={section === s.key ? colors.accent : colors.muted}
              />
              <Text
                style={{
                  color: section === s.key ? colors.text : colors.muted,
                  fontWeight: '700',
                  fontSize: fonts.sizes.sm,
                }}>
                {s.label}
              </Text>
            </View>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <KeyboardAwareScrollView bottomOffset={24} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {section === 'overview' ? renderSectionStatus('overview', !!stats) : null}
        {section === 'overview' && stats ? (
          <View style={{ gap: spacing.md }}>
            <View style={styles.statGrid}>
              <GlowCard style={styles.stat}>
                <Text style={styles.statNum}>{stats.users_total}</Text>
                <Text style={styles.statLabel}>{t('admin.usersTotal')}</Text>
              </GlowCard>
              <GlowCard style={styles.stat}>
                <Text style={styles.statNum}>{stats.users_today}</Text>
                <Text style={styles.statLabel}>{t('admin.usersToday')}</Text>
              </GlowCard>
              <GlowCard style={styles.stat}>
                <Text style={styles.statNum}>{stats.open_reports}</Text>
                <Text style={styles.statLabel}>{t('admin.openReports')}</Text>
              </GlowCard>
            </View>
          </View>
        ) : null}

        {section === 'users' ? (
          <View>
            <View style={{ flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md }}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                value={query}
                onChangeText={setQuery}
                placeholder={t('admin.searchUsers')}
                placeholderTextColor={colors.faint}
              />
              <NeonButton title={t('common.search')} onPress={() => loadSection('users')} />
            </View>
            {renderSectionStatus('users', users.length > 0)}
            {sectionState.users.loaded &&
            !sectionState.users.error &&
            !sectionState.users.loading &&
            usersForQuery === query &&
            users.length === 0 ? (
              <Text style={styles.empty}>{t('discover.noResults')}</Text>
            ) : null}
            {users.map((u) => (
              <View key={u.id} style={styles.card}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>
                  {u.shown_name}{' '}
                  {u.is_suspended ? t('misc.adminSuspended') : ''}
                </Text>
                <Text style={styles.meta}>
                  {u.email}
                </Text>
                <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm }}>
                  <TouchableOpacity
                    style={[
                      styles.smallBtn,
                      { backgroundColor: u.is_suspended ? colors.success : colors.danger },
                    ]}
                    onPress={() => {
                      if (u.is_suspended) {
                        void (async () => {
                          const ok = await setSuspended(u.id, false);
                          if (ok) loadSection('users');
                        })();
                        return;
                      }
                      const doSuspend = (reason: string, days: number | null) => {
                        const expires = days
                          ? new Date(Date.now() + days * 86400000).toISOString()
                          : null;
                        void (async () => {
                          const ok = await setSuspended(
                            u.id,
                            true,
                            reason.trim() || null,
                            expires,
                          );
                          if (ok) loadSection('users');
                        })();
                      };
                      appPrompt(
                        t('admin.suspendReason'),
                        t('admin.suspendPromptReason'),
                        t('admin.suspend'),
                        (reason) => {
                          appAlert(t('admin.suspendDuration'), undefined, [
                            {
                              text: t('admin.durationDay'),
                              onPress: () => doSuspend(reason, 1),
                            },
                            {
                              text: t('admin.durationWeek'),
                              onPress: () => doSuspend(reason, 7),
                            },
                            {
                              text: t('admin.durationMonth'),
                              onPress: () => doSuspend(reason, 30),
                            },
                            {
                              text: t('admin.durationPermanent'),
                              style: 'destructive',
                              onPress: () => doSuspend(reason, null),
                            },
                            { text: t('common.cancel'), style: 'cancel' },
                          ]);
                        },
                      );
                    }}>
                    <Text style={styles.smallBtnText}>
                      {u.is_suspended ? t('admin.unsuspend') : t('admin.suspend')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        ) : null}

        {section === 'reports' ? (
          <View>
            <View style={{ flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md, flexWrap: 'wrap' }}>
              {(['open', 'reviewed', 'actioned', 'all'] as const).map((f) => (
                <TouchableOpacity
                  key={f}
                  style={[styles.chip, reportFilter === f && styles.chipActive]}
                  onPress={() => {
                    setReportFilter(f);
                    reportFilterRef.current = f;
                    loadSection('reports');
                  }}>
                  <Text style={{ color: reportFilter === f ? colors.text : colors.muted }}>
                    {f === 'all'
                      ? t('admin.all')
                      : t(
                          f === 'open'
                            ? 'admin.reportOpen'
                            : f === 'reviewed'
                              ? 'admin.reportReviewed'
                              : 'admin.reportActioned',
                        )}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            {renderSectionStatus('reports', reports.length > 0)}
            {sectionState.reports.loaded &&
            !sectionState.reports.error &&
            !sectionState.reports.loading &&
            reports.length === 0 ? (
              <Text style={styles.empty}>{t('admin.noReports')}</Text>
            ) : null}
            {reports.map((r) => (
              <View key={r.id} style={styles.card}>
                <Text style={{ color: colors.text }}>{r.reason}</Text>
                <Text style={styles.meta}>
                  {r.priority === 'high' ? `${t('admin.reportHigh')} • ` : ''}
                  {r.open_against_user > 1
                    ? `${t('admin.reportAgainst', { count: r.open_against_user })} • `
                    : ''}
                  {formatTimeAr(r.created_at, 'datetime')}
                </Text>
                <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm }}>
                  <TouchableOpacity
                    style={[styles.smallBtn, { backgroundColor: colors.primary }]}
                    onPress={() => runOnce(`report-${r.id}`, async () => {
                      await setReportStatus(r.id, 'reviewed');
                      loadSection('reports');
                    })}>
                    <Text style={styles.smallBtnText}>{t('admin.markReviewed')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.smallBtn, { backgroundColor: colors.danger }]}
                    onPress={() => runOnce(`report-${r.id}`, async () => {
                      await setReportStatus(r.id, 'actioned');
                      loadSection('reports');
                    })}>
                    <Text style={styles.smallBtnText}>{t('admin.markActioned')}</Text>
                  </TouchableOpacity>
                  {r.status !== 'open' ? (
                    <TouchableOpacity
                      style={styles.smallBtn}
                      onPress={() => runOnce(`report-${r.id}`, async () => {
                        await setReportStatus(r.id, 'open');
                        loadSection('reports');
                      })}>
                      <Text style={styles.smallBtnText}>{t('admin.reportReopen')}</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        ) : null}

        {section === 'tickets' ? (
          <View>
            <View
              style={{ flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md }}>
              {(['open', 'answered', 'closed', 'all'] as const).map((f) => (
                <TouchableOpacity
                  key={f}
                  style={[styles.chip, ticketFilter === f && styles.chipActive]}
                  onPress={() => setTicketFilter(f)}>
                  <Text
                    style={{
                      color:
                        ticketFilter === f ? colors.text : colors.muted,
                    }}>
                    {f === 'all'
                      ? t('admin.all')
                      : t(
                          `support.status${
                            f === 'open'
                              ? 'Open'
                              : f === 'answered'
                                ? 'Answered'
                                : 'Closed'
                          }` as const,
                        )}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            {renderSectionStatus(
              'tickets',
              ticketsForFilter === ticketFilter && tickets.length > 0,
            )}
            {sectionState.tickets.loaded &&
            !sectionState.tickets.error &&
            !sectionState.tickets.loading &&
            ticketsForFilter === ticketFilter &&
            tickets.length === 0 ? (
              <Text style={styles.empty}>{t('admin.noTickets')}</Text>
            ) : null}
            {(ticketsForFilter === ticketFilter ? tickets : []).map((tk) => (
              <View key={tk.id} style={styles.card}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>
                  {t(
                    `support.cat${
                      tk.category === 'technical'
                        ? 'Technical'
                        : tk.category === 'report'
                          ? 'Report'
                          : tk.category === 'ban_appeal'
                            ? 'BanAppeal'
                            : tk.category === 'suggestion'
                              ? 'Suggestion'
                              : 'Other'
                    }` as const,
                  )}
                  {' — '}
                  {t(
                    `support.status${
                      tk.status === 'open'
                        ? 'Open'
                        : tk.status === 'answered'
                          ? 'Answered'
                          : 'Closed'
                    }` as const,
                  )}
                </Text>
                <Text style={styles.meta}>
                  {t('admin.ticketUser')}: {tk.user_id.slice(0, 8)}… •{' '}
                  {formatTimeAr(tk.created_at, 'datetime')}
                </Text>
                <Text style={{ color: colors.text }}>{tk.body}</Text>
                {tk.admin_reply ? (
                  <Text style={{ color: colors.muted, marginTop: spacing.sm }}>
                    {t('support.adminReply')}: {tk.admin_reply}
                  </Text>
                ) : null}
                {tk.status !== 'closed' ? (
                  <View>
                    <TextInput
                      style={[styles.input, { marginTop: spacing.sm }]}
                      value={ticketReplies[tk.id] ?? ''}
                      onChangeText={(v) =>
                        setTicketReplies((prev) => ({ ...prev, [tk.id]: v }))
                      }
                      placeholder={t('admin.replyPlaceholder')}
                      placeholderTextColor={colors.faint}
                      multiline
                    />
                    <View style={{ marginTop: spacing.sm }}>
                      <NeonButton
                        title={t('admin.reply')}
                        onPress={() =>
                          void (async () => {
                            const reply = (ticketReplies[tk.id] ?? '').trim();
                            if (!reply) return;
                            const ok = await replyAdminTicket(tk.id, reply);
                            if (ok) {
                              setTicketReplies((prev) => ({
                                ...prev,
                                [tk.id]: '',
                              }));
                              loadSection('tickets');
                            }
                          })()
                        }
                      />
                    </View>
                  </View>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

        {section === 'actions' ? (
          <View>
            {renderSectionStatus('actions', actions.length > 0)}
            {sectionState.actions.loaded &&
            !sectionState.actions.error &&
            !sectionState.actions.loading &&
            actions.length === 0 ? (
              <Text style={styles.empty}>{t('admin.noActions')}</Text>
            ) : null}
            {actions.map((a) => (
              <View key={a.id} style={styles.card}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>
                  {a.action === 'suspend'
                    ? t('admin.actionSuspend')
                    : a.action === 'unsuspend'
                      ? t('admin.actionUnsuspend')
                      : a.action === 'ticket_reply'
                        ? t('admin.actionTicketReply')
                        : a.action}
                </Text>
                <Text style={styles.meta}>
                  {a.target_user_id
                    ? `${t('admin.ticketUser')}: ${a.target_user_id.slice(0, 8)}… • `
                    : ''}
                  {formatTimeAr(a.created_at, 'datetime')}
                </Text>
                {a.reason ? (
                  <Text style={{ color: colors.text }}>{a.reason}</Text>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

        {section === 'postReports' ? (
          <View>
            {renderSectionStatus('postReports', postReports.length > 0)}
            {sectionState.postReports.loaded &&
            !sectionState.postReports.error &&
            !sectionState.postReports.loading &&
            postReports.length === 0 ? (
              <Text style={styles.empty}>{t('admin.noPostReports')}</Text>
            ) : null}
            {postReports.map((r) => (
              <View key={`${r.post_id}-${r.reporter_id}`} style={styles.card}>
                <Text style={{ color: colors.text }}>{r.post_body ?? '—'}</Text>
                <Text style={styles.meta}>
                  {t('admin.reportsCount', { count: r.reports_count })}
                  {r.post_hidden ? ` • ${t('admin.postHidden')}` : ''} •{' '}
                  {r.reporter_name} • {formatTimeAr(r.created_at, 'datetime')}
                </Text>
                {r.reason ? (
                  <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm }}>
                    {r.reason}
                  </Text>
                ) : null}
                <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm }}>
                  <TouchableOpacity
                    style={[styles.smallBtn, { backgroundColor: colors.primary }]}
                    onPress={() => runOnce(`post-report-${r.post_id}`, async () => {
                      await reviewAdminPostReports(r.post_id);
                      loadSection('postReports');
                    })}>
                    <Text style={styles.smallBtnText}>{t('admin.markReviewed')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.smallBtn, { backgroundColor: colors.danger }]}
                    onPress={() =>
                      appAlert(
                        t('admin.deletePost'),
                        r.post_body
                          ? r.post_body.length > 120
                            ? `${r.post_body.slice(0, 120)}…`
                            : r.post_body
                          : undefined,
                        [
                          { text: t('common.cancel'), style: 'cancel' },
                          {
                            text: t('common.delete'),
                            style: 'destructive',
                            onPress: async () => {
                              await deletePost(r.post_id);
                              loadSection('postReports');
                            },
                          },
                        ],
                      )
                    }>
                    <Text style={styles.smallBtnText}>{t('admin.deletePost')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        ) : null}

        {section === 'ai' ? (
          <View>
            {renderSectionStatus('ai', sectionState.ai.loaded)}
            {/* قبل أول نجاح مؤكد ما نعرضش إعدادات/قاعدة معرفة بقيم
                افتراضية (مفتاح مقفول شكليًا وهو مش معروف أصلًا) */}
            {sectionState.ai.loaded ? (
              <>
            {/* إحصاءات */}
            {aiStats ? (
              <View style={{ gap: spacing.md, marginBottom: spacing.md }}>
                <View style={styles.statGrid}>
                  <GlowCard style={styles.stat}>
                    <Text style={styles.statNum}>{aiStats.total_messages}</Text>
                    <Text style={styles.statLabel}>{t('misc.adminTotalReplies')}</Text>
                  </GlowCard>
                  <GlowCard style={styles.stat}>
                    <Text style={styles.statNum}>{aiStats.today_messages}</Text>
                    <Text style={styles.statLabel}>{t('misc.adminRepliesToday')}</Text>
                  </GlowCard>
                  <GlowCard style={styles.stat}>
                    <Text style={styles.statNum}>{aiStats.users_count}</Text>
                    <Text style={styles.statLabel}>{t('misc.adminUsers')}</Text>
                  </GlowCard>
                  <GlowCard style={styles.stat}>
                    <Text style={styles.statNum}>{aiStats.conversations_count}</Text>
                    <Text style={styles.statLabel}>{t('misc.adminChats')}</Text>
                  </GlowCard>
                  <GlowCard style={styles.stat}>
                    <Text style={styles.statNum}>{aiStats.errors_today}</Text>
                    <Text style={styles.statLabel}>{t('misc.adminErrorsToday')}</Text>
                  </GlowCard>
                </View>
                {aiStats.providers_today.map((p) => (
                  <View key={p.provider} style={styles.card}>
                    <Text style={{ color: colors.text, fontWeight: '700' }}>{p.provider}</Text>
                    <Text style={styles.meta}>
                      {t('misc.adminUsageToday', { requests: p.requests, tokens: p.tokens })}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}

            {/* إعدادات — أسماء المزودات والنماذج تظهر هنا فقط (للأدمن) */}
            <Text style={styles.sectionSubTitle}>{t('misc.adminSettings')}</Text>
            <View style={[styles.card, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>{t('misc.adminEnableAi')}</Text>
              <Switch
                trackColor={{ false: colors.surfaceLight, true: colors.primary }}
                thumbColor={colors.white}
                value={config.ai_enabled === 'true'}
                onValueChange={async (v) => {
                  const val = v ? 'true' : 'false';
                  const ok = await setAdminConfig('ai_enabled', val);
                  if (ok) setConfig((c) => ({ ...c, ai_enabled: val }));
                  else appAlert(t('common.error'), t('misc.adminSaveFailed'));
                }}
              />
            </View>
            {[
              { key: 'ai_provider_order', label: 'misc.adminProviderOrder' },
              { key: 'ai_daily_limit_per_user', label: 'misc.adminDailyLimit', numeric: true },
              { key: 'ai_model_gemini', label: 'misc.adminGeminiModel' },
              { key: 'ai_model_groq', label: 'misc.adminGroqModel' },
              { key: 'ai_max_input_chars', label: 'misc.adminMaxInput', numeric: true },
              { key: 'ai_max_output_tokens', label: 'misc.adminMaxOutput', numeric: true },
            ].map((f) => (
              <View key={f.key} style={{ marginBottom: spacing.md }}>
                <Text style={styles.cfgLabel}>{t(f.label)}</Text>
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    value={config[f.key] ?? ''}
                    onChangeText={(v) => setConfig((c) => ({ ...c, [f.key]: v }))}
                    placeholderTextColor={colors.faint}
                    keyboardType={f.numeric ? 'number-pad' : 'default'}
                  />
                  <NeonButton
                    title={t('common.save')}
                    onPress={async () => {
                      const ok = await setAdminConfig(f.key, config[f.key] ?? '');
                      appAlert(ok ? t('common.success') : t('common.error'), ok ? t('admin.saved') : t('misc.adminSaveFailed'));
                    }}
                  />
                </View>
              </View>
            ))}
            <View style={{ marginBottom: spacing.md }}>
              <Text style={styles.cfgLabel}>{t('misc.adminSystemPrompt')}</Text>
              <TextInput
                style={[styles.input, { minHeight: 110, textAlignVertical: 'top' }]}
                value={config.ai_system_prompt ?? ''}
                onChangeText={(v) => setConfig((c) => ({ ...c, ai_system_prompt: v }))}
                placeholderTextColor={colors.faint}
                multiline
              />
              <View style={{ marginTop: spacing.sm }}>
                <NeonButton
                  title={t('common.save')}
                  onPress={async () => {
                    const ok = await setAdminConfig('ai_system_prompt', config.ai_system_prompt ?? '');
                    appAlert(ok ? t('common.success') : t('common.error'), ok ? t('admin.saved') : t('misc.adminSaveFailed'));
                  }}
                />
              </View>
            </View>

            {/* قاعدة المعرفة */}
            <Text style={styles.sectionSubTitle}>{t('misc.adminKbTitle', { count: aiKb.length })}</Text>
            <View style={{ gap: spacing.sm, marginBottom: spacing.md }}>
              <TextInput
                style={styles.input}
                placeholder={t('misc.adminKbTopicPh')}
                placeholderTextColor={colors.faint}
                value={aiKbForm.topic}
                onChangeText={(v) => setAiKbForm((f) => ({ ...f, topic: v }))}
              />
              <TextInput
                style={styles.input}
                placeholder={t('misc.adminKbQuestionPh')}
                placeholderTextColor={colors.faint}
                value={aiKbForm.question}
                onChangeText={(v) => setAiKbForm((f) => ({ ...f, question: v }))}
              />
              <TextInput
                style={[styles.input, { minHeight: 90, textAlignVertical: 'top' }]}
                placeholder={t('misc.adminKbAnswerPh')}
                placeholderTextColor={colors.faint}
                value={aiKbForm.answer}
                onChangeText={(v) => setAiKbForm((f) => ({ ...f, answer: v }))}
                multiline
              />
              <TextInput
                style={styles.input}
                placeholder={t('misc.adminKbKeywordsPh')}
                placeholderTextColor={colors.faint}
                value={aiKbForm.keywords}
                onChangeText={(v) => setAiKbForm((f) => ({ ...f, keywords: v }))}
              />
              <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
                <TouchableOpacity
                  onPress={() => setAiKbForm((f) => ({ ...f, lang: 'ar' }))}
                  style={[styles.chip, aiKbForm.lang === 'ar' && styles.chipActive]}>
                  <Text style={{ color: aiKbForm.lang === 'ar' ? colors.text : colors.muted, fontWeight: '700' }}>{t('misc.adminArabic')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setAiKbForm((f) => ({ ...f, lang: 'en' }))}
                  style={[styles.chip, aiKbForm.lang === 'en' && styles.chipActive]}>
                  <Text style={{ color: aiKbForm.lang === 'en' ? colors.text : colors.muted, fontWeight: '700' }}>English</Text>
                </TouchableOpacity>
                <View style={{ flex: 1 }} />
                <Text style={{ color: colors.text }}>{t('misc.adminEnabled')}</Text>
                <Switch
                  trackColor={{ false: colors.surfaceLight, true: colors.primary }}
                  thumbColor={colors.white}
                  value={aiKbForm.is_active}
                  onValueChange={(v) => setAiKbForm((f) => ({ ...f, is_active: v }))}
                />
              </View>
              <NeonButton
                title={aiKbForm.id ? t('misc.adminSaveEdit') : t('misc.adminAddTopic')}
                onPress={async () => {
                  if (!aiKbForm.topic.trim() || !aiKbForm.answer.trim()) {
                    appAlert(t('common.error'), t('misc.adminTopicAnswerRequired'));
                    return;
                  }
                  const ok = await upsertAdminAiKb({
                    id: aiKbForm.id,
                    topic: aiKbForm.topic.trim(),
                    question: aiKbForm.question.trim(),
                    answer: aiKbForm.answer.trim(),
                    keywords: aiKbForm.keywords.trim(),
                    lang: aiKbForm.lang,
                    is_active: aiKbForm.is_active,
                  });
                  appAlert(ok ? t('common.success') : t('common.error'), ok ? t('admin.saved') : t('misc.adminSaveFailed'));
                  if (ok) {
                    setAiKbForm({ id: '', topic: '', question: '', answer: '', keywords: '', lang: 'ar', is_active: true });
                    void refreshAiKb();
                  }
                }}
              />
              {aiKbForm.id ? (
                <NeonButton
                  title={t('common.cancel')}
                  onPress={() =>
                    setAiKbForm({ id: '', topic: '', question: '', answer: '', keywords: '', lang: 'ar', is_active: true })
                  }
                />
              ) : null}
            </View>
            {aiKb.map((row) => (
              <View key={row.id} style={styles.card}>
                <Text style={{ color: colors.text, fontWeight: '700' }}>
                  {row.topic} • {row.lang} {row.is_active ? '' : t('misc.adminStopped')}
                </Text>
                <Text style={styles.meta} numberOfLines={2}>
                  {row.question}
                </Text>
                <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs }}>
                  <TouchableOpacity
                    style={[styles.smallBtn, { backgroundColor: colors.primary }]}
                    onPress={() =>
                      setAiKbForm({
                        id: row.id,
                        topic: row.topic,
                        question: row.question,
                        answer: row.answer,
                        keywords: row.keywords,
                        lang: row.lang,
                        is_active: row.is_active,
                      })
                    }>
                    <Text style={styles.smallBtnText}>{t('common.edit')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.smallBtn, { backgroundColor: colors.danger }]}
                    onPress={() =>
                      appAlert(t('misc.adminDeleteTopic'), row.topic, [
                        { text: t('common.cancel'), style: 'cancel' },
                        {
                          text: t('common.delete'),
                          style: 'destructive',
                          onPress: async () => {
                            await deleteAdminAiKb(row.id);
                            void refreshAiKb();
                          },
                        },
                      ])
                    }>
                    <Text style={styles.smallBtnText}>{t('common.delete')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
              </>
            ) : null}
          </View>
        ) : null}
        {section === 'errors' ? (
          <View>
            {renderSectionStatus('errors', errors.length > 0)}
            {sectionState.errors.loaded &&
            !sectionState.errors.error &&
            !sectionState.errors.loading &&
            errors.length === 0 ? (
              <Text style={styles.empty}>
                {t('misc.adminNoErrors')}
              </Text>
            ) : null}
            {errors.map((e) => (
              <View key={e.id} style={styles.card}>
                <Text style={{ color: colors.text, fontWeight: '700' }} numberOfLines={3}>
                  {e.message}
                </Text>
                <Text style={styles.meta}>
                  {e.route ?? '—'} • {formatTimeAr(e.created_at, 'datetime')}
                </Text>
                {e.user_id ? (
                  <Text style={styles.meta}>user: {e.user_id.slice(0, 8)}…</Text>
                ) : null}
                {e.stack ? (
                  <Text style={styles.meta} numberOfLines={4}>
                    {e.stack}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}
        <View style={{ height: spacing.xxl }} />
      </KeyboardAwareScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    marginVertical: spacing.md,
  },
  /** تابات نصية بلا حبة */
  chip: {
    paddingVertical: 8,
    paddingHorizontal: 2,
  },
  /** صف محتوى الشريحة: أيقونة + نص */
  chipContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chipActive: { borderBottomWidth: 2, borderBottomColor: colors.accent },
  statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  stat: { width: '47%', alignItems: 'center' },
  statNum: {
    color: colors.text,
    fontSize: fonts.sizes.xxl,
    fontWeight: fonts.weights.black,
  },
  statLabel: { color: colors.muted, fontSize: fonts.sizes.xs, marginTop: 2 },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
    gap: 4,
  },
  meta: { color: colors.muted, fontSize: fonts.sizes.xs },
  empty: { color: colors.muted, textAlign: 'center', marginTop: spacing.lg },
  stateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
  smallBtn: {
    flex: 1,
    borderRadius: radius.md,
    paddingVertical: 9,
    alignItems: 'center',
  },
  /** صف محتوى الزر الصغير: أيقونة + نص */
  smallBtnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  smallBtnText: { color: colors.onPrimary, fontWeight: '700', fontSize: fonts.sizes.sm },
  input: {
    backgroundColor: 'transparent',
    borderBottomWidth: 1.5,
    borderBottomColor: colors.surfaceLight,
    paddingHorizontal: 2,
    paddingVertical: 11,
    color: colors.text,
    fontSize: fonts.sizes.md,
  },
  cfgLabel: { color: colors.text, fontWeight: '700', marginBottom: spacing.xs },
  sectionSubTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    marginVertical: spacing.md,
  },
});
