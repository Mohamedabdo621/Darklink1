import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTranslation } from 'react-i18next';
import { appAlert } from '../lib/dialog';
import { INTEREST_KEYS, MAX_INTERESTS } from '../lib/account/interests';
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
} from '../lib/account/birthdate';
import { Logo, NeonButton, NeonInput, Screen } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import type { Profile } from '../lib/types';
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

type Gender = 'male' | 'female' | 'prefer_not_to_say';

export default function CompleteProfile() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar');
  const L = (key: string, arText: string, enText: string) =>
    t(key, { defaultValue: ar ? arText : enText });
  const { profile, refreshProfile, signOut, loading, profileError } = useAuth();

  const [step, setStep] = useState(0);
  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const [birth, setBirth] = useState<BirthdateValue>(
    () => parseBirthdateIso(profile?.birthdate) ?? defaultBirthdate(),
  );
  const [changesLeft, setChangesLeft] = useState<number | null>(null);
  const [gender, setGender] = useState<Gender | null>(
    (profile?.gender as Gender | null) ?? null,
  );
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [interests, setInterests] = useState<string[]>(profile?.interests ?? []);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [nameErr, setNameErr] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [birthErr, setBirthErr] = useState('');
  const [underage, setUnderage] = useState(false);
  const [busy, setBusy] = useState(false);
  const [avatarPct, setAvatarPct] = useState<number | null>(null);
  // null = لسه مختارش: تحت ١٨ يبدأ خاص، وغيره عام
  const [isPrivateChoice, setIsPrivateChoice] = useState<boolean | null>(null);
  const [photoPermDenied, setPhotoPermDenied] = useState(false);

  // تعبئة الصورة من الملف لو موجودة
  useEffect(() => {
    if (profile?.avatar_url) {
      avatarSignedUrl(profile.avatar_url).then((u) => setAvatar(u));
    }
  }, [profile?.avatar_url]);

  // التاريخ المحفوظ ممكن يوصل بعد أول رندر (الجلب لسه شغال): أول مرة
  // يظهر بنزامن المنتقي عليه، وبعد ما المستخدم يختار بنفسه اختياره
  // هو الحكم وما يتكتبش فوقه.
  const [birthTouched, setBirthTouched] = useState(false);
  const [syncedBirthIso, setSyncedBirthIso] = useState<string | null>(null);
  if (profile?.birthdate && syncedBirthIso !== profile.birthdate) {
    setSyncedBirthIso(profile.birthdate);
    if (!birthTouched) {
      const saved = parseBirthdateIso(profile.birthdate);
      if (saved) setBirth(saved);
    }
  }

  // مرة التغيير الوحيدة من الخادم — أول ضبط حر، وبعده تغيير واحد
  // إجمالًا ثم قفل. null (جلب فشل) ما يقفلش؛ الخادم بيحكم عند الحفظ.
  const profileId = profile?.id;
  useEffect(() => {
    if (!profileId) return;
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
  }, [profileId]);

  const savedBirthIso = profile?.birthdate ?? null;
  const age = ageOfBirthdate(birth);
  const under16 = age < MIN_AGE;
  const under18 = age < 18;
  const birthLocked = !!savedBirthIso && changesLeft === 0;
  const changeState: BirthdateChangeState = !savedBirthIso
    ? 'first'
    : birthLocked
      ? 'locked'
      : changesLeft === null
        ? 'unknown'
        : 'one';
  // تحت ١٨ خاص دايمًا (الخادم بيفرضها كمان) — الاختيار اليدوي للبالغ بس
  const isPrivate = under18 ? true : (isPrivateChoice ?? false);

  const pickPhoto = async () => {
    if (!profile) return;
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
    setAvatarPct(5);
    const path = await uploadAvatar(profile.id, res.assets[0].uri, (r) =>
      setAvatarPct(15 + Math.round(r * 80)),
    );
    setAvatarPct(null);
    setBusy(false);
    if (path) setAvatar(res.assets[0].uri);
    else appAlert(t('common.error'), t('misc.photoUploadFailed'));
  };

  const toggleInterest = (key: string) => {
    setInterests((prev) =>
      prev.includes(key)
        ? prev.filter((k) => k !== key)
        : prev.length >= MAX_INTERESTS
          ? prev
          : [...prev, key],
    );
  };

  const nextRef = useRef(false);
  const saveRef = useRef(false);
  const next = async () => {
    if (nextRef.current) return;
    nextRef.current = true;
    try {
    await nextOnce();
    } finally {
      nextRef.current = false;
    }
  };
  const nextOnce = async () => {
    if (step === 0) {
      const name = displayName.trim();
      if (!name) {
        setNameErr(t('completeProfile.nameRequired'));
        return;
      }
      if (name.length < 2) {
        setNameErr(t('completeProfile.nameShort'));
        return;
      }
      if (name) {
        // الاسم ميتكررش: تحقق مسبق قبل ما نكمل الخطوات. اسم على شكل
        // كود مرفوض إلا لو هو كود المستخدم نفسه (مثال: أليكس اسمه
        // A-1 وهو كوده).
        let check: Awaited<ReturnType<typeof validateDisplayName>>;
        try {
          check = await validateDisplayName(name, {
            displayName: profile?.display_name ?? null,
            publicCode: profile?.public_code ?? null,
          });
        } catch {
          // فشل الشبكة مش «الاسم متاخد» — الاقتراحات القديمة تفضل
          appAlert(t('common.error'), t('misc.nameCheckFailed'));
          return;
        }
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
      // المنتقي مقيّد ببوابة ١٦+ وبيطلع تاريخ حقيقي دايمًا — والتحقق
      // هنا حارس تاني لو التاريخ المحفوظ نفسه تحت ١٦.
      if (ageOfBirthdate(birth) < MIN_AGE) {
        setBirthErr('');
        setUnderage(true);
        return;
      }
      setBirthErr('');
      setStep(1);
    } else if (step === 1) {
      setStep(2);
    }
  };

  const save = async () => {
    if (!profile || saveRef.current) return;
    saveRef.current = true;
    try {
    await saveOnce();
    } finally {
      saveRef.current = false;
      setBusy(false);
    }
  };
  const saveOnce = async () => {
    if (!profile) return;
    if (ageOfBirthdate(birth) < MIN_AGE) {
      setStep(0);
      setUnderage(true);
      return;
    }
    const iso = birthdateIso(birth);
    if (birthLocked && iso !== savedBirthIso) {
      // مقفول والتاريخ اتحرك (ما بيحصلش من الواجهة) — نرجع للمحفوظ
      // وما نحفظش حاجة على أساس تاريخ مرفوض.
      const saved = parseBirthdateIso(savedBirthIso);
      if (saved) setBirth(saved);
      setStep(0);
      setBirthErr(birthdateChangeText('locked', !!ar));
      return;
    }
    setBusy(true);
    const fields: Partial<Profile> = {
      display_name: displayName.trim() || null,
      identity_mode: 'public' as const,
      gender: gender ?? null,
      bio: bio.trim() || null,
      interests,
      // الخصوصية من الخطوة التالتة — من غير فرض share_info/share_photo
      is_private: isPrivate,
      discoverability: isPrivate ? 'direct' : 'all',
      last_seen_audience: 'friends',
    } as Partial<Profile>;
    // التاريخ بيتبعت بس لو اتغير فعلًا (أو أول ضبط): الحفظ من غير
    // تغيير ما يستهلكش مرة التغيير ولا يصطدم بالقفل.
    if (iso !== savedBirthIso) fields.birthdate = iso;
    const res = await updateMyProfile(profile.id, fields);
    setBusy(false);
    if (!res.ok) {
      if (res.reason === 'birthdate_change_limit') {
        // الخادم قفلها (مرة التغيير كانت مستخدمة) — نرجع للمحفوظ ونقفل
        setChangesLeft(0);
        const saved = parseBirthdateIso(savedBirthIso);
        if (saved) setBirth(saved);
        setStep(0);
        setBirthErr(birthdateChangeText('locked', !!ar));
        return;
      }
      if (res.taken) {
        // سباق: الاسم اتاخد بعد التحقق المسبق — نرجع لخطوة الاسم
        setStep(0);
        setNameErr(t('misc.nameTaken'));
        await suggestDisplayNames(displayName.trim())
          .then(setSuggestions)
          .catch(() => {
            // الاقتراحات المعروضة تفضل عند فشل الشبكة
          });
        return;
      }
      appAlert(t('common.error'), t('misc.profileSaveFailed'));
      return;
    }
    if (savedBirthIso && iso !== savedBirthIso) setChangesLeft(0);
    // مننتقلش للرئيسية غير بعد ما إعادة جلب الملف تنجح — لو فشلت
    // المستخدم يفضل هنا ويقدر يدوس "إنهاء" تاني بدل ما يدخل بملف قديم.
    const ok = await refreshProfile();
    if (!ok) {
      appAlert(t('common.error'), t('misc.profileSavedUpdateFailed'));
      return;
    }
    router.replace('/(tabs)/home');
  };

  const doSignOut = async () => {
    await signOut();
    router.replace('/(auth)/login');
  };

  if (!profile) {
    // لسه الجلب شغال — سبينر بس. لو الجلب فشل — شاشة إعادة محاولة
    // (مش الفورم)، ولو مفيش صف أصلًا من غير خطأ — إعادة محاولة برضه
    // لحد ما الصف يتكوّن.
    if (loading) {
      return (
        <Screen>
          <View style={styles.center}>
            <Logo size={32} />
            <ActivityIndicator color={colors.primary} size="large" />
          </View>
        </Screen>
      );
    }
    return (
      <Screen>
        <View style={styles.center}>
          <Logo size={32} />
          <Text style={styles.title}>
            {profileError ? t('misc.profileLoadFailed') : t('misc.profilePreparing')}
          </Text>
          <Text style={styles.subtitle}>
            {profileError ? t('misc.checkNetRetry') : t('misc.tryAgainLater')}
          </Text>
          <NeonButton title={t('common.retry')} onPress={() => void refreshProfile()} />
          <TouchableOpacity onPress={doSignOut} style={styles.backBtn}>
            <Text style={{ color: colors.faint, fontSize: fonts.sizes.sm }}>
              {t('completeProfile.signOut')}
            </Text>
          </TouchableOpacity>
        </View>
      </Screen>
    );
  }

  if (underage) {
    return (
      <Screen>
        <View style={styles.center}>
          <Logo size={32} />
          <Text style={styles.title}>{t('completeProfile.underage')}</Text>
          <Text style={styles.subtitle}>{t('completeProfile.underageDesc')}</Text>
          <NeonButton title={t('completeProfile.signOut')} onPress={doSignOut} />
        </View>
      </Screen>
    );
  }

  const steps = [
    t('completeProfile.stepAge'),
    t('completeProfile.stepAbout'),
    L('privacy.stepPrivacy', 'الخصوصية', 'Privacy'),
  ];

  return (
    <Screen>
      <KeyboardAwareScrollView
        bottomOffset={24}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1 }}>
        <View style={{ alignItems: 'center', marginBottom: spacing.lg }}>
          <Logo size={30} />
          <Text style={styles.title}>{t('completeProfile.title')}</Text>
          <Text style={styles.subtitle}>{t('completeProfile.subtitle')}</Text>
        </View>

        <View style={styles.dots}>
          {steps.map((label, i) => (
            <View key={label} style={styles.dotWrap}>
              <View
                style={[styles.dot, i === step && styles.dotActive]}
              />
              <Text
                style={[
                  styles.dotLabel,
                  i === step && { color: colors.primaryBright },
                ]}>
                {label}
              </Text>
            </View>
          ))}
        </View>

        {step === 0 && (
          <>
            <NeonInput
              label={t('completeProfile.displayName')}
              value={displayName}
              onChangeText={(v) => {
                setDisplayName(v);
                setNameErr('');
                setSuggestions([]);
              }}
              maxLength={30}
              error={nameErr}
              placeholder={profile.anonymous_alias}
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
            <Text style={styles.hint}>
              {t('completeProfile.displayNameHint')}
            </Text>

            <Text style={[styles.sectionTitle, { marginTop: spacing.lg }]}>
              {t('completeProfile.birthdate')}
            </Text>
            <BirthdatePicker
              value={birth}
              onChange={(v) => {
                setBirth(v);
                setBirthTouched(true);
                setBirthErr('');
              }}
              disabled={birthLocked}
              changeState={changeState}
            />
            {birthErr ? (
              <Text style={styles.errorText}>{birthErr}</Text>
            ) : null}
            <Text style={[styles.hint, { marginTop: spacing.md }]}>
              {t('completeProfile.birthdateHint')}
            </Text>

            <Text style={[styles.sectionTitle, { marginTop: spacing.lg }]}>
              {t('completeProfile.gender')} ({t('common.optional')})
            </Text>
            <View style={styles.chipRow}>
              {(['male', 'female', 'prefer_not_to_say'] as Gender[]).map(
                (g) => {
                  const active = gender === g;
                  return (
                    <TouchableOpacity
                      key={g}
                      onPress={() => setGender(active ? null : g)}
                      style={[styles.chip, active && styles.chipActive]}>
                      <Text
                        style={{
                          color: active ? colors.onPrimary : colors.muted,
                          fontWeight: '700',
                        }}>
                        {t(`completeProfile.gender${g === 'male' ? 'Male' : g === 'female' ? 'Female' : 'PreferNot'}`)}
                      </Text>
                    </TouchableOpacity>
                  );
                },
              )}
            </View>
          </>
        )}

        {step === 1 && (
          <>
            <View style={{ alignItems: 'center', marginBottom: spacing.lg }}>
              <TouchableOpacity onPress={pickPhoto}>
                <Avatar
                  uri={avatar}
                  name={displayName.trim() || profile.anonymous_alias}
                  size={96}
                />
                <Text style={styles.changePhoto}>
                  {avatarPct !== null ? `${avatarPct}%` : t('completeProfile.changePhoto')}
                </Text>
              </TouchableOpacity>
            </View>
            {photoPermDenied ? (
              <PhotoPermissionNotice onDismiss={() => setPhotoPermDenied(false)} />
            ) : null}
            <NeonInput
              label={`${t('completeProfile.bio')} (${t('common.optional')})`}
              value={bio}
              onChangeText={setBio}
              multiline
              maxLength={160}
              placeholder={t('completeProfile.bioPlaceholder')}
            />
            <Text style={styles.sectionTitle}>
              {t('completeProfile.interestsTitle')} ({t('common.optional')})
            </Text>
            <View style={styles.chipRow}>
              {INTEREST_KEYS.map((k) => {
                const active = interests.includes(k);
                return (
                  <TouchableOpacity
                    key={k}
                    onPress={() => toggleInterest(k)}
                    style={[styles.chip, active && styles.chipActive]}>
                    <Text
                      style={{
                        color: active ? colors.onPrimary : colors.muted,
                        fontWeight: '700',
                      }}>
                      {t(`interests.${k}`)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <Text style={styles.hint}>
              {t('interests.pickUpTo')} {MAX_INTERESTS}
            </Text>
          </>
        )}

        {step === 2 && (
          <>
            <Text style={styles.sectionTitle}>
              {L('privacy.accountQuestion', 'حسابك يكون؟', 'Your account will be?')}
            </Text>
            <View style={styles.privacyCards}>
              {([
                { priv: false, icon: 'globe-outline' as const, label: L('privacy.public', 'عام', 'Public') },
                { priv: true, icon: 'lock-closed-outline' as const, label: L('privacy.private', 'خاص', 'Private') },
              ]).map((c) => {
                const active = isPrivate === c.priv;
                const disabled = under18 && !c.priv;
                return (
                  <TouchableOpacity
                    key={c.label}
                    disabled={disabled}
                    onPress={() => setIsPrivateChoice(c.priv)}
                    style={[
                      styles.privacyCard,
                      active && styles.privacyCardActive,
                      disabled && { opacity: 0.4 },
                    ]}>
                    <Ionicons
                      name={c.icon}
                      size={30}
                      color={active ? colors.primaryBright : colors.muted}
                    />
                    <Text
                      style={[
                        styles.privacyCardText,
                        active && { color: colors.text },
                      ]}>
                      {c.label}
                    </Text>
                    <View
                      style={[
                        styles.selectCircle,
                        active && styles.selectCircleActive,
                      ]}>
                      {active ? (
                        <Ionicons name="checkmark" size={14} color={colors.onPrimary} />
                      ) : null}
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}

        <View style={{ flex: 1 }} />
        <View style={{ marginTop: spacing.xl, paddingBottom: spacing.md }}>
          {step < 2 ? (
            <NeonButton
              title={t('common.continue')}
              onPress={next}
              disabled={step === 0 && under16}
            />
          ) : (
            <NeonButton
              title={t('completeProfile.finish')}
              onPress={save}
              loading={busy}
            />
          )}
          {step > 0 && (
            <TouchableOpacity
              onPress={() => setStep(step - 1)}
              style={styles.backBtn}>
              <Text style={{ color: colors.muted, fontWeight: '700' }}>
                {t('common.back')}
              </Text>
            </TouchableOpacity>
          )}
          {step === 1 && (
            <TouchableOpacity onPress={() => setStep(2)} style={styles.backBtn}>
              <Text style={{ color: colors.muted, fontWeight: '700' }}>
                {t('completeProfile.skip')}
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={doSignOut} style={styles.backBtn}>
            <Text style={{ color: colors.faint, fontSize: fonts.sizes.sm }}>
              {t('completeProfile.signOut')}
            </Text>
          </TouchableOpacity>
        </View>
      </KeyboardAwareScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
    paddingHorizontal: spacing.lg,
  },
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.lg,
    textAlign: 'center',
  },
  subtitle: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    marginTop: spacing.sm,
    textAlign: 'center',
    lineHeight: 22,
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.xl,
    marginBottom: spacing.xl,
  },
  dotWrap: { alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.surfaceLight },
  dotActive: { backgroundColor: colors.accent, width: 22 },
  dotLabel: { color: colors.muted, fontSize: fonts.sizes.xs },
  sectionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    marginBottom: spacing.md,
  },
  hint: {
    color: colors.faint,
    fontSize: fonts.sizes.sm,
    marginTop: -spacing.sm,
    lineHeight: 20,
    width: '100%',
    flexShrink: 1,
  },
  errorText: { color: colors.danger, fontSize: fonts.sizes.sm, marginTop: -spacing.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderRadius: radius.full,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.glass,
  },
  chipActive: { backgroundColor: colors.primary },
  changePhoto: {
    color: colors.accent,
    fontSize: fonts.sizes.sm,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  backBtn: { alignItems: 'center', paddingVertical: spacing.md },
  privacyCards: { flexDirection: 'row', gap: spacing.md },
  privacyCard: {
    flex: 1,
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xl,
    borderRadius: radius.lg,
    backgroundColor: colors.glass,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  privacyCardActive: {
    borderColor: colors.primary,
    backgroundColor: colors.glassStrong,
  },
  privacyCardText: {
    color: colors.muted,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
  },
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
  suggestText: {
    color: colors.primaryBright,
    fontWeight: '700',
    fontSize: fonts.sizes.sm,
  },
});
