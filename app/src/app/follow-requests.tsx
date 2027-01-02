import React, { useCallback, useState, useMemo } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { isAppRTL } from '../lib/direction';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { RetryState, Screen, Skeleton } from '../components/ui';
import { Avatar } from '../components/Avatar';
import { appAlert } from '../lib/dialog';
import { supabase } from '../lib/supabase';
import { avatarSignedUrl } from '../services/profile';
import { refreshFollowRequestsCount } from '../lib/badges/useFollowRequestsCount';
import { fonts, radius, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';

/** صف من list_follow_requests */
interface FollowRequest {
  user_id: string;
  shown_name: string;
  username: string | null;
  avatar_url: string | null;
  public_code?: string | null;
  created_at?: string;
}

/** طلبات متابعة الحساب الخاص — قبول/رفض */
export default function FollowRequests() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L = (key: string, arText: string, enText: string) =>
    t(key, { defaultValue: ar ? arText : enText });
  const [rows, setRows] = useState<FollowRequest[]>([]);
  const [avatars, setAvatars] = useState<Record<string, string | null>>({});
  const [loaded, setLoaded] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  /** فشل تحميل — خطأ صادق مع إعادة محاولة، مش «لا طلبات» */
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('list_follow_requests');
    if (error || !Array.isArray(data)) {
      // الصفوف المعروضة تفضل؛ بلا صفوف، خطأ صريح + إعادة محاولة
      setLoadError(true);
      setLoaded(true);
      return;
    }
    const list = data as FollowRequest[];
    setRows(list);
    const entries = await Promise.all(
      list.map(
        async (r) =>
          [r.user_id, await avatarSignedUrl(r.avatar_url).catch(() => null)] as const,
      ),
    );
    setAvatars(Object.fromEntries(entries));
    setLoadError(false);
    setLoaded(true);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const decide = async (requesterId: string, accept: boolean) => {
    if (busyId) return;
    setBusyId(requesterId);
    const { error } = await supabase.rpc('decide_follow_request', {
      p_requester: requesterId,
      p_accept: accept,
    });
    setBusyId(null);
    if (error) {
      appAlert(t('common.error'), t('misc.followRequestFailed'));
      void load();
      return;
    }
    setRows((prev) => prev.filter((r) => r.user_id !== requesterId));
    // الشارات (التبويب/⋮/الصف) تنقص على طول
    void refreshFollowRequestsCount();
  };

  return (
    <Screen>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={10}>
          <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.title}>
          {L('privacy.followRequests', 'طلبات المتابعة', 'Follow requests')}
        </Text>
        <View style={{ width: 24 }} />
      </View>

      <ScrollView showsVerticalScrollIndicator={false}>
        {!loaded ? (
          <View>
            {[0, 1, 2].map((i) => (
              <View key={i} style={styles.row}>
                <Skeleton circle height={46} width={46} />
                <Skeleton height={16} width="50%" />
              </View>
            ))}
          </View>
        ) : rows.length === 0 && loadError ? (
          <RetryState
            icon="cloud-offline-outline"
            text={t('common.loadFailed')}
            onRetry={() => void load()}
          />
        ) : rows.length === 0 ? (
          <View style={styles.emptyWrap}>
            <Ionicons name="person-add-outline" size={36} color={colors.faint} />
            <Text style={styles.empty}>
              {L('privacy.noFollowRequests', 'لا طلبات متابعة', 'No follow requests')}
            </Text>
          </View>
        ) : (
          rows.map((r) => (
            <View key={r.user_id} style={styles.row}>
              <TouchableOpacity
                style={styles.person}
                onPress={() =>
                  router.push({
                    pathname: '/user/[id]',
                    params: { id: r.public_code ?? r.user_id },
                  })
                }>
                <Avatar uri={avatars[r.user_id]} name={r.shown_name} size={46} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.name} numberOfLines={1}>
                    {r.shown_name}
                  </Text>
                  {r.username ? <Text style={styles.sub}>@{r.username}</Text> : null}
                </View>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={busyId === r.user_id}
                onPress={() => void decide(r.user_id, true)}
                style={[styles.acceptBtn, busyId === r.user_id && { opacity: 0.5 }]}>
                <Text style={styles.acceptText}>
                  {L('privacy.accept', 'قبول', 'Accept')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={busyId === r.user_id}
                onPress={() => void decide(r.user_id, false)}
                style={[styles.rejectBtn, busyId === r.user_id && { opacity: 0.5 }]}>
                <Text style={styles.rejectText}>
                  {L('privacy.reject', 'رفض', 'Reject')}
                </Text>
              </TouchableOpacity>
            </View>
          ))
        )}
      </ScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginVertical: spacing.md,
  },
  title: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
  emptyWrap: { alignItems: 'center', marginTop: spacing.xxl, gap: spacing.sm },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    fontSize: fonts.sizes.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
  person: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  name: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  sub: { color: colors.faint, fontSize: fonts.sizes.sm, marginTop: 2 },
  acceptBtn: {
    backgroundColor: colors.primary,
    borderRadius: radius.full,
    paddingHorizontal: 16,
    // هدف لمس ≥44 — الحبة أطول سنة جوه صف أطول منها أصلًا
    paddingVertical: 13,
  },
  acceptText: { color: colors.onPrimary, fontWeight: '700', fontSize: fonts.sizes.sm },
  rejectBtn: {
    backgroundColor: colors.glass,
    borderRadius: radius.full,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  rejectText: { color: colors.muted, fontWeight: '700', fontSize: fonts.sizes.sm },
});
