// DARKLINK — معاينة بروفايل سريعة بالضغطة المطولة: بطاقة هادية
// فيها الصورة والاسم والنبذة والعدّادات، ودوسة عليها تفتح
// البروفايل الكامل. بلا كلام تفسيري.
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../contexts/ThemeContext';
import { fetchPublicProfile } from '../services/social';
import { avatarSignedUrl } from '../services/profile';
import type { PublicProfile } from '../lib/types';
import { fonts, spacing } from '../theme';
import { Avatar } from './Avatar';
import { RollingCount } from './RollingCount';
import { Skeleton } from './Skeleton';

export function ProfilePeek({
  userId,
  onClose,
}: {
  /** معرّف أو كود عام — null يعني مقفولة */
  userId: string | null;
  onClose: () => void;
}) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState<{
    forId: string;
    profile: PublicProfile;
    avatar: string | null;
  } | null>(null);
  const profile = loaded && loaded.forId === userId ? loaded.profile : null;
  const avatar = loaded && loaded.forId === userId ? loaded.avatar : null;

  useEffect(() => {
    if (!userId) return;
    let live = true;
    fetchPublicProfile(userId)
      .then(async (p) => {
        if (!live || !p) return;
        const u = await avatarSignedUrl(p.avatar_url);
        if (live) setLoaded({ forId: userId, profile: p, avatar: u });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [userId]);

  return (
    <Modal visible={!!userId} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        style={{
          flex: 1,
          backgroundColor: 'rgba(0,0,0,0.45)',
          alignItems: 'center',
          justifyContent: 'center',
          padding: spacing.lg,
        }}
        onPress={onClose}>
        <Pressable
          onPress={() => {
            if (!userId) return;
            onClose();
            router.push({
              pathname: '/user/[id]',
              params: { id: profile?.public_code ?? userId },
            });
          }}
          style={{
            width: '100%',
            maxWidth: 340,
            borderRadius: 24,
            padding: spacing.lg,
            alignItems: 'center',
            gap: 6,
            backgroundColor: colors.sheet,
            borderWidth: 1,
            borderColor: colors.stroke,
          }}>
          {profile ? (
            <>
              <Avatar uri={avatar} name={profile.shown_name} size={76} />
              <Text
                style={{
                  color: colors.text,
                  fontSize: fonts.sizes.lg,
                  fontWeight: fonts.weights.bold,
                }}
                numberOfLines={1}>
                {profile.shown_name}
              </Text>
              {profile.username ? (
                <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm }}>
                  @{profile.username}
                </Text>
              ) : null}
              {profile.bio ? (
                <Text
                  style={{
                    color: colors.muted,
                    fontSize: fonts.sizes.sm,
                    textAlign: 'center',
                    lineHeight: 20,
                  }}
                  numberOfLines={3}>
                  {profile.bio}
                </Text>
              ) : null}
              <View style={{ flexDirection: 'row', gap: spacing.xl, marginTop: spacing.sm }}>
                <View style={{ alignItems: 'center' }}>
                  <RollingCount
                    value={profile.followers_count ?? 0}
                    style={{
                      color: colors.text,
                      fontSize: fonts.sizes.md,
                      fontWeight: fonts.weights.bold,
                    }}
                  />
                  <Text style={{ color: colors.muted, fontSize: fonts.sizes.xs }}>
                    {t('misc.followers')}
                  </Text>
                </View>
                <View style={{ alignItems: 'center' }}>
                  <RollingCount
                    value={profile.following_count ?? 0}
                    style={{
                      color: colors.text,
                      fontSize: fonts.sizes.md,
                      fontWeight: fonts.weights.bold,
                    }}
                  />
                  <Text style={{ color: colors.muted, fontSize: fonts.sizes.xs }}>
                    {t('misc.following')}
                  </Text>
                </View>
              </View>
            </>
          ) : (
            <View style={{ alignItems: 'center', gap: 10, paddingVertical: spacing.md }}>
              <Skeleton width={76} height={76} borderRadius={38} />
              <Skeleton width={120} height={16} borderRadius={8} />
              <Skeleton width={80} height={13} borderRadius={7} />
            </View>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
