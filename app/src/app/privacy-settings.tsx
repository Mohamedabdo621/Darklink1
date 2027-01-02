import React, { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Screen, Skeleton } from '../components/ui';
import { WebPageScroll } from '../components/WebPageScroll';
import { PrivacySettings } from '../components/PrivacySettings';
import { useAuth } from '../contexts/AuthContext';
import { spacing } from '../theme';
import { useTheme } from '../contexts/ThemeContext';
import {
  analyticsConfigured,
  analyticsConsent,
  setAnalyticsConsent,
} from '../lib/system/analytics';

/** شاشة الخصوصية المخصصة — وجهة صف «الخصوصية» في الإعدادات،
 *  بدل ما يفتح تعديل الملف العام والخصوصية مدفونة تحت. نفس
 *  المكوّن اللي في تعديل الملف، بحفظ فوري على الخادم. */
export default function PrivacySettingsScreen() {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const { colors } = useTheme();
  const [analytics, setAnalytics] = useState(analyticsConsent);
  return (
    <Screen title={t('privacy.title')}>
      <WebPageScroll showsVerticalScrollIndicator={false}>
        {profile ? (
          <PrivacySettings key={profile.id} profile={profile} />
        ) : (
          <View>
            <Skeleton height={52} style={{ marginTop: spacing.lg }} />
            <Skeleton height={52} style={{ marginTop: spacing.md }} />
            <Skeleton height={120} style={{ marginTop: spacing.md }} />
          </View>
        )}
        {analyticsConfigured() ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              marginTop: spacing.xl,
              gap: spacing.md,
            }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontSize: 16 }}>
                {t('privacy.analytics')}
              </Text>
              <Text style={{ color: colors.muted, marginTop: 4 }}>
                {t('privacy.analyticsDesc')}
              </Text>
            </View>
            <Switch
              value={analytics}
              onValueChange={(v) => {
                setAnalytics(v);
                setAnalyticsConsent(v);
              }}
              trackColor={{ false: colors.surfaceLight, true: colors.primary }}
              accessibilityLabel={t('privacy.analytics')}
            />
          </View>
        ) : null}
        <View style={{ height: spacing.xxl }} />
      </WebPageScroll>
    </Screen>
  );
}
