import React, { useEffect, useMemo, useState } from 'react';
import {
  Animated,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, radius, spacing } from '../theme';

/**
 * ورقة «+»: منشور / ريلز / ستوري — بلا صف إلغاء.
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
  const [translateY] = useState(() => new Animated.Value(320));
  const [closingRef] = useState(() => ({ current: false }));

  useEffect(() => {
    if (!visible) return;
    closingRef.current = false;
    translateY.setValue(320);
    Animated.spring(translateY, {
      toValue: 0,
      useNativeDriver: true,
      damping: 26,
      stiffness: 260,
      mass: 0.9,
    }).start();
  }, [visible, translateY, closingRef]);

  const close = (then?: () => void) => {
    if (closingRef.current) return;
    closingRef.current = true;
    Animated.timing(translateY, {
      toValue: 340,
      duration: 200,
      useNativeDriver: true,
    }).start(() => {
      onClose();
      then?.();
    });
  };

  // سحب لتحت: الورقة بتتبع الصباع، ولو عدّت الحد أو السرعة عالية
  // بتكمل نزول وتقفل، وإلا بترجع مكانها بنابض
  // كولباكات السحب بتتنفذ عند اللمس مش أثناء الريندر — نفس استثناء
  // سحب عارض الستوري في المشروع
  /* eslint-disable react-hooks/refs */
  const [pan] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderMove: (_e, g) => {
        if (g.dy > 0) translateY.setValue(g.dy);
      },
      onPanResponderRelease: (_e, g) => {
        if (g.dy > 80 || g.vy > 0.6) {
          close();
        } else {
          Animated.spring(translateY, {
            toValue: 0,
            useNativeDriver: true,
            damping: 26,
            stiffness: 260,
            mass: 0.9,
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(translateY, {
          toValue: 0,
          useNativeDriver: true,
          damping: 26,
          stiffness: 260,
          mass: 0.9,
        }).start();
      },
    }),
  );
  /* eslint-enable react-hooks/refs */

  if (!visible) return null;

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
      key: 'reel',
      icon: 'play-circle-outline',
      label: t('reels.reel'),
      go: () =>
        router.push({ pathname: '/create-media', params: { destination: 'reel' } }),
    },
    {
      key: 'story',
      icon: 'camera-outline',
      label: t('reels.story'),
      go: () => router.push('/story-new'),
    },
  ];

  return (
    <Modal transparent visible animationType="fade" onRequestClose={() => close()}>
      <Pressable style={styles.backdrop} onPress={() => close()}>
        <Animated.View
          style={[styles.sheet, { transform: [{ translateY }] }]}
          {...pan.panHandlers}>
          <Pressable onPress={() => {}}>
            <View style={styles.grabHandle} />
            <View style={{ paddingBottom: insets.bottom }}>
              {rows.map((r, i) => (
                <TouchableOpacity
                  key={r.key}
                  style={[styles.row, i > 0 && styles.rowDivider]}
                  onPress={() => close(r.go)}>
                  <Ionicons name={r.icon} size={24} color={colors.text} />
                  <Text style={styles.rowText}>{r.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: colors.backdrop,
      justifyContent: 'flex-end',
      ...(Platform.OS === 'web'
        ? ({
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
          } as unknown as ViewStyle)
        : null),
    },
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
    grabHandle: {
      width: 44,
      height: 5,
      borderRadius: radius.full,
      backgroundColor: colors.sheetHandle,
      alignSelf: 'center',
      marginBottom: spacing.md,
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
