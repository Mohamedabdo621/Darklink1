// DARKLINK — صف محادثة (إعادة تصميم 2026-12-11)
// نموذج واتساب: أفاتار (أو حرف أول)، اسم، معاينة آخر رسالة مع
// علامات القراءة، وقت، شارة عدد غير المقروء، وأيقونتا تثبيت/كتم.
// RTL: الأفاتار في البداية (يمين) والوقت في النهاية (شمال).
// الصفوف غير المقروءة بخط عريض؛ المحدد بخلفية tint + علامة ✓.
import React, { useMemo } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { Avatar } from './Avatar';
import { useTheme } from '../contexts/ThemeContext';
import { fonts, radius, spacing, type ThemeColors } from '../theme';
import type { PublicProfile } from '../lib/types';

export interface ChatRowData {
  /** id شات الهوية الحالية — null لو لسه متعملش (صف جديد: الضغطة بتنشئه) */
  conversationId: string | null;
  /** الطرف التاني — مفتاح تجميع الصف (صف واحد لكل زوج) */
  otherId: string;
  other: PublicProfile | null;
  avatar: string | null;
  preview: string;
  time: string;
  /** آخر نشاط للترتيب (ISO) — لصف جديد: آخر نشاط للزوج في أي نطاق */
  sortTime: string;
  unread: number;
  mine: boolean;
  pinned: boolean;
  muted: boolean;
  /** وقت قراءة آخر رسالة (null لو متقريتش) — لعلامات القراءة */
  lastReadAt: string | null;
  /** وقت تسليم آخر رسالة (null لو متسلمتش) — لعلامات القراءة */
  lastDeliveredAt: string | null;
}

/** مفتاح الصف — الشات نفسه أو معرّف مؤقت لصف لسه متعملش. */
export function chatRowKey(r: ChatRowData): string {
  return r.conversationId ?? `pending:${r.otherId}`;
}

/** علامات قراءة آخر رسالة (item 55 — نفس منطق شاشة الشات):
 *  1 رمادية = تم الإرسال، 2 رمادية = تم التسليم، 2 لافندر = اتقرات. */
function RowTicks({
  readAt,
  deliveredAt,
}: {
  readAt?: string | null;
  deliveredAt?: string | null;
}) {
  const { colors } = useTheme();
  if (!readAt && !deliveredAt) {
    return <Ionicons name="checkmark" size={14} color={colors.faint} />;
  }
  if (!readAt) {
    return <Ionicons name="checkmark-done" size={14} color={colors.faint} />;
  }
  return <Ionicons name="checkmark-done" size={14} color={colors.primaryCalm} />;
}

/** سهم تلميح السحب — مخفي تمامًا عند الراحة (progress = 0)، وبيظهر
 *  بالتدريج مع السحب بس (نفس نمط أسهم الرد في الشات) — عشان مع
 *  الصفوف الإزاز لون السهم مايبوظش شكل الصف وهو ساكن. */
function RowChevron({
  progress,
  color,
}: {
  progress: SharedValue<number>;
  color: string;
}) {
  const fade = useAnimatedStyle(() => ({ opacity: progress.value }));
  return (
    <Animated.View style={fade}>
      <Ionicons name="chevron-back" size={20} color={color} />
    </Animated.View>
  );
}

