import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Modal,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { appAlert } from '../lib/dialog';
import { supabase } from '../lib/supabase';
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

const AR_MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
];

function daysInMonth(month: number, year: number): number {
  return new Date(year, month, 0).getDate();
}

/** عمود واحد من عجلة التاريخ — قايمة عمودية بتمرير + ضغطة للاختيار.
 *  البند 105: الصف المختار في النص بالظبط — حشوة علوية/سفلية 88px
 *  (نص ارتفاع العجلة 220 − نص الصف 22) + تمرير للمنتصف
 *  (viewPosition 0.5)، وشريط اختيار مركزي بيرسمه الأب. */
function WheelColumn({
  items,
  selected,
  onSelect,
  colors,
}: {
  items: { value: string; label: string }[];
  selected: string;
  onSelect: (v: string) => void;
  colors: ThemeColors;
}) {
  const listRef = React.useRef<FlatList>(null);
  const selIdx = Math.max(0, items.findIndex((i) => i.value === selected));
  React.useEffect(() => {
    listRef.current?.scrollToIndex({ index: selIdx, animated: false, viewPosition: 0.5 });
  }, [selIdx]);
  return (
    <FlatList
      ref={listRef}
      data={items}
      keyExtractor={(i) => i.value}
      showsVerticalScrollIndicator={false}
      snapToInterval={44}
      decelerationRate="fast"
      initialScrollIndex={selIdx}
      contentContainerStyle={{ paddingVertical: 88 }}
      getItemLayout={(_, i) => ({ length: 44, offset: 88 + 44 * i, index: i })}
      onMomentumScrollEnd={(e) => {
        const i = Math.round(e.nativeEvent.contentOffset.y / 44);
        const item = items[Math.max(0, Math.min(items.length - 1, i))];
        if (item && item.value !== selected) onSelect(item.value);
      }}
      renderItem={({ item }) => {
        const active = item.value === selected;
        return (
          <TouchableOpacity onPress={() => onSelect(item.value)} activeOpacity={0.7}>
            <View
              style={{
                height: 44,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: active ? colors.primaryCalm : 'transparent',
                borderRadius: radius.md,
              }}>
              <Text
                style={{
                  color: active ? colors.onPrimary : colors.muted,
                  fontSize: fonts.sizes.md,
                  fontWeight: active ? fonts.weights.bold : fonts.weights.regular,
                }}>
                {item.label}
              </Text>
            </View>
          </TouchableOpacity>
        );
      }}
    />
  );
}

