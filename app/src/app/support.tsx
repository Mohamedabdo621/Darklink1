import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useTranslation } from 'react-i18next';
import { NeonButton, RetryState, Screen } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { appAlert } from '../lib/dialog';
import { clearDraft, loadDraft, saveDraft } from '../lib/chat/drafts';
import { formatTimeAr } from '../lib/format';
import { supabase } from '../lib/supabase';
import type { ThemeColors } from '../theme';
import { fonts, spacing } from '../theme';

type Category = 'technical' | 'report' | 'ban_appeal' | 'suggestion' | 'other';
const CATEGORIES: Category[] = ['technical', 'report', 'ban_appeal', 'suggestion', 'other'];

interface Ticket {
  id: string;
  category: string;
  body: string;
  status: string;
  admin_reply: string | null;
  created_at: string;
}

/** شاشة الدعم والشكاوى — نفس الشاشة مسار الاستئناف على الحظر:
 *  التذكرة بتتحفظ أولًا (RLS + حد 5/يوم)، وبعدين منستدعي دالة
 *  الإيميل؛ فشل الإيميل مش بيفشّل التذكرة (بيظهر تنبيه للمستخدم). */
export default function Support() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile, session, loading: authLoading, profileError, refreshProfile } = useAuth();
  // الموقوف ملفه null قصدًا (مسار الاستئناف هنا) — معرّف الجلسة هو
  // صاحب التذاكر في الحالتين، فما نعلّقش الشاشة على profile وحده
  const userId = profile?.id ?? session?.user.id ?? null;
  const [category, setCategory] = useState<Category>('technical');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  /** حالة جلب التذاكر بصدق: «لسه مفيش تذاكر» ما تتقالش غير بعد
   *  نجاح مؤكد (ready)؛ التحميل والفشل ليهم حالتهم وإعادة محاولة،
   *  والفشل ما يمسحش تذاكر معروضة قبل كده */
  const [ticketsState, setTicketsState] = useState<'loading' | 'ready' | 'error'>('loading');
  const loadSeqRef = useRef(0);
  // مسودة رسالة الدعم (نفس نمط مسودات الشات في lib/drafts): محفوظة
  // محليًا ومعزولة بالحساب — الموقوف كمان (userId من الجلسة) عشان
  // استئنافه ما يضيعش لو خرج من الشاشة — وبترجع لما يفتحها تاني،
  // وبتتمسح بعد إرسال التذكرة. الفئة مش جزء من المسودة.
  const bodyRef = useRef('');
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDraftRef = useRef<{ accountId: string; text: string } | null>(null);
  const draftLoadedForRef = useRef<string | null>(null);
  const sentRef = useRef(false);

  // استرجاع المسودة عند فتح الشاشة (أو تبديل الحساب): نص حساب سابق
  // ما يفضلش ظاهر، والاسترجاع ما يكتبش فوق كتابة بدأت.
  useEffect(() => {
    if (!userId) return;
    if (draftLoadedForRef.current === userId) return;
    const switching = draftLoadedForRef.current !== null;
    draftLoadedForRef.current = userId;
    if (switching) {
      bodyRef.current = '';
      setBody('');
    }
    void loadDraft(userId, 'support-ticket')
      .then((d) => {
        if (draftLoadedForRef.current === userId && bodyRef.current === '' && d) {
          const v = d.slice(0, 2000);
          bodyRef.current = v;
          setBody(v);
        }
      })
      .catch(() => {});
  }, [userId]);

  // خروج من الشاشة: احفظ أي مسودة مؤجلة فورًا (إلا لو اتبعتت خلاص).
  useEffect(
    () => () => {
      if (draftTimerRef.current) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      const pending = pendingDraftRef.current;
      pendingDraftRef.current = null;
      if (pending && !sentRef.current) {
        void saveDraft(pending.accountId, 'support-ticket', pending.text);
      }
    },
    [],
  );

  const onChangeBody = (v: string) => {
    const text = v.slice(0, 2000);
    setBody(text);
    bodyRef.current = text;
    sentRef.current = false;
    if (!userId) return;
    // حفظ مؤجل 500ms زي الشات — الحساب والنص ملتقطين وقت الكتابة،
    // فتبديل حساب ما يخلطش المسودات.
    const pending = { accountId: userId, text };
    pendingDraftRef.current = pending;
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      draftTimerRef.current = null;
      if (pendingDraftRef.current === pending) pendingDraftRef.current = null;
      void saveDraft(pending.accountId, 'support-ticket', pending.text);
    }, 500);
  };

  /** التذكرة اتحفظت: المسودة تتمسح وما ترجعش بحفظ مؤجل أو عند الخروج. */
  const clearSentDraft = () => {
    sentRef.current = true;
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    pendingDraftRef.current = null;
    if (userId) void clearDraft(userId, 'support-ticket');
  };

  const loadTickets = useCallback(async () => {
    if (!userId) return;
    const seq = ++loadSeqRef.current;
    setTicketsState('loading');
    try {
      const { data, error } = await supabase
        .from('support_tickets')
        .select('id, category, body, status, admin_reply, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(20);
      if (seq !== loadSeqRef.current) return;
      if (error) throw error;
      setTickets((data ?? []) as Ticket[]);
      setTicketsState('ready');
    } catch {
      if (seq === loadSeqRef.current) setTicketsState('error');
    }
  }, [userId]);

  useEffect(() => {
    // تحميل تذاكر المستخدم عند الفتح (نمط جلب بيانات قياسي)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadTickets();
  }, [loadTickets]);

  const catLabel = (c: string) =>
    c === 'technical'
      ? t('support.catTechnical')
      : c === 'report'
        ? t('support.catReport')
        : c === 'ban_appeal'
          ? t('support.catBanAppeal')
          : c === 'suggestion'
            ? t('support.catSuggestion')
            : t('support.catOther');

  const statusLabel = (s: string) =>
    s === 'open'
      ? t('support.statusOpen')
      : s === 'answered'
        ? t('support.statusAnswered')
        : t('support.statusClosed');

  const send = async () => {
    if (!userId) {
      appAlert(t('common.error'), t('common.loadFailed'));
      return;
    }
    const text = body.trim();
    if (text.length < 10) {
      appAlert(t('common.error'), t('support.tooShort'));
      return;
    }
    setSending(true);
    const { data, error } = await supabase
      .from('support_tickets')
      .insert({ user_id: userId, category, body: text })
      .select('id')
      .single();
    if (error || !data) {
      setSending(false);
      const msg = (error as { message?: string })?.message ?? '';
      appAlert(
        t('common.error'),
        msg.includes('support_ticket_daily_limit')
          ? t('support.limitReached')
          : t('support.error'),
      );
      return;
    }
    // التذكرة محفوظة — إيميل الإشعار اختياري (فشله مش بيفشّلها)
    let emailed = true;
    try {
      const { data: fnData } = await supabase.functions.invoke('support-email', {
        body: { ticket_id: (data as { id: string }).id },
      });
      emailed = (fnData as { emailed?: boolean } | null)?.emailed !== false;
    } catch {
      emailed = false;
    }
    setSending(false);
    clearSentDraft();
    bodyRef.current = '';
    setBody('');
    appAlert(t('common.success'), emailed ? t('support.sent') : t('support.sentEmailFailed'));
    void loadTickets();
  };

  return (
    <Screen title={t('support.title')}>
      <KeyboardAwareScrollView bottomOffset={24} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Text style={styles.section}>{t('support.category')}</Text>
        <View>
          <View style={styles.chips}>
            {CATEGORIES.map((c) => (
              <TouchableOpacity
                key={c}
                style={[styles.chip, category === c && styles.chipActive]}
                onPress={() => setCategory(c)}>
                <Text
                  style={{
                    color: category === c ? colors.onPrimary : colors.text,
                    fontSize: fonts.sizes.sm,
                  }}>
                  {catLabel(c)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
        <Text style={styles.section}>{t('support.bodyLabel')}</Text>
        <View>
          <TextInput
            style={styles.input}
            value={body}
            onChangeText={onChangeBody}
            placeholder={t('support.bodyPlaceholder')}
            placeholderTextColor={colors.faint}
            multiline
            maxLength={2000}
          />
        </View>
        <View style={{ marginTop: spacing.lg }}>
          <NeonButton
            title={sending ? '...' : t('support.send')}
            disabled={sending}
            onPress={() => void send()}
          />
        </View>
        <Text style={styles.section}>{t('support.myTickets')}</Text>
        {!userId ? (
          authLoading && !profileError ? (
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
          )
        ) : ticketsState === 'loading' && tickets.length === 0 ? (
          <View style={styles.stateRow}>
            <ActivityIndicator color={colors.primary} />
            <Text style={styles.empty}>{t('common.loading')}</Text>
          </View>
        ) : ticketsState === 'error' && tickets.length === 0 ? (
          <RetryState
            icon="cloud-offline-outline"
            text={t('common.loadFailed')}
            onRetry={() => void loadTickets()}
          />
        ) : ticketsState === 'ready' && tickets.length === 0 ? (
          <Text style={styles.empty}>{t('support.empty')}</Text>
        ) : (
          <>
            {ticketsState === 'loading' ? (
              <View style={styles.stateRow}>
                <ActivityIndicator color={colors.primary} size="small" />
                <Text style={styles.empty}>{t('common.loading')}</Text>
              </View>
            ) : null}
            {ticketsState === 'error' ? (
              <RetryState
                icon="cloud-offline-outline"
                text={t('common.loadFailed')}
                onRetry={() => void loadTickets()}
              />
            ) : null}
            {tickets.map((tk) => (
            <View key={tk.id} style={styles.ticketRow}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>
                {catLabel(tk.category)} — {statusLabel(tk.status)}
              </Text>
              <Text style={styles.meta}>
                {formatTimeAr(tk.created_at, 'relative')}
              </Text>
              <Text style={{ color: colors.text }}>{tk.body}</Text>
              {tk.admin_reply ? (
                <Text style={{ color: colors.muted, marginTop: spacing.sm }}>
                  {t('support.adminReply')}: {tk.admin_reply}
                </Text>
              ) : null}
            </View>
            ))}
          </>
        )}
        <View style={{ height: spacing.xxl }} />
      </KeyboardAwareScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    section: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      fontWeight: fonts.weights.bold,
      marginTop: spacing.lg,
      marginBottom: spacing.sm,
    },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    chip: {
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 7,
      backgroundColor: colors.glass,
    },
    ticketRow: { paddingVertical: spacing.md },
    chipActive: { backgroundColor: colors.primary },
    /** حقل الرسالة بلا إطار */
    input: {
      minHeight: 120,
      color: colors.text,
      fontSize: fonts.sizes.md,
      lineHeight: 24,
      textAlignVertical: 'top',
      backgroundColor: 'transparent',
      outlineWidth: 0,
      outlineStyle: 'none' as 'solid',
      ...({ caretColor: colors.text } as unknown as object),
    },
    empty: { color: colors.muted, paddingVertical: spacing.sm },
    stateRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingVertical: spacing.sm,
    },
    meta: { color: colors.muted, fontSize: fonts.sizes.sm, marginVertical: 2 },
  });
