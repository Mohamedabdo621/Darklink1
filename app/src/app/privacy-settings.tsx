import React from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Screen, Skeleton } from '../components/ui';
import { WebPageScroll } from '../components/WebPageScroll';
import { PrivacySettings } from '../components/PrivacySettings';
import { useAuth } from '../contexts/AuthContext';
import { spacing } from '../theme';

/** شاشة الخصوصية المخصصة — وجهة صف «الخصوصية» في الإعدادات،
 *  بدل ما يفتح تعديل الملف العام والخصوصية مدفونة تحت. نفس
 *  المكوّن اللي في تعديل الملف، بحفظ فوري على الخادم. */
export default function PrivacySettingsScreen() {
  const { t } = useTranslation();
  const { profile } = useAuth();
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
        <View style={{ height: spacing.xxl }} />
      </WebPageScroll>
    </Screen>
  );
}
