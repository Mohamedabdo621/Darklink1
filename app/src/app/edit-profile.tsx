import React, { useEffect, useRef, useState, useMemo } from 'react';
import { BackHandler, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { isAppRTL } from '../lib/direction';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { appAlert } from '../lib/dialog';
import { INTEREST_KEYS, MAX_INTERESTS } from '../lib/interests';
import * as ImagePicker from 'expo-image-picker';
import { router, useNavigation } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { NeonInput, Screen, Skeleton, ToggleRow } from '../components/ui';
import { Ionicons } from '@expo/vector-icons';
import { GlassIconChip } from '../components/GlassIconButton';
import { Avatar } from '../components/Avatar';
import { PhotoPermissionNotice } from '../components/PhotoPermissionNotice';
import { BirthdatePicker } from '../components/BirthdatePicker';
import {
  MIN_AGE,
  ageOfBirthdate,
  birthdateChangeText,
  birthdateIso,
  defaultBirthdate,
  parseBirthdateIso,
  type BirthdateChangeState,
  type BirthdateValue,
} from '../lib/birthdate';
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
  fetchBirthdateChangesLeft,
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
  const [photoPermDenied, setPhotoPermDenied] = useState(false);
  /** تأكيد حفظ هادي جوّه الشاشة بدل تنبيه مقاطع */
  const [savedQuiet, setSavedQuiet] = useState(false);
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
  // تاريخ الميلاد بالمنتقي الأصلي الموحد (نفس complete-profile
  // بالضبط) — يبدأ من المحفوظ، واختيار تاريخ جديد بيطبق على الشاشة
  // بس، وبيتحفظ مع باقي الملف بنفس مسار updateMyProfile.
  // الخادم: أول ضبط حر، تغيير واحد إجمالًا، الحفظ من غير تغيير لا
  // يستهلك، وبعدها قفل.
  const [birth, setBirth] = useState<BirthdateValue>(
    () => parseBirthdateIso(profile.birthdate) ?? defaultBirthdate(),
  );
  const [birthErr, setBirthErr] = useState('');
  const [changesLeft, setChangesLeft] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    fetchBirthdateChangesLeft()
      .then((left) => {
        if (live && left !== null) setChangesLeft(left);
      })
      .catch(() => {
        // فشل الجلب: القيمة القديمة تفضل (مش قفل ولا فتح وهمي)
      });
    return () => {
      live = false;
    };
  }, []);
  const savedBirthIso = profile.birthdate ?? null;
  const birthLocked = !!savedBirthIso && changesLeft === 0;
  const changeState: BirthdateChangeState = !savedBirthIso
    ? 'first'
    : birthLocked
      ? 'locked'
      : changesLeft === null
        ? 'unknown'
        : 'one';
  // لقطة القيم المحفوظة أصلًا — «فيه تعديلات لسه ما اتحفظتش؟»
  // بتتحسب منها. الخصوصية والأصدقاء المقربون والصورة بيتحفظوا
  // فورًا على الخادم، فمش جزء من التحذير.
  const [initial, setInitial] = useState(() => ({
    displayName: profile.display_name ?? '',
    username: profile.username ?? '',
    bio: profile.bio ?? '',
    interests: [...(profile.interests ?? [])],
    birthIso: birthdateIso(
      parseBirthdateIso(profile.birthdate) ?? defaultBirthdate(),
    ),
  }));
  const dirty =
    displayName.trim() !== initial.displayName.trim() ||
    username.trim().toLowerCase() !== initial.username.trim().toLowerCase() ||
    bio.trim() !== initial.bio.trim() ||
    interests.length !== initial.interests.length ||
    interests.some((k, i) => k !== initial.interests[i]) ||
    birthdateIso(birth) !== initial.birthIso;
  const dirtyRef = useRef(dirty);
  const busyRef = useRef(busy);
  useEffect(() => {
    dirtyRef.current = dirty;
    busyRef.current = busy;
  }, [dirty, busy]);
  /** خروج مسموح صراحة (حفظ ناجح أو «خروج من غير حفظ») — حارس
   *  beforeRemove ما يوقفهوش تاني */
  const allowLeaveRef = useRef(false);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    },
    [],
  );
  // حدث beforeRemove مش في أنواع expo-router العامة — واجهة
  // صريحة صغيرة للي بنستخدمه بس (منع الخروج + إعادة تنفيذ الإجراء)
  const navigation = useNavigation() as unknown as {
    addListener: (
      event: 'beforeRemove',
      cb: (e: { preventDefault: () => void; data: { action: unknown } }) => void,
    ) => () => void;
    dispatch: (action: unknown) => void;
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

  const pickPhoto = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      // شرح هادي جوّه الشاشة + زر إعدادات الهاتف، مش رجوع صامت
      setPhotoPermDenied(true);
      return;
    }
    setPhotoPermDenied(false);
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 1,
    });
    if (res.canceled || !res.assets[0]) return;
    setBusy(true);
    const path = await uploadAvatar(profile.id, res.assets[0].uri);
    setBusy(false);
    if (path) {
      setAvatar(res.assets[0].uri);
      await refreshProfile();
    } else {
      appAlert(t('common.error'), t('misc.photoUploadFailed'));
    }
  };

  const save = async (): Promise<boolean> => {
    const uname = username.trim().toLowerCase();
    if (uname && !USERNAME_RE.test(uname)) {
      setUsernameErr(t('editProfile.usernameInvalid'));
      return false;
    }
    setUsernameErr('');
    // المنتقي مقيّد ببوابة ١٦+ وبيطلع تاريخ حقيقي دايمًا — والتحقق
    // هنا حارس تاني (نفس قاعدة complete-profile)
    const iso = birthdateIso(birth);
    if (ageOfBirthdate(birth) < MIN_AGE) {
      setBirthErr(t('completeProfile.underage'));
      return false;
    }
    setBirthErr('');
    const birthChanged = iso !== savedBirthIso;
    if (birthLocked && birthChanged) {
      // مقفول والتاريخ اتحرك (ما بيحصلش من الواجهة): نرجع للمحفوظ
      // ونكمل حفظ باقي الملف من غير ما نبعت تاريخ مرفوض.
      const saved = parseBirthdateIso(savedBirthIso);
      if (saved) setBirth(saved);
      setBirthErr(birthdateChangeText('locked', !!ar));
    }
    const dname = displayName.trim();
    if (dname) {
      // الاسم المعروض ميتكررش — تحقق مسبق قبل الحفظ
      setBusy(true);
      let check: Awaited<ReturnType<typeof validateDisplayName>>;
      try {
        check = await validateDisplayName(dname, {
          displayName: profile.display_name ?? null,
          publicCode: profile.public_code ?? null,
        });
      } catch {
        setBusy(false);
        // فشل الشبكة مش «الاسم متاخد» — الاقتراحات القديمة تفضل
        appAlert(t('common.error'), t('misc.nameCheckFailed'));
        return false;
      }
      setBusy(false);
      if (!check.ok) {
        if (check.reason === 'pattern') {
          setNameErr(t('misc.nameLooksLikeCode'));
          setSuggestions([]);
        } else {
          setNameErr(t('misc.nameTaken'));
          setSuggestions(check.suggestions ?? []);
        }
        return false;
      }
      setSuggestions([]);
    }
    setNameErr('');
    setBusy(true);
    const fields: Partial<Profile> = {
      display_name: displayName.trim() || null,
      username: uname || null,
      bio: bio.trim() || null,
      interests,
    };
    // التاريخ بيتبعت بس لو اتغير فعلًا (أو أول ضبط) ومش مقفول: الحفظ
    // من غير تغيير ما يستهلكش مرة التغيير ولا يصطدم بالقفل.
    if (birthChanged && !birthLocked) fields.birthdate = iso;
    const res = await updateMyProfile(profile.id, fields);
    setBusy(false);
    if (!res.ok) {
      if (res.reason === 'birthdate_change_limit') {
        // مرة التغيير الوحيدة كانت مستخدمة: نقفل ونرجع للمحفوظ،
        // فحفظ باقي الملف بعدها ما يتعطلش بالتاريخ.
        setBirthErr(birthdateChangeText('locked', !!ar));
        setChangesLeft(0);
        const saved = parseBirthdateIso(savedBirthIso);
        if (saved) setBirth(saved);
      } else if (res.taken) {
        if (res.takenField === 'display_name') {
          setNameErr(t('misc.nameTaken'));
          await suggestDisplayNames(dname)
            .then(setSuggestions)
            .catch(() => {
              // الاقتراحات المعروضة تفضل عند فشل الشبكة
            });
        } else {
          setUsernameErr(t('editProfile.usernameTaken'));
        }
      } else appAlert(t('common.error'), t('misc.profileSaveFailed'));
      return false;
    }
    if (savedBirthIso && birthChanged && !birthLocked) setChangesLeft(0);
    // اللقطة بتتحدث لقيم الحفظ، فالرجوع بعدها بلا تحذير
    setInitial({
      displayName,
      username,
      bio,
      interests: [...interests],
      birthIso: birthdateIso(birth),
    });
    await refreshProfile();
    // تأكيد هادي جوّه الشاشة (علامة صح جنب «حفظ») بدل تنبيه
    // مقاطع، وبعد لحظة بنرجع لوحدنا — لو عدّلت تاني في اللحظة
    // دي بنفضل مكاننا والتعديل الجديد ما يضيعش.
    setSavedQuiet(true);
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    savedTimerRef.current = setTimeout(() => {
      savedTimerRef.current = null;
      if (dirtyRef.current) {
        setSavedQuiet(false);
        return;
      }
      allowLeaveRef.current = true;
      router.back();
    }, 900);
    return true;
  };

  // أحدث نسخة من الحفظ — مستمعو الرجوع بيتثبتوا مرة واحدة،
  // فالحفظ من حوار التحذير لازم يقرأ القيم الحالية مش الأولى
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });

  /** تحذير التعديلات غير المحفوظة عند الرجوع — حفظ / خروج من
   *  غير حفظ / إلغاء. أثناء الحفظ الجاري الرجوع بيستنى. */
  const confirmLeave = (onLeave: () => void) => {
    if (busyRef.current) return;
    if (!dirtyRef.current) {
      onLeave();
      return;
    }
    appAlert(t('editProfile.unsavedTitle'), t('editProfile.unsavedBody'), [
      { text: t('common.save'), onPress: () => void saveRef.current() },
      {
        text: t('editProfile.leaveWithoutSaving'),
        style: 'destructive',
        onPress: onLeave,
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  const onBackPress = () =>
    confirmLeave(() => {
      allowLeaveRef.current = true;
      router.back();
    });

  // زر رجوع الهاتف وإيماءة الرجوع بيعدّوا على نفس التحذير
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (allowLeaveRef.current || !dirtyRef.current) return false;
      onBackPress();
      return true;
    });
    return () => sub.remove();
    // onBackPress بيعتمد على refs بس — تثبيته مرة واحدة مقصود
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (e) => {
      if (allowLeaveRef.current || !dirtyRef.current) return;
      e.preventDefault();
      // أثناء الحفظ الجاري بنفضل مكاننا لحد ما يخلص
      if (busyRef.current) return;
      confirmLeave(() => {
        allowLeaveRef.current = true;
        navigation.dispatch(e.data.action);
      });
    });
    return unsubscribe;
    // confirmLeave بيعتمد على refs وحالة الحفظ — إعادة الربط مع
    // كل رندر كانت هتكدّس مستمعين
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigation]);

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
    <Screen>
      {/* رجوع + عنوان + حفظ في الطرف */}
      <View style={styles.topBar}>
        <TouchableOpacity
          onPress={onBackPress}
          hitSlop={8}
          style={styles.topBtn}
          accessibilityLabel={t('common.back')}>
          <Ionicons name={isAppRTL() ? 'chevron-forward' : 'chevron-back'} size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.topTitle}>{t('editProfile.title')}</Text>
        <TouchableOpacity
          onPress={() => void save()}
          disabled={busy || (savedQuiet && !dirty)}
          hitSlop={8}
          style={styles.topBtn}>
          {savedQuiet && !dirty ? (
            <View style={styles.savedRow}>
              <Ionicons name="checkmark-circle" size={19} color={colors.primaryBright} />
              <Text style={styles.saveText}>{t('editProfile.saved')}</Text>
            </View>
          ) : (
            <Text style={[styles.saveText, busy && { opacity: 0.5 }]}>
              {t('common.save')}
            </Text>
          )}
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
        {photoPermDenied ? (
          <PhotoPermissionNotice onDismiss={() => setPhotoPermDenied(false)} />
        ) : null}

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
          onChangeText={(v) => {
            const next = v.toLowerCase();
            setUsername(next);
            // تحقق هادي فوري: خطأ صيغة بس، بلا اهتزاز وبلا إزعاج
            setUsernameErr(
              next && !USERNAME_RE.test(next.trim())
                ? t('editProfile.usernameInvalid')
                : '',
            );
          }}
          autoCapitalize="none"
          maxLength={24}
          error={usernameErr}
          placeholder="shadow_fox"
        />
        <Text
          style={{
            color: username.length >= 24 ? colors.danger : colors.faint,
            fontSize: fonts.sizes.xs,
            textAlign: isAppRTL() ? 'left' : 'right',
            marginTop: -spacing.sm,
            marginBottom: spacing.xs,
            fontVariant: ['tabular-nums'],
          }}>
          {username.length}/24
        </Text>
        <Text style={styles.hint}>{t('editProfile.usernameHint')}</Text>
        <NeonInput
          label={t('editProfile.bio')}
          value={bio}
          onChangeText={setBio}
          multiline
          maxLength={160}
          placeholder="..."
        />
        {bio.length > 120 ? (
          <Text
            style={{
              color: bio.length >= 160 ? colors.danger : colors.muted,
              fontSize: fonts.sizes.xs,
              textAlign: 'left',
              marginTop: -spacing.sm,
              marginBottom: spacing.md,
              fontVariant: ['tabular-nums'],
            }}>
            {bio.length}/160
          </Text>
        ) : null}

        <Text style={[styles.title, { marginTop: spacing.xl }]}>
          {t('completeProfile.birthdate')}
        </Text>
        <BirthdatePicker
          value={birth}
          onChange={(v) => {
            setBirth(v);
            setBirthErr('');
          }}
          disabled={birthLocked}
          changeState={changeState}
        />
        {birthErr ? <Text style={styles.errorText}>{birthErr}</Text> : null}
        {/* hint بهامش سالب مصمم يلزق تحت حقول الإدخال — تحت
            كبسولة العمر بيشد النص فوقها، فمسافة موجبة هنا */}
        <Text style={[styles.hint, { marginTop: spacing.md }]}>
          {t('completeProfile.birthdateHint')}
        </Text>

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
  topBtn: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  savedRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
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
