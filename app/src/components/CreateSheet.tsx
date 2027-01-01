import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SmoothSheet, SmoothStaggerItem } from './SmoothSheet';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, spacing } from '../theme';

/**
 * ورقة «+»: منشور / ستوري — بلا صف إلغاء.
 * بتقفل باللمس بره أو السحب لتحت، وبتتزحلق لتحت بسلاسة
 * (نفس سطح/مقبض/خلفية شيتات التطبيق في AppDialog).
 */
export default function CreateSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const insets = useSafeAreaInsets();

  const chosenRef = useRef(false);
  useEffect(() => {
    if (visible) chosenRef.current = false;
  }, [visible]);
  const close = (then?: () => void) => {
    if (chosenRef.current) return;
    chosenRef.current = true;
    onClose();
    // التنقل بعد ما الورقة تنزل بنعومة
    // بعد اكتمال نزول الورقة وفكّ الـ Modal (340ms) — التنقل وهي
    // لسه مفتوحة كان بيضيع تحتها على أندرويد فشاشة النشر ما تفتحش.
    if (then) setTimeout(then, 420);
  };

  const rows: {
    key: string;
    icon: React.ComponentProps<typeof Ionicons>['name'];
    label: string;
    go: () => void;
  }[] = [
    {
      key: 'post',
      icon: 'create-outline',
      label: t('create.post', { defaultValue: ar ? 'منشور' : 'Post' }),
      go: () => router.push('/compose-post'),
    },
    {
      key: 'story',
      icon: 'camera-outline',
      label: t('storyCreate.story'),
      go: () => router.push('/story-new'),
    },
  ];

  return (
    <SmoothSheet visible={visible} onClose={() => close()} sheetStyle={styles.sheet}>
      <View style={{ paddingBottom: insets.bottom }}>
        {rows.map((r, i) => (
          <SmoothStaggerItem key={r.key} index={i}>
            <TouchableOpacity
              style={[styles.row, i > 0 && styles.rowDivider]}
              onPress={() => close(r.go)}>
              <Ionicons name={r.icon} size={24} color={colors.text} />
              <Text style={styles.rowText}>{r.label}</Text>
            </TouchableOpacity>
          </SmoothStaggerItem>
        ))}
      </View>
    </SmoothSheet>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    // نفس شيت AppDialog: سطح صلب هادي، زوايا علوية بس، مقبض سحب
    sheet: {
      backgroundColor: colors.sheet,
      borderTopLeftRadius: 26,
      borderTopRightRadius: 26,
      paddingTop: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.md,
      width: '100%',
      maxWidth: 560,
      alignSelf: 'center',
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: 0.28,
      shadowRadius: 28,
      elevation: 12,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingVertical: 15,
      paddingHorizontal: spacing.xs,
      width: '100%',
    },
    rowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.divider,
    },
    rowText: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      fontWeight: fonts.weights.medium,
    },
  });
