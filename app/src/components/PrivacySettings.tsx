import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import Ionicons from '@expo/vector-icons/Ionicons';
import { isAppRTL } from '../lib/direction';
import { appAlert } from '../lib/dialog';
import { ToggleRow } from './ui';
import { Avatar } from './Avatar';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, radius, spacing } from '../theme';
import { supabase } from '../lib/supabase';
import { fetchFollowers, fetchFollowing } from '../services/timeline';
import { avatarSignedUrl } from '../services/profile';
import type {
  Discoverability,
  FollowUser,
  LastSeenAudience,
  OnlineAudience,
  Profile,
} from '../lib/types';

/** إعدادات الخصوصية كاملة — مكوّن واحد بيظهر في شاشة الخصوصية
 *  المخصصة (من الإعدادات) وفي تعديل الملف، بنفس الحفظ الفوري
 *  على الخادم والرجوع عند الفشل. */
function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <View style={styles.segWrap}>
      <Text style={styles.segLabel}>{label}</Text>
      <View style={styles.segRow}>
        {options.map((o) => {
          const active = o.value === value;
          return (
            <TouchableOpacity
              key={o.value}
              onPress={() => onChange(o.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${label}: ${o.label}`}
              style={[styles.segChip, active && styles.segChipActive]}>
              <Text
                style={{
                  color: active ? colors.onPrimary : colors.muted,
                  fontWeight: '700',
                  fontSize: fonts.sizes.sm,
                }}>
                {o.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}


export function PrivacySettings({ profile }: { profile: Profile }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L = (key: string, arText: string, enText: string) =>
    t(key, { defaultValue: ar ? arText : enText });
  const { refreshProfile } = useAuth();
  // الخصوصية الجديدة بس — القيم الابتدائية بتقع على الأعمدة القديمة
  // (discoverable/show_last_seen) لو الجديدة لسه فاضية عند مستخدم قديم،
  // من غير أي ضابط قديم في الواجهة.
  const [isPrivate, setIsPrivate] = useState(profile.is_private ?? false);
  const [discoverability, setDiscoverability] = useState<Discoverability>(
    profile.discoverability ?? (profile.discoverable ? 'all' : 'direct'),
  );
  const [lastSeenAudience, setLastSeenAudience] = useState<LastSeenAudience>(
    profile.last_seen_audience ?? (profile.show_last_seen ? 'all' : 'none'),
  );
  const [onlineAudience, setOnlineAudience] = useState<OnlineAudience>(
    profile.online_audience ?? 'same',
  );
  const [readReceipts, setReadReceipts] = useState(profile.read_receipts ?? true);
  const [showVisitors, setShowVisitors] = useState(profile.show_visitors ?? false);
  const [closeFriends, setCloseFriends] = useState<string[]>(profile.close_friends ?? []);
  const [friends, setFriends] = useState<FollowUser[]>([]);
  const [friendAvatars, setFriendAvatars] = useState<Record<string, string | null>>({});
  // الأصدقاء = متابعة متبادلة
  useEffect(() => {
    let live = true;
    (async () => {
      let followers: Awaited<ReturnType<typeof fetchFollowers>>;
      let following: Awaited<ReturnType<typeof fetchFollowing>>;
      try {
        [followers, following] = await Promise.all([
          fetchFollowers(profile.id),
          fetchFollowing(profile.id),
        ]);
      } catch {
        // فشل الشبكة: قائمة الأصدقاء المعروضة تفضل زي ما هي
        return;
      }
      const followingIds = new Set(following.map((f) => f.user_id));
      const mutual = followers.filter((f) => followingIds.has(f.user_id));
      if (!live) return;
      setFriends(mutual);
      const entries = await Promise.all(
        mutual.map(async (f) => [f.user_id, await avatarSignedUrl(f.avatar_url)] as const),
      );
      if (live) setFriendAvatars(Object.fromEntries(entries));
    })();
    return () => {
      live = false;
    };
  }, [profile.id]);

  /** تحديث أعمدة خصوصية — فشل = رجوع للقيمة اللي قبلها */
  const updatePrivacy = async (
    fields: Record<string, unknown>,
    revert: () => void,
  ) => {
    const { error } = await supabase
      .from('profiles')
      .update(fields)
      .eq('id', profile.id);
    if (error) {
      revert();
      appAlert(t('common.error'), t('misc.privacySaveFailed'));
      return;
    }
    await refreshProfile();
  };

  const toggleCloseFriend = async (userId: string) => {
    const prev = closeFriends;
    const next = prev.includes(userId)
      ? prev.filter((id) => id !== userId)
      : [...prev, userId];
    setCloseFriends(next);
    const { error } = await supabase.rpc('set_close_friends', { p_ids: next });
    if (error) {
      setCloseFriends(prev);
      appAlert(t('common.error'), t('misc.closeFriendsFailed'));
      return;
    }
    await refreshProfile();
  };

  return (
    <View>
      <View>
        <Segmented
          label={L('privacy.account', 'الحساب', 'Account')}
          value={isPrivate ? 'private' : 'public'}
          options={[
            { value: 'public', label: L('privacy.public', 'عام', 'Public') },
            { value: 'private', label: L('privacy.private', 'خاص', 'Private') },
          ]}
          onChange={(v) => {
            const prev = isPrivate;
            const next = v === 'private';
            setIsPrivate(next);
            void updatePrivacy({ is_private: next }, () => setIsPrivate(prev));
          }}
        />
        <Segmented
          label={L('privacy.discoverability', 'الاكتشاف', 'Discoverability')}
          value={discoverability}
          options={[
            { value: 'all', label: L('privacy.everyone', 'الكل', 'Everyone') },
            { value: 'direct', label: L('privacy.directOnly', 'مباشر فقط', 'Direct only') },
            { value: 'none', label: L('privacy.noOne', 'لا أحد', 'No one') },
          ]}
          onChange={(v) => {
            const prev = discoverability;
            setDiscoverability(v);
            void updatePrivacy({ discoverability: v }, () => setDiscoverability(prev));
          }}
        />
        <Segmented
          label={L('privacy.lastSeen', 'آخر ظهور', 'Last seen')}
          value={lastSeenAudience}
          options={[
            { value: 'all', label: L('privacy.everyone', 'الكل', 'Everyone') },
            { value: 'friends', label: L('privacy.myFriends', 'أصدقائي', 'My friends') },
            { value: 'none', label: L('privacy.noOne', 'لا أحد', 'No one') },
          ]}
          onChange={(v) => {
            const prev = lastSeenAudience;
            setLastSeenAudience(v);
            void updatePrivacy({ last_seen_audience: v }, () => setLastSeenAudience(prev));
          }}
        />
        <Segmented
          label={L('privacy.onlineNow', 'متصل الآن', 'Online now')}
          value={onlineAudience}
          options={[
            { value: 'same', label: L('privacy.sameAsLastSeen', 'نفس آخر ظهور', 'Same as last seen') },
            { value: 'all', label: L('privacy.everyone', 'الكل', 'Everyone') },
          ]}
          onChange={(v) => {
            const prev = onlineAudience;
            setOnlineAudience(v);
            void updatePrivacy({ online_audience: v }, () => setOnlineAudience(prev));
          }}
        />
        <ToggleRow
          title={L('privacy.readReceipts', 'علامات القراءة', 'Read marks')}
          desc={L(
            'privacy.readReceiptsDesc',
            'لو شغّلتها، اللي بتكلمه هيعرف إنك قريت رسالته، وإنت كمان هتعرف لما يقرأ رسايلك',
            'When on, the person you chat with knows you read their message, and you know when they read yours',
          )}
          value={readReceipts}
          onChange={(v) => {
            const prev = readReceipts;
            setReadReceipts(v);
            void updatePrivacy({ read_receipts: v }, () => setReadReceipts(prev));
          }}
        />
        <View style={styles.readMarksExample}>
          <View style={styles.readMarksBubble}>
            <Text style={styles.readMarksBubbleText}>
              {L('privacy.readReceiptsExample', 'تمام يا معلم', 'Got it')}
            </Text>
            <Ionicons
              name={readReceipts ? 'checkmark-done' : 'checkmark'}
              size={17}
              color={colors.onPrimary}
              style={styles.readMarksTick}
            />
          </View>
          <Text style={styles.readMarksNote}>
            {readReceipts
              ? L('privacy.readReceiptsOnNote', 'علامتين يعني الرسالة اتقرت', 'Two marks mean the message was read')
              : L(
                  'privacy.readReceiptsOffNote',
                  'علامة واحدة يعني الرسالة وصلت، ومحدش هيعرف إنها اتقرت',
                  'One mark means it was delivered, and no one will know it was read',
                )}
          </Text>
        </View>
        <ToggleRow
          title={L('privacy.profileVisitors', 'زوار البروفايل', 'Profile visitors')}
          value={showVisitors}
          onChange={(v) => {
            const prev = showVisitors;
            setShowVisitors(v);
            void updatePrivacy({ show_visitors: v }, () => setShowVisitors(prev));
          }}
        />
        <TouchableOpacity
          style={styles.linkRow}
          onPress={() => router.push('/follow-requests')}>
          <Text style={styles.linkRowText}>
            {L('privacy.followRequests', 'طلبات المتابعة', 'Follow requests')}
          </Text>
          <Ionicons
            name={isAppRTL() ? 'chevron-back' : 'chevron-forward'}
            size={18}
            color={colors.faint}
          />
        </TouchableOpacity>

        <Text style={[styles.sectionTitle, { marginTop: spacing.lg }]}>
          {L('privacy.closeFriends', 'أصدقاء مقربون', 'Close friends')}
        </Text>
        {friends.length === 0 ? (
          <Text style={styles.hint}>
            {L('privacy.noFriendsYet', 'لا أصدقاء بعد', 'No friends yet')}
          </Text>
        ) : (
          friends.map((f) => {
            const selected = closeFriends.includes(f.user_id);
            return (
              <TouchableOpacity
                key={f.user_id}
                style={styles.friendRow}
                onPress={() => void toggleCloseFriend(f.user_id)}>
                <Avatar uri={friendAvatars[f.user_id]} name={f.shown_name} size={46} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.friendName} numberOfLines={1}>
                    {f.shown_name}
                  </Text>
                  {f.username ? (
                    <Text style={styles.friendSub}>@{f.username}</Text>
                  ) : null}
                </View>
                <View
                  style={[
                    styles.selectCircle,
                    selected && styles.selectCircleActive,
                  ]}>
                  {selected ? (
                    <Ionicons name="checkmark" size={14} color={colors.onPrimary} />
                  ) : null}
                </View>
              </TouchableOpacity>
            );
          })
        )}
      </View>

    </View>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  sectionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    marginBottom: spacing.md,
  },
  hint: {
    color: colors.faint,
    fontSize: fonts.sizes.xs,
    marginTop: -6,
    marginBottom: spacing.md,
    // السطر كان بيتقص على اليمين: النص لازم ياخد عرض الحاوية كامل
    // ويلف على سطرين بدل ما يمتد برّاها.
    width: '100%',
    flexShrink: 1,
    flexWrap: 'wrap',
    lineHeight: 18,
  },
  segWrap: { paddingVertical: spacing.sm },
  segLabel: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.medium,
    marginBottom: spacing.sm,
  },
  segRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  segChip: {
    borderRadius: radius.full,
    paddingHorizontal: 14,
    paddingVertical: 8,
    minHeight: 44,
    justifyContent: 'center',
    backgroundColor: colors.glass,
  },
  segChipActive: { backgroundColor: colors.primary },
  readMarksExample: {
    backgroundColor: colors.glass,
    borderRadius: 20,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  readMarksBubble: {
    alignSelf: 'flex-end',
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    backgroundColor: colors.primary,
    borderRadius: 18,
    borderEndEndRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  readMarksBubbleText: { color: colors.onPrimary, fontSize: fonts.sizes.md },
  readMarksTick: { marginBottom: -2 },
  readMarksNote: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    lineHeight: 20,
    marginTop: spacing.sm,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
  },
  linkRowText: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.medium,
  },
  friendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  friendName: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
  friendSub: { color: colors.faint, fontSize: fonts.sizes.sm, marginTop: 2 },
  selectCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.faint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectCircleActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
});
