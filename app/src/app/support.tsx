import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { appAlert } from '../lib/dialog';
import { supabase } from '../lib/supabase';
import { withTimeout } from '../lib/withTimeout';
import { LoadError } from '../components/LoadError';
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
  const { t, i18n } = useTranslation();
  const { profile, session, suspended } = useAuth();
  // الموقوف profile بتاعه null (AuthContext بيخفيه) — الاستئناف
  // لازم يشتغل بمعرّف الجلسة نفسه (profiles.id = auth user id).
  const myId = profile?.id ?? session?.user.id ?? null;
  const [category, setCategory] = useState<Category>(
    suspended ? 'ban_appeal' : 'technical',
  );
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loadError, setLoadError] = useState(false);
  const sendingRef = useRef(false);

  const loadTickets = useCallback(async () => {
    if (!myId) return;
    try {
      const { data, error } = await withTimeout(
        supabase
          .from('support_tickets')
          .select('id, category, body, status, admin_reply, created_at')
          .eq('user_id', myId)
          .order('created_at', { ascending: false })
          .limit(20),
        10_000,
        'support-tickets',
      );
      if (error) {
        setLoadError(true);
        return;
      }
      setLoadError(false);
      setTickets((data ?? []) as Ticket[]);
    } catch {
      setLoadError(true);
    }
  }, [myId]);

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
    if (!myId || sendingRef.current) return;
    const text = body.trim();
    if (text.length < 10) {
      appAlert(t('common.error'), t('support.tooShort'));
      return;
    }
    sendingRef.current = true;
    setSending(true);
    let data: { id: string } | null = null;
    let error: { message?: string } | null = null;
    try {
      const res = await withTimeout(
        supabase
          .from('support_tickets')
          .insert({ user_id: myId, category, body: text })
          .select('id')
          .single(),
        15_000,
        'support-send',
      );
      data = res.data as { id: string } | null;
      error = res.error as { message?: string } | null;
    } catch {
      error = { message: 'timeout' };
    }
    if (error || !data) {
      sendingRef.current = false;
      setSending(false);
      const msg = error?.message ?? '';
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
    sendingRef.current = false;
    setSending(false);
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
            onChangeText={setBody}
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
        {loadError ? (
          <LoadError compact onRetry={() => void loadTickets()} />
        ) : tickets.length === 0 ? (
          <Text style={styles.empty}>{t('support.empty')}</Text>
        ) : (
          tickets.map((tk) => (
            <View key={tk.id} style={styles.ticketRow}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>
                {catLabel(tk.category)} — {statusLabel(tk.status)}
              </Text>
              <Text style={styles.meta}>
                {new Date(tk.created_at).toLocaleString(
                  i18n.language === 'ar' ? 'ar-EG' : 'en-GB',
                )}
              </Text>
              <Text style={{ color: colors.text }}>{tk.body}</Text>
              {tk.admin_reply ? (
                <Text style={{ color: colors.muted, marginTop: spacing.sm }}>
                  {t('support.adminReply')}: {tk.admin_reply}
                </Text>
              ) : null}
            </View>
          ))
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
    meta: { color: colors.muted, fontSize: fonts.sizes.sm, marginVertical: 2 },
  });