export const ChatRow = React.memo(function ChatRow({
  item,
  selected,
  desktopSelected,
  hovered,
  dragProgress,
  onPress,
  onLongPress,
  onAvatarLongPress,
  onHoverIn,
  onHoverOut,
}: {
  item: ChatRowData;
  selected: boolean;
  desktopSelected?: boolean;
  hovered?: boolean;
  dragProgress: SharedValue<number>;
  onPress: () => void;
  onLongPress: () => void;
  /** undefined = مفيش معاينة أفاتار (ديسكتوب ويب — المعاينة بتدفع
   *  مسار وبتكسر الـ master-detail) */
  onAvatarLongPress?: () => void;
  onHoverIn?: () => void;
  onHoverOut?: () => void;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const unread = item.unread > 0;
  return (
    <Pressable
      style={({ pressed }) => [
        styles.row,
        selected && styles.rowSelected,
        desktopSelected && styles.rowDesktopSelected,
        hovered && styles.rowHover,
        pressed && { opacity: 0.75 },
      ]}
      onHoverIn={onHoverIn}
      onHoverOut={onHoverOut}
      onLongPress={onLongPress}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={item.other?.shown_name ?? ''}>
      <Pressable
        onPress={onPress}
        onLongPress={onAvatarLongPress}
        delayLongPress={350}
        hitSlop={4}
        disabled={!onAvatarLongPress}>
        <View>
          <Avatar uri={item.avatar} name={item.other?.shown_name} size={56} />
          {selected ? (
            <View style={styles.checkBadge}>
              <Ionicons name="checkmark" size={13} color={colors.onPrimary} />
            </View>
          ) : null}
        </View>
      </Pressable>
      <View style={{ flex: 1 }}>
        <View style={styles.nameRow}>
          <Text style={[styles.name, unread && styles.nameUnread]} numberOfLines={1}>
            {item.other?.shown_name ?? '—'}
          </Text>
          {item.pinned ? (
            <Ionicons name="pin" size={13} color={colors.accent} />
          ) : null}
        </View>
        <View style={styles.previewRow}>
          {item.mine && item.preview ? (
            <RowTicks readAt={item.lastReadAt} deliveredAt={item.lastDeliveredAt} />
          ) : null}
          <Text
            style={[
              styles.preview,
              unread && styles.previewUnread,
              !item.preview && styles.previewEmpty,
            ]}
            numberOfLines={1}>
            {item.mine && item.preview ? t('chats.you') : ''}
            {item.preview || t('chats.noMessages')}
          </Text>
        </View>
      </View>
      <View style={styles.endCol}>
        <Text style={styles.time}>{item.time}</Text>
        {item.unread > 0 ? (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{item.unread}</Text>
          </View>
        ) : item.muted ? (
          <Ionicons name="volume-off" size={15} color={colors.muted} />
        ) : null}
      </View>
      <RowChevron progress={dragProgress} color={colors.muted} />
    </Pressable>
  );
});

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    /** صف عادي — فاصل شعري بس، من غير حدود/إزاز/زوايا */
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingVertical: 12,
      paddingHorizontal: spacing.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.stroke,
    },
    /** الصف المحدد في وضع التحديد — خلفية tint لافندر */
    rowSelected: {
      backgroundColor: colors.tint,
    },
    /** الصف المختار في الـ master-detail على الديسكتوب */
    rowDesktopSelected: {
      backgroundColor: colors.card,
    },
    /** hover على الويب بس */
    rowHover: {
      backgroundColor: colors.glassStrong,
    },
    checkBadge: {
      position: 'absolute',
      bottom: 0,
      end: 0,
      width: 20,
      height: 20,
      borderRadius: 10,
      backgroundColor: colors.accent,
      borderWidth: 2,
      borderColor: colors.bg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    nameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    name: {
      color: colors.text,
      fontSize: 16,
      fontWeight: fonts.weights.medium,
      fontFamily: fonts.family.arabic,
    },
    nameUnread: {
      fontWeight: fonts.weights.bold,
    },
    previewRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginTop: 2,
    },
    preview: {
      color: colors.muted,
      fontSize: fonts.sizes.md,
      fontFamily: fonts.family.arabic,
      flexShrink: 1,
    },
    previewUnread: {
      color: colors.text,
      fontWeight: fonts.weights.medium,
    },
    previewEmpty: { color: colors.faint },
    endCol: {
      alignItems: 'flex-end',
      gap: 5,
    },
    time: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      fontFamily: fonts.family.arabic,
    },
    /** شارة غير المقروء — لافندر */
    badge: {
      borderRadius: radius.full,
      minWidth: 20,
      height: 20,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 5,
      backgroundColor: colors.primaryCalm,
    },
    badgeText: {
      color: colors.onPrimary,
      fontSize: fonts.sizes.xs,
      fontWeight: '700',
    },
  });
