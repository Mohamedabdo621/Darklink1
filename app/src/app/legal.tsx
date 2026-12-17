import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Screen } from '../components/ui';
import { fonts, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
const PRIVACY_AR = `سياسة الخصوصية — DARKLINK

١. هويتك: لا نعرض اسمك الحقيقي أو بريدك لأي مستخدم آخر، في التطبيق أو عبر واجهات البرمجة. يظهر للآخرين الاسم الذي اخترته فقط.
٢. بياناتك: نخزن بريدك وملفك ورسائلك لتشغيل الخدمة فقط، ولا نبيع بياناتك.
٣. الوسائط: الصور والرسائل الصوتية مخزنة في مساحات خاصة لا يصل إليها إلا أطراف المحادثة.
٤. المراسلة: رسائل المحادثات فورية ومش مشفرة طرف لطرف حاليًا، وبتتخزن على خوادم Supabase عشان توصل وتظهر عند الطرفين.
٥. الحذف: يمكنك حذف حسابك من الإعدادات، ويُحذف ملفك وبياناتك المرتبطة نهائيًا.

شروط الاستخدام

١. يمنع إساءة الاستخدام أو انتحال الشخصية أو مضايقة المستخدمين؛ استخدم الحظر والإبلاغ.`;

const PRIVACY_EN = `Privacy Policy — DARKLINK

1. Your identity: We never expose your real name or email to any other user, in the app or via the API. Others only see the name you chose.
2. Your data: We store your email, profile and messages only to operate the service. We do not sell your data.
3. Media: Photos and voice notes live in private storage accessible only to conversation participants.
4. Messaging: Chat messages are instant and are not end-to-end encrypted right now; they are stored on Supabase servers so they can reach and appear for both people.
5. Deletion: You can delete your account from Settings; your profile and linked data are permanently removed.

Terms of Use

1. Abuse, impersonation and harassment are prohibited; use block and report.`;

export default function Legal() {
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const ar = i18n.language?.startsWith('ar');
  return (
    <Screen title={t('settings.legal')}>
      <ScrollView showsVerticalScrollIndicator={false}>
        <Text style={styles.body}>{ar ? PRIVACY_AR : PRIVACY_EN}</Text>
      </ScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  body: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    lineHeight: 26,
    marginBottom: spacing.xxl,
  },
});
