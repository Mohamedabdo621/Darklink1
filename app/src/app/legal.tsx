import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Screen } from '../components/ui';
import { fonts, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
const PRIVACY_AR = `سياسة الخصوصية — DARKLINK

١. هويتك: عند اختيار الوضع المجهول لا نعرض اسمك الحقيقي أو بريدك لأي مستخدم آخر، في التطبيق أو عبر واجهات البرمجة. يظهر للآخرين اسمك المستعار فقط.
٢. بياناتك: نخزن بريدك وملفك ورسائلك لتشغيل الخدمة فقط، ولا نبيع بياناتك.
٣. الوسائط: الصور والرسائل الصوتية مخزنة في مساحات خاصة لا يصل إليها إلا أطراف المحادثة.
٤. التشفير: رسائل المحادثات الفردية (نص وصوت وصور) مشفرة طرف لطرف — مفاتيح التشفير على موبايلك بس، ومحادثات المساعد الذكي والفريق مش مشفرة.
٥. الحذف: يمكنك حذف حسابك من الإعدادات، ويُحذف ملفك وبياناتك المرتبطة نهائيًا.

شروط الاستخدام

١. يمنع إساءة الاستخدام أو انتحال الشخصية أو مضايقة المستخدمين؛ استخدم الحظر والإبلاغ.`;

const PRIVACY_EN = `Privacy Policy — DARKLINK

1. Your identity: In Anonymous mode we never expose your real name or email to any other user, in the app or via the API. Others only see your alias.
2. Your data: We store your email, profile and messages only to operate the service. We do not sell your data.
3. Media: Photos and voice notes live in private storage accessible only to conversation participants.
4. Encryption: One-to-one chat messages (text, voice and photos) are end-to-end encrypted — encryption keys stay on your phone only; AI assistant and team chats are not encrypted.
5. Deletion: You can delete your account from Settings; your profile and linked data are permanently removed.

Terms of Use

1. Abuse, impersonation and harassment are prohibited; use block and report.`;

export default function Legal() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const ar = true; // تُعرض النصوص حسب لغة الواجهة عند النشر — حاليًا العربية افتراضيًا
  return (
    <Screen>
      <ScrollView showsVerticalScrollIndicator={false}>
        <View style={{ alignItems: 'center', marginVertical: spacing.md }}>
          <Ionicons name="document-text-outline" size={48} color={colors.muted} />
        </View>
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