export default function CompleteProfile() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile, refreshProfile, signOut, loading, profileError } = useAuth();

  const [step, setStep] = useState(0);
  const [displayName, setDisplayName] = useState(profile?.display_name ?? '');
  const [day, setDay] = useState(() => profile?.birthdate?.split('-')[2] ?? '');
  const [month, setMonth] = useState(() => profile?.birthdate?.split('-')[1] ?? '');
  const [year, setYear] = useState(() => profile?.birthdate?.split('-')[0] ?? '');
  const [gender, setGender] = useState<Gender | null>(
    (profile?.gender as Gender | null) ?? null,
  );
  // بند 13B: اسم المستخدم بيتجمع في الخطوة 1 (مش من الاسم المستعار)
  const USERNAME_RE = /^[a-z0-9_.]{3,24}$/;
  const [username, setUsername] = useState(profile?.username ?? '');
  const [usernameErr, setUsernameErr] = useState('');
  // بند 38: عجلة التاريخ — ورقة سفلية بـ 3 أعمدة
  const [showWheel, setShowWheel] = useState(false);
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [interests, setInterests] = useState<string[]>(profile?.interests ?? []);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [nameErr, setNameErr] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [birthErr, setBirthErr] = useState('');
  const [underage, setUnderage] = useState(false);
  const [busy, setBusy] = useState(false);
  /** البند 87: «متابعة» بيعمل تحقق غير متزامن من السيرفر — الزر
   *  بيورّي تحميل وبيتقفل لحد ما التحقق يخلص */
  const [nextBusy, setNextBusy] = useState(false);

  // البند 91: حالة زر تأكيد عجلة التاريخ + السبب المضمّن لما يكون
  // مقفول — عشان ميموتش بصمت
  const wheelIso = day && month && year ? parseBirthdate(day, month, year) : null;
  const wheelAge = wheelIso ? calcAge(new Date(wheelIso)) : null;
  const wheelDisabled =
    !day || !month || !year || !wheelIso || (wheelAge !== null && wheelAge < 16);
  const wheelDisabledReason = !day || !month || !year
    ? t('completeProfile.pickDateFirst')
    : !wheelIso
      ? t('completeProfile.birthdateInvalid')
      : wheelAge !== null && wheelAge < 16
        ? t('completeProfile.under16Note')
        : null;

  // تعبئة الصورة من الملف لو موجودة
  useEffect(() => {
    if (profile?.avatar_url) {
      avatarSignedUrl(profile.avatar_url).then((u) => setAvatar(u));
    }
  }, [profile?.avatar_url]);

  const pickPhoto = async () => {
    if (!profile) return;
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    // البند 96: رفض الإذن مبيعدّيش بصمت — تنبيه مع زر الإعدادات
    if (!perm.granted) {
      appAlert(t('stories.mediaPermissionTitle'), t('stories.mediaPermissionBody'), [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('stories.openSettings'),
          onPress: () => void Linking.openSettings(),
        },
      ]);
      return;
    }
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
    if (nextBusy) return;
    setNextBusy(true);
    try {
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
            setNameErr('مينفعش الاسم يكون على شكل كود (زي A-1) — اختار اسم تاني');
            setSuggestions([]);
          } else {
            setNameErr('الاسم ده مستخدم بالفعل، جرّب تضيف رقم أو رمز');
            setSuggestions(check.suggestions ?? []);
          }
          return;
        }
        setSuggestions([]);
      }
      setNameErr('');
      // اسم المستخدم: صيغة + تفرّد (profiles_username_key)
      const uname = username.trim().toLowerCase();
      if (uname) {
        if (!USERNAME_RE.test(uname)) {
          setUsernameErr(t('completeProfile.usernameInvalid'));
          return;
        }
        const { data: taken } = await supabase
          .from('profiles')
          .select('id')
          .eq('username', uname)
          .neq('id', profile?.id ?? '')
          .maybeSingle();
        if (taken) {
          setUsernameErr(t('completeProfile.usernameTaken'));
          return;
        }
      }
      setUsernameErr('');
      if (!day || !month || !year) {
        setBirthErr(t('completeProfile.birthdateRequired'));
        return;
      }
      const iso = parseBirthdate(day, month, year);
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
    }
    } finally {
      setNextBusy(false);
    }
  };

  const save = async () => {
    if (!profile) return;
    const iso = parseBirthdate(day, month, year);
    if (!iso) {
      setStep(0);
      setBirthErr(t('completeProfile.birthdateInvalid'));
      return;
    }
    setBusy(true);
    const fields: Partial<Profile> = {
      display_name: displayName.trim() || null,
      username: username.trim().toLowerCase() || null,
      identity_mode: 'public' as const,
      birthdate: iso,
      gender: gender ?? null,
      bio: bio.trim() || null,
      interests,
      // مشاركة معلوماتي مفعّلة — من غيرها الاسم المعروض مش هيبان
      // للناس (shownNameOf بيشترط الاتنين).
      share_info: true,
    };
    const res = await updateMyProfile(profile.id, fields);
    setBusy(false);
    if (!res.ok) {
      if (res.taken) {
        // سباق: الاسم اتاخد بعد التحقق المسبق — نرجع لخطوة الاسم
        setStep(0);
        setNameErr('الاسم ده مستخدم بالفعل، جرّب تضيف رقم أو رمز');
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
      appAlert(t('common.error'), 'اتحفظت بياناتك بس تعذّر تحديث ملفك — دوس إنهاء تاني');
      return;
    }
    router.replace('/(tabs)/home');
  };

  const doSignOut = async () => {
    // البند 86: تسجيل الخروج بيمسح كل التقدم غير المحفوظ (البيانات
    // مش بتتحفظ إلا في الحفظ النهائي) — تأكيد قبل ما يخرج.
    appAlert(t('completeProfile.signOut'), t('completeProfile.signOutConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('completeProfile.signOut'),
        style: 'destructive',
        onPress: async () => {
          await signOut();
          router.replace('/(auth)/login');
        },
      },
    ]);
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
            {profileError ? 'تعذّر تحميل ملفك' : 'ملفك لسه بيتجهز'}
          </Text>
          <Text style={styles.subtitle}>
            {profileError ? 'اتأكد من النت وحاول تاني' : 'حاول تاني بعد شوية'}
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
                <Text style={styles.suggestLabel}>اقتراحات متاحة:</Text>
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
            <Text style={[styles.hint, { marginTop: spacing.xs }]}>
              الاسم ده بيظهر للناس بس لما يكون «مشاركة معلوماتي» مفعّلة —
              وهي هتتفعّل تلقائيًا لما تكمّل.
            </Text>
            <NeonInput
              label={`${t('completeProfile.username')} (${t('common.optional')})`}
              value={username}
              onChangeText={(v) => {
                setUsername(v.toLowerCase());
                setUsernameErr('');
              }}
              autoCapitalize="none"
              maxLength={24}
              error={usernameErr}
              placeholder={t('completeProfile.usernamePlaceholder')}
            />
            <Text style={styles.hint}>{t('completeProfile.usernameHint')}</Text>

            <Text style={[styles.sectionTitle, { marginTop: spacing.lg }]}>
              {t('completeProfile.birthdate')}
            </Text>
            <TouchableOpacity
              style={styles.dateButton}
              onPress={() => setShowWheel(true)}>
              <Text style={styles.dateButtonText}>
                {day && month && year
                  ? `${day} ${AR_MONTHS[Number(month) - 1] ?? ''} ${year}`
                  : t('completeProfile.pickBirthdate')}
              </Text>
              <Text style={{ color: colors.primaryBright }}>⌄</Text>
            </TouchableOpacity>
            {day && month && year && parseBirthdate(day, month, year) ? (
              <Text style={styles.ageLine}>
                {t('completeProfile.yourAge', {
                  age: calcAge(new Date(parseBirthdate(day, month, year) as string)),
                })}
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
                  📷 {t('completeProfile.changePhoto')}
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
              {t('interests.pickUpTo')} — {interests.length}/{MAX_INTERESTS}
            </Text>
            {/* البند 92: الوصول للحد الأقصى بيتقال صراحة بدل ما
                الدوسة تتجاهل بصمت */}
            {interests.length >= MAX_INTERESTS ? (
              <Text style={[styles.hint, { color: colors.danger, marginTop: spacing.xs }]}>
                {t('interests.maxReached')}
              </Text>
            ) : null}
          </>
        )}

        <View style={{ marginTop: spacing.xl }}>
          {step < 1 ? (
            <NeonButton
              title={t('common.continue')}
              onPress={next}
              loading={nextBusy}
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
          {/* البند 98: «تخطي» اتشال — كان بيعمل نفس «إنهاء» بالظبط
              (save) فمكانش فعل تاني أصلاً؛ الفعل الأساسي واحد.
              وتسجيل الخروج مفصول بخط وفوقه مسافة، وبنص مدمّر واضح
              (البند 86) مش نص باهت جنب باقي الأزرار. */}
          <View style={styles.signOutSeparator} />
          <TouchableOpacity onPress={doSignOut} style={styles.backBtn}>
            <Text style={{ color: colors.danger, fontSize: fonts.sizes.md, fontWeight: '700' }}>
              {t('completeProfile.signOut')}
            </Text>
          </TouchableOpacity>
        </View>
      </KeyboardAwareScrollView>

      {/* ورقة عجلة التاريخ السفلية (بند 38) */}
      <Modal
        transparent
        visible={showWheel}
        animationType="slide"
        onRequestClose={() => setShowWheel(false)}>
        <TouchableOpacity
          style={styles.sheetBackdrop}
          activeOpacity={1}
          onPress={() => setShowWheel(false)}>
          <View style={styles.sheet} onStartShouldSetResponder={() => true}>
            <Text style={styles.sheetTitle}>{t('completeProfile.pickBirthdate')}</Text>
            {/* البند 105: التسميات صف مستقل فوق العجلة — وشريط
                الاختيار المركزي (top 88) بيتحاذى مع الصف المختار */}
            <View style={styles.wheelLabelsRow}>
              <Text style={[styles.wheelLabel, { flex: 1 }]}>{t('completeProfile.day')}</Text>
              <Text style={[styles.wheelLabel, { flex: 1.4 }]}>{t('completeProfile.month')}</Text>
              <Text style={[styles.wheelLabel, { flex: 1.2 }]}>{t('completeProfile.year')}</Text>
            </View>
            <View style={styles.wheelRow}>
              <View style={{ flex: 1 }}>
                <WheelColumn
                  colors={colors}
                  selected={day || '1'}
                  onSelect={(v) => {
                    setDay(v);
                    setBirthErr('');
                  }}
                  items={Array.from(
                    {
                      length: daysInMonth(
                        Number(month || '1'),
                        Number(year || new Date().getFullYear()),
                      ),
                    },
                    (_, i) => ({
                      value: String(i + 1),
                      label: String(i + 1),
                    }),
                  )}
                />
              </View>
              <View style={{ flex: 1.4 }}>
                <WheelColumn
                  colors={colors}
                  selected={month || '1'}
                  onSelect={(v) => {
                    setMonth(v);
                    // البند 91: تغيير الشهر ممكن يخلي اليوم غير صالح
                    // (31 ← فبراير) — اليوم بيتقصّص لآخر يوم صالح
                    // بدل ما يفضل 31 صامتاً ويموّت زر التأكيد
                    setDay((d) => {
                      if (!d) return d;
                      const max = daysInMonth(
                        Number(v),
                        Number(year || new Date().getFullYear()),
                      );
                      return Number(d) > max ? String(max) : d;
                    });
                    setBirthErr('');
                  }}
                  items={AR_MONTHS.map((label, i) => ({
                    value: String(i + 1),
                    label,
                  }))}
                />
              </View>
              <View style={{ flex: 1.2 }}>
                <WheelColumn
                  colors={colors}
                  selected={year || String(new Date().getFullYear() - 20)}
                  onSelect={(v) => {
                    setYear(v);
                    // البند 91: تغيير السنة (كبيسة ← عادية) بيقصّص
                    // 29 فبراير لـ 28
                    setDay((d) => {
                      if (!d) return d;
                      const max = daysInMonth(
                        Number(month || '1'),
                        Number(v),
                      );
                      return Number(d) > max ? String(max) : d;
                    });
                    setBirthErr('');
                  }}
                  items={Array.from(
                    // البند 105: قايمة السنة 101 سنة بس (السنة
                    // الحالية − 100) بدل 127 سنة من 1900
                    { length: 101 },
                    (_, i) => {
                      const y = new Date().getFullYear() - i;
                      return { value: String(y), label: String(y) };
                    },
                  )}
                />
              </View>
              <View style={styles.wheelBand} pointerEvents="none" />
            </View>
            {(() => {
              const iso =
                day && month && year ? parseBirthdate(day, month, year) : null;
              if (!iso) return null;
              const age = calcAge(new Date(iso));
              return (
                <View style={{ marginTop: spacing.md }}>
                  <Text style={styles.ageLine}>
                    {`${day} ${AR_MONTHS[Number(month) - 1] ?? ''} ${year} — ${t(
                      'completeProfile.yourAge',
                      { age },
                    )}`}
                  </Text>
                  {age < 16 ? (
                    <Text style={styles.under16Note}>
                      {t('completeProfile.under16Note')}
                    </Text>
                  ) : null}
                </View>
              );
            })()}
            <View style={{ marginTop: spacing.lg }}>
              <NeonButton
                title={t('completeProfile.confirm')}
                onPress={() => {
                  const iso =
                    day && month && year ? parseBirthdate(day, month, year) : null;
                  if (!iso) return;
                  if (calcAge(new Date(iso)) < 16) return;
                  setShowWheel(false);
                }}
                disabled={wheelDisabled}
              />
              {/* البند 91: سبب مضمّن لما التأكيد يكون مقفول */}
              {wheelDisabled && wheelDisabledReason ? (
                <Text style={styles.wheelDisabledReason}>{wheelDisabledReason}</Text>
              ) : null}
              {/* البند 91: زر إلغاء صريح — مش الدوسة على الخلفية بس */}
              <TouchableOpacity
                onPress={() => setShowWheel(false)}
                style={styles.backBtn}>
                <Text style={{ color: colors.muted, fontWeight: '700' }}>
                  {t('common.cancel')}
                </Text>
              </TouchableOpacity>
            </View>
            <View style={{ height: spacing.md }} />
          </View>
        </TouchableOpacity>
      </Modal>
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
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.stroke },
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
  dateButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 14,
  },
  dateButtonText: { color: colors.text, fontSize: fonts.sizes.md, fontWeight: fonts.weights.medium },
  ageLine: {
    color: colors.primaryBright,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.sm,
  },
  under16Note: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: spacing.xs, lineHeight: 20 },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(3,0,8,0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopStartRadius: 22,
    borderTopEndRadius: 22,
    padding: spacing.lg,
    maxHeight: '70%',
  },
  sheetTitle: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
    marginBottom: spacing.md,
  },
  wheelRow: { flexDirection: 'row', gap: spacing.sm, height: 220, position: 'relative' },
  /** البند 105: صف التسميات فوق العجلة (مش جوه كل عمود) عشان
   *  شريط الاختيار المركزي يتحاذى مع الصف المختار */
  wheelLabelsRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.xs },
  /** البند 105: شريط اختيار مركزي — خطّان حوالين الصف المختار */
  wheelBand: {
    position: 'absolute',
    top: 88,
    left: 0,
    right: 0,
    height: 44,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.accent,
  },
  /** البند 91: سبب تعطيل زر تأكيد العجلة */
  wheelDisabledReason: {
    color: colors.danger,
    fontSize: fonts.sizes.sm,
    textAlign: 'center',
    marginTop: spacing.sm,
    lineHeight: 20,
  },
  wheelLabel: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
  },
  errorText: { color: colors.danger, fontSize: fonts.sizes.sm, marginTop: -spacing.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderRadius: radius.full,
    paddingHorizontal: 14,
    paddingVertical: 8,
    minHeight: 44,
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.primaryCalm },
  changePhoto: {
    color: colors.accent,
    fontSize: fonts.sizes.sm,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  backBtn: { alignItems: 'center', paddingVertical: spacing.md },
  /** البند 98: فاصل يفصل تسجيل الخروج (مدمّر) عن باقي الأزرار */
  signOutSeparator: {
    height: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
    marginBottom: spacing.sm,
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
    backgroundColor: colors.surface,
  },
  suggestText: {
    color: colors.primaryBright,
    fontWeight: '700',
    fontSize: fonts.sizes.sm,
  },
});
