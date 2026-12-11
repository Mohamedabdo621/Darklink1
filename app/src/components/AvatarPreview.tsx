// DARKLINK — بطاقة معاينة سريعة للأفاتار (إعادة تصميم 2026-12-11)
// نموذج واتساب: الضغطة المطوّلة على الأفاتار بتفتح بطاقة فيها
// الصورة والاسم + زراري مراسلة / عرض الملف.
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Avatar } from './Avatar';
import { BottomSheet } from './BottomSheet';
import { NeonButton } from './ui';
import { appAlert } from '../lib/dialog';
import { getOrCreateConversation } from '../services/chat';
import { useTheme } from '../contexts/ThemeContext';
import { fonts, spacing } from '../theme';

export function AvatarPreview({
  visible,
  onClose,
  name,
  avatarUrl,
  userId,
}: {
  visible: boolean;
  onClose: () => void;
  name?: string | null;
  avatarUrl?: string | null;
  userId: string;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);

  const openChat = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const convId = await getOrCreateConversation(userId);
      if (!convId) {
        appAlert(t('common.error'), t('common.error'));
        return;
      }
      onClose();
      router.push({ pathname: '/chat/[id]', params: { id: convId } });
    } finally {
      setBusy(false);
    }
  };

  const openProfile = () => {
    onClose();
    router.push({ pathname: '/user/[id]', params: { id: userId } });
  };

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <View style={styles.body}>
        <Avatar uri={avatarUrl} name={name} size={96} />
        <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
          {name ?? '—'}
        </Text>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <NeonButton
              title={t('home.message')}
              icon="chatbubble-outline"
              onPress={() => void openChat()}
              loading={busy}
            />
          </View>
          <View style={{ flex: 1 }}>
            <NeonButton
              title={t('home.viewProfile')}
              icon="person-outline"
              variant="ghost"
              onPress={openProfile}
            />
          </View>
        </View>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { alignItems: 'center', gap: spacing.sm, paddingBottom: spacing.sm },
  name: {
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    fontFamily: fonts.family.arabic,
    marginTop: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.md,
    alignSelf: 'stretch',
  },
});
