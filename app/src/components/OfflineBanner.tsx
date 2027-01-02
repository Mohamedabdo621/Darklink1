// DARKLINK — شريط أوفلاين هادي: بيظهر فوق لما الاتصال يقطع
// وبيختفي لوحده أول ما يرجع. بلا تنبيه وبلا زر — حل صامت.
import NetInfo from '@react-native-community/netinfo';
import Ionicons from '@expo/vector-icons/Ionicons';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Animated, Platform, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../contexts/ThemeContext';
import { fonts, spacing } from '../theme';

export function OfflineBanner() {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [offline, setOffline] = useState(false);
  const [anim] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const unsub = NetInfo.addEventListener((state) => {
      setOffline(state.isConnected === false);
    });
    return unsub;
  }, []);

  useEffect(() => {
    Animated.timing(anim, {
      toValue: offline ? 1 : 0,
      duration: 260,
      useNativeDriver: true,
    }).start();
  }, [offline, anim]);

  if (Platform.OS === 'web') return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: insets.top + spacing.sm,
        alignSelf: 'center',
        zIndex: 60,
        opacity: anim,
        transform: [
          {
            translateY: anim.interpolate({
              inputRange: [0, 1],
              outputRange: [-14, 0],
            }),
          },
        ],
      }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingHorizontal: 14,
          paddingVertical: 8,
          borderRadius: 999,
          backgroundColor: colors.sheet,
          borderWidth: 1,
          borderColor: colors.stroke,
        }}>
        <Ionicons name="cloud-offline-outline" size={15} color={colors.muted} />
        <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm }}>
          {t('chat.offlineNotice')}
        </Text>
      </View>
    </Animated.View>
  );
}
