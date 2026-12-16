import React, { useEffect, useRef, useState, useMemo } from 'react';
import {
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { isAppRTL } from '../lib/direction';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { appAlert } from '../lib/dialog';
import { INTEREST_KEYS, MAX_INTERESTS } from '../lib/interests';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { NeonInput, Screen, Skeleton, ToggleRow } from '../components/ui';
import { Ionicons } from '@expo/vector-icons';
import { GlassIconChip } from '../components/GlassIconButton';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../contexts/AuthContext';
import type {
  Discoverability,
  FollowUser,
  LastSeenAudience,
  OnlineAudience,
  Profile,
} from '../lib/types';
import { supabase } from '../lib/supabase';
import { fetchFollowers, fetchFollowing } from '../services/timeline';
import {
  avatarSignedUrl,
  suggestDisplayNames,
  updateMyProfile,
  uploadAvatar,
  validateDisplayName,
} from '../services/profile';
import { fonts, radius, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
const USERNAME_RE = /^[a-z0-9_.]{3,24}$/;

export default function EditProfile() {
  const { profile } = useAuth();
  if (!profile)
    return (
      <Screen>
        <View style={{ alignItems: 'center', marginTop: spacing.lg }}>
          <Skeleton circle height={96} width={96} />
        </View>
        <Skeleton height={52} style={{ marginTop: spacing.lg }} />
        <Skeleton height={52} style={{ marginTop: spacing.md }} />
        <Skeleton height={120} style={{ marginTop: spacing.md }} />
      </Screen>
    );
  return <EditProfileForm key={profile.id} profile={profile} />;
}

function calcAge(birth: Date): number {
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const m = now.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) age -= 1;
  return age;
}

/** يحوّل يوم/شهر/سنة لتاريخ ISO — ويرجع null لو التاريخ مش حقيقي (نفس complete-profile) */
function parseBirthdate(
  day: string,
  month: string,
  year: string,
): string | null {
  const d = Number(day);
  const m = Number(month);
  const y = Number(year);
  const now = new Date();
  if (!day || !month || !year) return null;
  if (d < 1 || d > 31 || m < 1 || m > 12 || y < 1900 || y > now.getFullYear()) {
    return null;
  }
  const date = new Date(y, m - 1, d);
  if (
    date.getDate() !== d ||
    date.getMonth() !== m - 1 ||
    date.getFullYear() !== y
  ) {
    return null;
  }
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const WHEEL_ITEM = 56;
const WHEEL_HEIGHT = 280;
const WHEEL_PAD = (WHEEL_HEIGHT - WHEEL_ITEM) / 2;

/** عجلة تاريخ تتلف بالإصبع — القيمة المختارة في النص دايمًا (نفس complete-profile) */
function DateWheel({
  values,
  value,
  onChange,
  flex,
  colors,
  label,
}: {
  values: number[];
  value: number;
  onChange: (v: number) => void;
  flex: number;
  colors: ThemeColors;
  label: string;
}) {
  const listRef = useRef<FlatList<number>>(null);
  const index = Math.max(0, values.indexOf(value));
  const lastIndex = useRef(index);

  // مزامنة خارجية (مثلًا اليوم اتقيّد بأيام الشهر) — من غير ما نحارب لف المستخدم
  useEffect(() => {
    if (index !== lastIndex.current) {
      lastIndex.current = index;
      listRef.current?.scrollToOffset({
        offset: index * WHEEL_ITEM,
        animated: true,
      });
    }
  }, [index]);

  const settle = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    const idx = Math.max(
      0,
      Math.min(values.length - 1, Math.round(y / WHEEL_ITEM)),
    );
    lastIndex.current = idx;
    if (values[idx] !== value) onChange(values[idx]);
    if (Math.abs(y - idx * WHEEL_ITEM) > 1) {
      listRef.current?.scrollToOffset({
        offset: idx * WHEEL_ITEM,
        animated: true,
      });
    }
  };

  return (
    <FlatList
      ref={listRef}
      data={values}
      keyExtractor={(v) => String(v)}
      style={{ flex, height: WHEEL_HEIGHT }}
      contentContainerStyle={{ paddingVertical: WHEEL_PAD }}
      showsVerticalScrollIndicator={false}
      snapToInterval={WHEEL_ITEM}
      decelerationRate="fast"
      nestedScrollEnabled
      initialScrollIndex={index}
      getItemLayout={(_, i) => ({
        length: WHEEL_ITEM,
        offset: WHEEL_ITEM * i,
        index: i,
      })}
      onMomentumScrollEnd={settle}
      onScrollEndDrag={settle}
      accessibilityLabel={label}
      renderItem={({ item, index: i }) => {
        const selected = item === value;
        return (
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => {
              lastIndex.current = i;
              onChange(item);
              listRef.current?.scrollToOffset({
                offset: i * WHEEL_ITEM,
                animated: true,
              });
            }}
            style={wheelStyles.item}>
            <Text
              style={[
                wheelStyles.itemText,
                { color: colors.faint },
                selected && {
                  color: colors.text,
                  fontSize: 25,
                  fontWeight: '900',
                },
              ]}>
              {item}
            </Text>
          </TouchableOpacity>
        );
      }}
    />
  );
}

