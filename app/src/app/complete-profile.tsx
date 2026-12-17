import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { appAlert } from '../lib/dialog';
import { INTEREST_KEYS, MAX_INTERESTS } from '../lib/interests';
import { Avatar } from '../components/Avatar';
import { Logo, NeonButton, NeonInput, Screen } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import type { Profile } from '../lib/types';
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

type Gender = 'male' | 'female' | 'prefer_not_to_say';

function calcAge(birth: Date): number {
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const m = now.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) age -= 1;
  return age;
}

/** يحوّل يوم/شهر/سنة لتاريخ ISO — ويرجع null لو التاريخ مش حقيقي */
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

/** عجلة تاريخ تتلف بالإصبع — القيمة المختارة في النص دايمًا */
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
  const nowYear = new Date().getFullYear();
  const [day, setDay] = useState(
    () => Number(profile?.birthdate?.split('-')[2]) || 1,
  );
  const [month, setMonth] = useState(
    () => Number(profile?.birthdate?.split('-')[1]) || 1,
  );
  const [year, setYear] = useState(
    () => Number(profile?.birthdate?.split('-')[0]) || nowYear - 20,
  );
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
  // null = لسه مختارش: تحت ١٨ يبدأ خاص، وغيره عام
  const [isPrivateChoice, setIsPrivateChoice] = useState<boolean | null>(null);

  // تعبئة الصورة من الملف لو موجودة
  useEffect(() => {
    if (profile?.avatar_url) {
      avatarSignedUrl(profile.avatar_url).then((u) => setAvatar(u));
    }
  }, [profile?.avatar_url]);

  const birthIso = parseBirthdate(String(day), String(month), String(year));
  const age = birthIso ? calcAge(new Date(birthIso)) : 0;
  const under16 = age < 16;
  const under18 = birthIso ? age < 18 : false;
  const years = useMemo(
    () => Array.from({ length: 81 }, (_, i) => nowYear - i),
    [nowYear],
  );
  const days = useMemo(
    () => Array.from({ length: 31 }, (_, i) => 31 - i),
    [],
  );
  const months = useMemo(
    () => Array.from({ length: 12 }, (_, i) => 12 - i),
    [],
  );
  // اليوم يتقيّد بعدد أيام الشهر المختار (٣٠ في فبراير يرجع لآخر يوم صحيح)
  const clampDay = (y: number, m: number) => {
    const maxDay = new Date(y, m, 0).getDate();
    if (day > maxDay) setDay(maxDay);
  };
  // تحت ١٨ خاص دايمًا (الخادم بيفرضها كمان) — الاختيار اليدوي للبالغ بس
  const isPrivate = under18 ? true : (isPrivateChoice ?? false);

  const pickPhoto = async () => {
    if (!profile) return;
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
    if (path) setAvatar(res.assets[0].uri);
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

  const next = async () => {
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
        const check = await validateDisplayName(name, {
          displayName: profile?.display_name ?? null,
          publicCode: profile?.public_code ?? null,
        });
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
      const iso = parseBirthdate(String(day), String(month), String(year));
      if (!iso) {
        setBirthErr(t('completeProfile.birthdateInvalid'));
        return;
      }
      if (calcAge(new Date(iso)) < 16) {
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
    if (!profile) return;
    const iso = parseBirthdate(String(day), String(month), String(year));
    if (!iso) {
      setStep(0);
      setBirthErr(t('completeProfile.birthdateInvalid'));
      return;
    }
    setBusy(true);
    const fields: Partial<Profile> = {
      display_name: displayName.trim() || null,
      identity_mode: 'public' as const,
      birthdate: iso,
      gender: gender ?? null,
      bio: bio.trim() || null,
      interests,
      // الخصوصية من الخطوة التالتة — من غير فرض share_info/share_photo
      is_private: isPrivate,
      discoverability: isPrivate ? 'direct' : 'all',
      last_seen_audience: 'friends',
    } as Partial<Profile>;
    const res = await updateMyProfile(profile.id, fields);
    setBusy(false);
    if (!res.ok) {
      if (res.taken) {
        // سباق: الاسم اتاخد بعد التحقق المسبق — نرجع لخطوة الاسم
        setStep(0);
        setNameErr(t('misc.nameTaken'));
        setSuggestions(await suggestDisplayNames(displayName.trim()));
        return;
      }
      appAlert(t('common.error'), t('common.error'));
      return;
    }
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
            <Text
              style={[
                styles.dateLine,
                { textAlign: ar ? 'right' : 'left' },
              ]}>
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
              <Text style={{ color: colors.primaryBright, fontSize: 26 }}>
                {age}
              </Text>
              {ar ? ' سنة' : ' years old'}
            </Text>
            {under16 ? (
              <Text style={styles.under16Text}>
                {t('completeProfile.underage')}
              </Text>
            ) : null}
            {birthErr ? (
              <Text style={styles.errorText}>{birthErr}</Text>
            ) : null}
            <Text style={styles.hint}>{t('completeProfile.birthdateHint')}</Text>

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
                  {t('completeProfile.changePhoto')}
                </Text>
              </TouchableOpacity>
            </View>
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
