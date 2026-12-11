import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { NeonButton, Screen } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { appAlert } from '../lib/dialog';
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
  const { t, i18n } = useTranslation();
  const { profile } = useAuth();
  const [category, setCategory] = useState<Category>('technical');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  /** البند 70: علامة اكتمال تحميل التذاكر — نص الفراغ مبيظهرش
   *  قبل ما التحميل يخلص */
  const [ticketsLoaded, setTicketsLoaded] = useState(false);

  const loadTickets = useCallback(async () => {
    if (!profile?.id) return;
    const { data } = await supabase
      .from('support_tickets')
      .select('id, category, body, status, admin_reply, created_at')
      .eq('user_id', profile.id)
      .order('created_at', { ascending: false })
      .limit(20);
    if (data) setTickets(data as Ticket[]);
    setTicketsLoaded(true);
  }, [profile]);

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
    if (!profile?.id) return;
    const text = body.trim();
    if (text.length < 10) {
      appAlert(t('common.error'), t('support.tooShort'));
      return;
    }
    setSending(true);
    const { data, error } = await supabase
      .from('support_tickets')
      .insert({ user_id: profile.id, category, body: text })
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
    setBody('');
    appAlert('✓', emailed ? t('support.sent') : t('support.sentEmailFailed'));
    void loadTickets();
  };

  return (
    <Screen title={t('support.title')}>
      <ScrollView showsVerticalScrollIndicator={false}>
        <Text style={styles.section}>{t('support.category')}</Text>
        <View style={styles.flatCard}>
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
        <View style={styles.flatCard}>
          <TextInput
            style={styles.input}
            value={body}
            onChangeText={setBody}
            placeholder={t('support.bodyPlaceholder')}
            placeholderTextColor={colors.faint}
            multiline
            maxLength={2000}
          />
          {/* البند 70: عدّاد حي + زر الإرسال معطّل تحت 10 أحرف */}
          <Text
            style={[
              styles.charCount,
              body.trim().length < 10 && body.length > 0 && { color: colors.danger },
            ]}>
            {body.length}/2000
          </Text>
          <View style={{ marginTop: spacing.sm }}>
            <NeonButton
              title={t('support.send')}
              loading={sending}
              disabled={sending || body.trim().length < 10}
              onPress={() => void send()}
            />
          </View>
        </View>
        <Text style={styles.section}>{t('support.myTickets')}</Text>
        {!ticketsLoaded ? (
          <Text style={styles.empty}>{t('common.loading')}</Text>
        ) : tickets.length === 0 ? (
          <Text style={styles.empty}>{t('support.empty')}</Text>
        ) : (
          tickets.map((tk) => (
            <View key={tk.id} style={styles.flatCard}>
              <View style={styles.ticketHead}>
                <Text style={{ color: colors.text, fontWeight: '700', flex: 1 }}>
                  {catLabel(tk.category)}
                </Text>
                {/* البند 70: شارة حالة ملوّنة — مفتوحة/تم الرد/مغلقة */}
                <View
                  style={[
                    styles.statusBadge,
                    tk.status === 'answered' && styles.statusAnswered,
                    tk.status === 'closed' && styles.statusClosed,
                  ]}>
                  <Text
                    style={[
                      styles.statusBadgeText,
                      tk.status === 'answered' && { color: colors.success },
                      tk.status === 'closed' && { color: colors.muted },
                    ]}>
                    {statusLabel(tk.status)}
                  </Text>
                </View>
              </View>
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
      </ScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
  flatCard: { backgroundColor: colors.surface, borderRadius: 16, padding: spacing.md, marginBottom: spacing.sm },
    section: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      fontWeight: fonts.weights.bold,
      marginTop: spacing.lg,
      marginBottom: spacing.sm,
    },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    chip: {
      backgroundColor: colors.surface,
      borderRadius: 999,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    input: {
      minHeight: 120,
      color: colors.text,
      fontSize: fonts.sizes.md,
      lineHeight: 24,
      textAlignVertical: 'top',
    },
    empty: { color: colors.muted, paddingVertical: spacing.sm },
    meta: { color: colors.muted, fontSize: fonts.sizes.sm, marginVertical: 2 },
    /** البند 70: عدّاد حروف الرسالة */
    charCount: {
      color: colors.faint,
      fontSize: fonts.sizes.xs,
      textAlign: 'right',
      marginTop: spacing.xs,
    },
    ticketHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    /** البند 70: شارة حالة التذكرة — بنفسجي للمفتوحة،
     *  أخضر للمجابة، رمادي للمغلقة */
    statusBadge: {
      backgroundColor: 'rgba(168,85,247,0.15)',
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 3,
    },
    statusAnswered: { backgroundColor: 'rgba(34,197,94,0.15)' },
    statusClosed: { backgroundColor: colors.surfaceLight },
    statusBadgeText: {
      color: colors.primaryBright,
      fontSize: fonts.sizes.xs,
      fontWeight: '700',
    },
  });