const wheelStyles = StyleSheet.create({
  item: { height: WHEEL_ITEM, alignItems: 'center', justifyContent: 'center' },
  itemText: { fontSize: 21, fontWeight: '700' },
});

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

function EditProfileForm({ profile }: { profile: Profile }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L = (key: string, arText: string, enText: string) =>
    t(key, { defaultValue: ar ? arText : enText });
  const { refreshProfile } = useAuth();
  const [displayName, setDisplayName] = useState(profile.display_name ?? '');
  const [username, setUsername] = useState(profile.username ?? '');
  const [bio, setBio] = useState(profile.bio ?? '');
  const [avatar, setAvatar] = useState<string | null>(null);
  const [interests, setInterests] = useState<string[]>(profile.interests ?? []);
  const [busy, setBusy] = useState(false);
  const [usernameErr, setUsernameErr] = useState('');
  const [nameErr, setNameErr] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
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
  // تاريخ الميلاد بالعجلات (سنة/يوم/شهر زي complete-profile) —
  // يبدأ من المحفوظ، وبيتحفظ مع باقي الملف بنفس مسار updateMyProfile.
  const nowYear = new Date().getFullYear();
  const [day, setDay] = useState(
    () => Number(profile.birthdate?.split('-')[2]) || 1,
  );
  const [month, setMonth] = useState(
    () => Number(profile.birthdate?.split('-')[1]) || 1,
  );
  const [year, setYear] = useState(
    () => Number(profile.birthdate?.split('-')[0]) || nowYear - 20,
  );
  const [birthErr, setBirthErr] = useState('');
  const birthIso = parseBirthdate(String(day), String(month), String(year));
  const age = birthIso ? calcAge(new Date(birthIso)) : 0;
  const under16 = age < 16;
  const years = useMemo(
    () => Array.from({ length: 81 }, (_, i) => nowYear - i),
    [nowYear],
  );
  const days = useMemo(() => Array.from({ length: 31 }, (_, i) => 31 - i), []);
  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => 12 - i), []);
  // اليوم يتقيّد بعدد أيام الشهر المختار (٣٠ في فبراير يرجع لآخر يوم صحيح)
  const clampDay = (y: number, m: number) => {
    const maxDay = new Date(y, m, 0).getDate();
    if (day > maxDay) setDay(maxDay);
  };
  const [friends, setFriends] = useState<FollowUser[]>([]);
  const [friendAvatars, setFriendAvatars] = useState<Record<string, string | null>>({});
  useEffect(() => {
    let live = true;
    avatarSignedUrl(profile.avatar_url).then((u) => {
      if (live) setAvatar(u);
    });
    return () => {
      live = false;
    };
  }, [profile.avatar_url]);

  // الأصدقاء = متابعة متبادلة
  useEffect(() => {
    let live = true;
    (async () => {
      const [followers, following] = await Promise.all([
        fetchFollowers(profile.id),
        fetchFollowing(profile.id),
      ]);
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

  const pickPhoto = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });
    if (res.canceled || !res.assets[0]) return;
    setBusy(true);
    const path = await uploadAvatar(profile.id, res.assets[0].uri);
    setBusy(false);
    if (path) {
      setAvatar(res.assets[0].uri);
      await refreshProfile();
    } else {
      appAlert(t('common.error'), t('common.error'));
    }
  };

  const save = async () => {
    const uname = username.trim().toLowerCase();
    if (uname && !USERNAME_RE.test(uname)) {
      setUsernameErr(t('editProfile.usernameInvalid'));
      return;
    }
    setUsernameErr('');
    // تاريخ الميلاد: لازم تاريخ حقيقي والعمر ١٦+ (نفس قاعدة complete-profile)
    const iso = parseBirthdate(String(day), String(month), String(year));
    if (!iso) {
      setBirthErr(t('completeProfile.birthdateInvalid'));
      return;
    }
    if (calcAge(new Date(iso)) < 16) {
      setBirthErr(t('completeProfile.underage'));
      return;
    }
    setBirthErr('');
    const dname = displayName.trim();
    if (dname) {
      // الاسم المعروض ميتكررش — تحقق مسبق قبل الحفظ
      setBusy(true);
      const check = await validateDisplayName(dname, {
        displayName: profile.display_name ?? null,
        publicCode: profile.public_code ?? null,
      });
      setBusy(false);
      if (!check.ok) {
        if (check.reason === 'pattern') {
          setNameErr(t('misc.nameLooksLikeCode'));
          setSuggestions([]);
        } else {
          setNameErr(t('misc.nameTaken'));
          setSuggestions(check.suggestions ?? []);
        }
        return;
      }
      setSuggestions([]);
    }
    setNameErr('');
    setBusy(true);
    const res = await updateMyProfile(profile.id, {
      display_name: displayName.trim() || null,
      username: uname || null,
      bio: bio.trim() || null,
      interests,
      birthdate: iso,
    });
    setBusy(false);
    if (!res.ok) {
      if (res.taken) {
        if (res.takenField === 'display_name') {
          setNameErr(t('misc.nameTaken'));
          setSuggestions(await suggestDisplayNames(dname));
        } else {
          setUsernameErr(t('editProfile.usernameTaken'));
        }
      } else appAlert(t('common.error'), t('common.error'));
      return;
    }
    await refreshProfile();
    appAlert(t('common.success'), t('editProfile.saved'));
    router.back();
  };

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
      appAlert(t('common.error'), t('common.error'));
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
      appAlert(t('common.error'), t('common.error'));
      return;
    }
    await refreshProfile();
  };

  return (
    <Screen>
      {/* رجوع + عنوان + حفظ في الطرف */}
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={8}>
          <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.topTitle}>{t('editProfile.title')}</Text>
        <TouchableOpacity onPress={save} disabled={busy} hitSlop={8}>
          <Text style={[styles.saveText, busy && { opacity: 0.5 }]}>
            {t('common.save')}
          </Text>
        </TouchableOpacity>
      </View>
      <KeyboardAwareScrollView bottomOffset={24} showsVerticalScrollIndicator={false}>
        <View style={{ alignItems: 'center', marginBottom: spacing.lg }}>
          <TouchableOpacity onPress={pickPhoto}>
            <Avatar
              uri={avatar}
              name={displayName.trim() || profile.anonymous_alias}
              size={96}
            />
            <Text style={styles.changePhoto}>{t('editProfile.changePhoto')}</Text>
          </TouchableOpacity>
        </View>

        <NeonInput
          label={t('editProfile.displayName')}
          value={displayName}
          onChangeText={(v) => {
            setDisplayName(v);
            setNameErr('');
            setSuggestions([]);
          }}
          maxLength={40}
          error={nameErr}
        />
        {suggestions.length > 0 ? (
          <View style={styles.suggestRow}>
            <Text style={styles.suggestLabel}>{t('misc.availableSuggestions')}</Text>
            {suggestions.map((s) => (
              <TouchableOpacity
                key={s}
                onPress={() => {
                  setDisplayName(s);
                  setSuggestions([]);
                  setNameErr('');
                }}
                style={styles.suggestChip}>
                <Text style={styles.suggestText}>{s}</Text>
              </TouchableOpacity>
            ))}
          </View>
        ) : null}
        <NeonInput
          label={t('editProfile.username')}
          value={username}
          onChangeText={(v) => setUsername(v.toLowerCase())}
          autoCapitalize="none"
          error={usernameErr}
          placeholder="shadow_fox"
        />
        <Text style={styles.hint}>{t('editProfile.usernameHint')}</Text>
        <NeonInput
          label={t('editProfile.bio')}
          value={bio}
          onChangeText={setBio}
          multiline
          maxLength={160}
          placeholder="..."
        />

        <Text style={[styles.title, { marginTop: spacing.xl }]}>
          {t('completeProfile.birthdate')}
        </Text>
        <Text style={[styles.dateLine, { textAlign: ar ? 'right' : 'left' }]}>
          {year}  {day}  {month}
        </Text>
        <View style={styles.wheelLabels}>
          <Text style={[styles.wheelLabel, { flex: 1.35 }]}>
            {t('completeProfile.year')}
          </Text>
          <Text style={[styles.wheelLabel, { flex: 1 }]}>
            {t('completeProfile.day')}
          </Text>
          <Text style={[styles.wheelLabel, { flex: 1 }]}>
            {t('completeProfile.month')}
          </Text>
        </View>
        <View style={styles.wheels}>
          <View style={styles.wheelBand} pointerEvents="none" />
          <DateWheel
            values={years}
            value={year}
            onChange={(v) => {
              setYear(v);
              clampDay(v, month);
              setBirthErr('');
            }}
            flex={1.35}
            colors={colors}
            label={t('completeProfile.year')}
          />
          <DateWheel
            values={days}
            value={day}
            onChange={(v) => {
              setDay(Math.min(v, new Date(year, month, 0).getDate()));
              setBirthErr('');
            }}
            flex={1}
            colors={colors}
            label={t('completeProfile.day')}
          />
          <DateWheel
            values={months}
            value={month}
            onChange={(v) => {
              setMonth(v);
              clampDay(year, v);
              setBirthErr('');
            }}
            flex={1}
            colors={colors}
            label={t('completeProfile.month')}
          />
          <LinearGradient
            colors={[colors.bg, 'transparent']}
            style={styles.wheelFadeTop}
            pointerEvents="none"
          />
          <LinearGradient
            colors={['transparent', colors.bg]}
            style={styles.wheelFadeBottom}
            pointerEvents="none"
          />
        </View>
        <Text style={styles.ageText}>
          {ar ? 'عمرك ' : 'You are '}
          <Text style={{ color: colors.primaryBright, fontSize: 26 }}>{age}</Text>
          {ar ? ' سنة' : ' years old'}
        </Text>
        {under16 ? (
          <Text style={styles.under16Text}>{t('completeProfile.underage')}</Text>
        ) : null}
        {birthErr && !under16 ? (
          <Text style={styles.errorText}>{birthErr}</Text>
        ) : null}
        <Text style={styles.hint}>{t('completeProfile.birthdateHint')}</Text>

        <Text style={[styles.title, { marginTop: spacing.xl }]}>{t('editProfile.privacy')}</Text>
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

        <View style={{ marginTop: spacing.lg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <GlassIconChip name="heart-outline" size={14} />
            <Text style={styles.sectionTitle}>
              {t('interests.title')} — {t('interests.pickUpTo')}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {INTEREST_KEYS.map((k) => {
              const active = interests.includes(k);
              return (
                <TouchableOpacity
                  key={k}
                  onPress={() =>
                    setInterests((prev) =>
                      active
                        ? prev.filter((x) => x !== k)
                        : prev.length >= MAX_INTERESTS
                          ? prev
                          : [...prev, k],
                    )
                  }
                  style={[
                    styles.interestChip,
                    active && styles.interestChipActive,
                  ]}>
                  <Text
                    style={{
                      color: active ? colors.onPrimary : colors.muted,
                      fontSize: fonts.sizes.sm,
                      fontWeight: fonts.weights.medium,
                    }}>
                    {t(`interests.${k}`)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
        <View style={{ height: spacing.xxl }} />
      </KeyboardAwareScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    marginBottom: spacing.md,
  },
  topTitle: { color: colors.text, fontSize: fonts.sizes.lg, fontWeight: fonts.weights.bold },
  saveText: { color: colors.primaryBright, fontWeight: '700', fontSize: fonts.sizes.md },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    marginVertical: spacing.md,
  },
  avatar: { width: 96, height: 96, borderRadius: 48 },
  avatarFallback: {
    backgroundColor: colors.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  changePhoto: { color: colors.primaryBright, textAlign: 'center', marginTop: spacing.sm },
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
  sectionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    marginBottom: spacing.md,
  },
  interestChip: {
    backgroundColor: colors.card,
    borderRadius: radius.full,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  interestChipActive: { backgroundColor: colors.primary },
  suggestRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
    marginTop: -spacing.sm,
    marginBottom: spacing.md,
  },
  suggestLabel: { color: colors.muted, fontSize: fonts.sizes.sm },
  suggestChip: {
    borderRadius: radius.full,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: colors.glass,
  },
  dateLine: {
    color: colors.primaryBright,
    fontSize: 17,
    fontWeight: '700',
    writingDirection: 'ltr',
    marginBottom: spacing.lg,
  },
  wheelLabels: { flexDirection: 'row', gap: 12, marginBottom: spacing.sm },
  wheelLabel: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontWeight: '800',
    textAlign: 'center',
  },
  wheels: { flexDirection: 'row', gap: 12, position: 'relative' },
  wheelBand: {
    position: 'absolute',
    top: '50%',
    marginTop: -WHEEL_ITEM / 2,
    start: 0,
    end: 0,
    height: WHEEL_ITEM,
    borderRadius: 18,
    backgroundColor: colors.tabActiveBg,
    borderWidth: 1.5,
    borderColor: colors.tabActiveBorder,
    zIndex: 2,
  },
  wheelFadeTop: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
    height: 70,
    zIndex: 3,
  },
  wheelFadeBottom: {
    position: 'absolute',
    bottom: 0,
    start: 0,
    end: 0,
    height: 70,
    zIndex: 3,
  },
  ageText: {
    color: colors.text,
    fontSize: 19,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: spacing.lg,
  },
  under16Text: {
    color: colors.danger,
    fontSize: fonts.sizes.md,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: spacing.md,
  },
  errorText: {
    color: colors.danger,
    fontSize: fonts.sizes.sm,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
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
  suggestText: {
    color: colors.primaryBright,
    fontWeight: '700',
    fontSize: fonts.sizes.sm,
  },
});
