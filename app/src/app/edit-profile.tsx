import React, { useEffect, useState, useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { appAlert } from '../lib/dialog';
import { INTEREST_KEYS, MAX_INTERESTS } from '../lib/interests';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { GlowCard, NeonButton, NeonInput, Screen, Skeleton, ToggleRow } from '../components/ui';
import { GlassIconChip } from '../components/GlassIconButton';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../contexts/AuthContext';
import type { IdentityMode, Profile } from '../lib/types';
import {
  avatarSignedUrl,
  checkGhostAliasAvailable,
  deleteIdentityStoragePaths,
  setGhostAlias,
  suggestDisplayNames,
  switchIdentity,
  updateMyProfile,
  updatePrivacySetting,
  uploadAvatar,
  validateDisplayName,
} from '../services/profile';
import { clearGhostLocalData, clearSignedUrlCaches, isValidGhostAlias } from '../lib/ghost';
import { clearDecryptedMediaCache, clearGhostE2EESecrets } from '../lib/e2ee';
import { listGhostConversations } from '../services/chat';
import { clearTabCachePrefix } from '../lib/tabCache';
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

function EditProfileForm({ profile }: { profile: Profile }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { refreshProfile, refreshIdentity, ghostId } = useAuth();
  const [displayName, setDisplayName] = useState(profile.display_name ?? '');
  const [username, setUsername] = useState(profile.username ?? '');
  const [bio, setBio] = useState(profile.bio ?? '');
  const [avatar, setAvatar] = useState<string | null>(null);
  const [interests, setInterests] = useState<string[]>(profile.interests ?? []);
  const [busy, setBusy] = useState(false);
  /** تبديل هوية جارٍ — بيمنع ضغطتين متزامنتين على وضع الهوية */
  const [switching, setSwitching] = useState(false);
  const [usernameErr, setUsernameErr] = useState('');
  const [nameErr, setNameErr] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  /** اسم الشبح — بيتعيّن قبل أول دخول لوضع الشبح، وبيتغيّر من هنا
   *  بس والهوية عامة (كولداون 30 يوم على الخادم) */
  const [ghostAlias, setGhostAliasInput] = useState(profile.ghost_alias ?? '');
  const [ghostAliasErr, setGhostAliasErr] = useState('');
  const [ghostAliasBusy, setGhostAliasBusy] = useState(false);

  useEffect(() => {
    let live = true;
    avatarSignedUrl(profile.avatar_url).then((u) => {
      if (live) setAvatar(u);
    });
    return () => {
      live = false;
    };
  }, [profile.avatar_url]);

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
    setBusy(true);
    const res = await updateMyProfile(profile.id, {
      display_name: displayName.trim() || null,
      username: uname || null,
      bio: bio.trim() || null,
      interests,
    });
    setBusy(false);
    if (!res.ok) {
      if (res.taken) {
        if (res.takenField === 'display_name') {
          setNameErr('الاسم ده مستخدم بالفعل، جرّب تضيف رقم أو رمز');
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

  const setPrivacy = async (
    field: 'discoverable' | 'share_photo' | 'share_info' | 'show_last_seen',
    value: string | boolean,
  ) => {
    const ok = await updatePrivacySetting(profile.id, field, value);
    if (ok) await refreshProfile();
    else appAlert(t('common.error'), t('common.error'));
  };

  /** حفظ اسم الشبح — لازم قبل أول دخول لوضع الشبح، وبيتغيّر بس
   *  والهوية عامة (الخادم بيرفض غير كده + كولداون 30 يوم). */
  const saveGhostAlias = async (): Promise<boolean> => {
    const name = ghostAlias.trim();
    if (!isValidGhostAlias(name)) {
      setGhostAliasErr('الاسم من 3 لـ 20 حرف — حروف وأرقام و _ بس');
      return false;
    }
    setGhostAliasBusy(true);
    const avail = await checkGhostAliasAvailable(name);
    if (!avail.available) {
      setGhostAliasBusy(false);
      setGhostAliasErr(
        avail.reason === 'taken'
          ? 'الاسم ده مستخدم بالفعل — جرّب اسم تاني'
          : avail.reason === 'blocked'
            ? 'الاسم ده محجوز — اختار اسم تاني'
            : avail.reason === 'own_real_name'
              ? 'مينفعش اسم الشبح يبقى اسمك الحقيقي'
              : 'الاسم مش مقبول',
      );
      return false;
    }
    const res = await setGhostAlias(name);
    setGhostAliasBusy(false);
    if (!res.ok) {
      setGhostAliasErr(
        res.reason === 'cooldown'
          ? 'تقدر تغيّر اسم الشبح مرة كل 30 يوم'
          : res.reason === 'must_be_public'
            ? 'غيّر الاسم وإنت في الوضع العام بس'
            : 'تعذّر حفظ الاسم — حاول تاني',
      );
      return false;
    }
    setGhostAliasErr('');
    await refreshProfile();
    await refreshIdentity();
    return true;
  };

  /** تبديل الهوية عبر switch_identity / switch-to-public (المسار
   *  الوحيد — مش تحديث مباشر لـ identity_mode): الرجوع للعام بيحذف
   *  محادثات الشبح نهائيًا من الطرفين على الخادم (عملية ذرية واحدة)
   *  وبيمسح وسائطها من التخزين، وبعدها الكاش بيتمسح والملف والهوية
   *  بيتحدثوا. الفشل بيسيب كل حاجة زي ما هي (من غير تغيير حالة محلية). */
  const switchMode = (m: IdentityMode) => {
    if (m === profile.identity_mode || busy || switching) return;
    if (m === 'ghost' && !profile.ghost_alias && !ghostAlias.trim()) {
      setGhostAliasErr('اختار اسم للشبح الأول (3–20 حرف)');
      return;
    }
    appAlert(
      'تبديل الهوية',
      m === 'public'
        ? 'الشاتات المخفية هتتمسح نهائي من الطرفين — مفيش استرجاع.'
        : 'هتدخل وضع الشبح: شاتاتك العامة هتختفي من القايمة لحد ما ترجع عام، والشاتات الشبح ليها قايمة منفصلة فاضية.',
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: 'بدّل',
          style: 'destructive',
          onPress: () => void doSwitchMode(m),
        },
      ],
    );
  };

  const doSwitchMode = async (m: IdentityMode) => {
    setSwitching(true);
    // دخول الشبح من غير اسم محفوظ: احفظ الاسم الأول (لازم والهوية عامة).
    if (m === 'ghost' && !profile.ghost_alias) {
      const ok = await saveGhostAlias();
      if (!ok) {
        setSwitching(false);
        return;
      }
    }
    // الرجوع للعام: جهّز قايمة محادثات الشبح + الهوية الشبحية قبل
    // التبديل — بعد التبديل المحادثات دي بتتمسح من الخادم، وأسرار
    // تشفيرها لازم تتمسح من الجهاز معاها (E2EE).
    const switchingToPublic = m === 'public';
    const ghostIdBefore = ghostId;
    const ghostConvIds = switchingToPublic
      ? (await listGhostConversations()).map((g) => g.id)
      : [];
    const res = await switchIdentity(m);
    if (!res.ok) {
      setSwitching(false);
      appAlert(t('common.error'), 'تعذّر تبديل الهوية — حاول تاني');
      return;
    }
    if (res.storage_paths?.length) {
      await deleteIdentityStoragePaths(res.storage_paths);
    }
    if (switchingToPublic) {
      // أسرار تشفير الشبح (المفتاح الخاص + مفاتيح المحادثات
      // المشتركة) + ملفات الوسائط المفكوكة بتتمسح من الجهاز —
      // محادثات الشبح اتمسحت من الخادم فمبقاش ليها لازمة.
      await clearGhostE2EESecrets(ghostIdBefore, ghostConvIds);
      await clearDecryptedMediaCache();
    }
    // كاش الهوية القديمة (شاتات + روابط وسائط موقّعة + ملف محفوظ)
    // مينفعش يظهر للهوية الجديدة — الاتجاهين.
    await clearTabCachePrefix(`tabcache:chats:${profile.id}:`);
    clearSignedUrlCaches();
    await clearGhostLocalData(profile.id);
    await refreshProfile();
    await refreshIdentity();
    setSwitching(false);
  };

  return (
    <Screen title={t('editProfile.title')}>
      <KeyboardAwareScrollView bottomOffset={24} showsVerticalScrollIndicator={false}>
        <View style={{ alignItems: 'center', marginBottom: spacing.lg }}>
          <TouchableOpacity onPress={pickPhoto}>
            <Avatar
              uri={avatar}
              name={displayName.trim() || profile.anonymous_alias}
              size={96}
            />
            <Text style={styles.changePhoto}>📷 {t('editProfile.changePhoto')}</Text>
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

        <NeonButton title={t('common.save')} onPress={save} loading={busy} />

        <Text style={[styles.title, { marginTop: spacing.xl }]}>{t('editProfile.privacy')}</Text>
        <GlowCard>
          <Text style={styles.privacyLabel}>{t('editProfile.identityMode')}</Text>
          <View style={styles.modeRow}>
            {(['ghost', 'public'] as IdentityMode[]).map((m) => {
              const active = profile.identity_mode === m;
              return (
                <TouchableOpacity
                  key={m}
                  disabled={switching}
                  onPress={() => switchMode(m)}
                  style={[styles.modeChip, active && styles.modeChipActive]}>
                  <Text style={{ color: active ? colors.onPrimary : colors.muted, fontWeight: '700' }}>
                    {m === 'ghost' ? `🕶 ${t('common.anonymous')}` : `🌐 ${t('common.public')}`}
                  </Text>
                  <Text
                    style={{
                      color: active ? colors.onPrimary : colors.faint,
                      fontSize: fonts.sizes.xs,
                      textAlign: 'center',
                    }}>
                    {m === 'ghost'
                      ? t('editProfile.identityAnonymousDesc')
                      : t('editProfile.identityPublicDesc')}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <NeonInput
            label="اسم الشبح"
            value={ghostAlias}
            onChangeText={(v) => {
              setGhostAliasInput(v);
              setGhostAliasErr('');
            }}
            maxLength={20}
            error={ghostAliasErr}
            placeholder="مثال: Shadow_42"
          />
          <Text style={styles.hint}>
            الاسم اللي بيظهر لغيرك في وضع الشبح — فريد، 3–20 حرف، ومينفعش
            يبقى اسمك الحقيقي. التغيير مرة كل 30 يوم، وبس وإنت في الوضع العام.
          </Text>
          <NeonButton
            title="حفظ اسم الشبح"
            onPress={() => void saveGhostAlias()}
            loading={ghostAliasBusy}
          />

          <ToggleRow
            title={t('editProfile.discoverable')}
            desc={t('editProfile.discoverableDesc')}
            value={profile.discoverable}
            onChange={(v) => setPrivacy('discoverable', v)}
          />
          <ToggleRow
            title={t('editProfile.sharePhoto')}
            desc={t('editProfile.sharePhotoDesc')}
            value={profile.share_photo}
            onChange={(v) => setPrivacy('share_photo', v)}
          />
          <ToggleRow
            title={t('editProfile.shareInfo')}
            desc={t('editProfile.shareInfoDesc')}
            value={profile.share_info}
            onChange={(v) => setPrivacy('share_info', v)}
          />
          <ToggleRow
            title={t('editProfile.showLastSeen')}
            desc={t('editProfile.showLastSeenDesc')}
            value={profile.show_last_seen}
            onChange={(v) => setPrivacy('show_last_seen', v)}
          />
        </GlowCard>

        <GlowCard style={{ marginTop: spacing.md }}>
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
        </GlowCard>
        <View style={{ height: spacing.xxl }} />
      </KeyboardAwareScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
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
    borderWidth: 1,
    borderColor: colors.stroke,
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
  privacyLabel: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    marginBottom: spacing.md,
  },
  modeRow: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.sm },
  modeChip: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.md,
    padding: spacing.md,
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surface,
  },
  modeChipActive: { backgroundColor: colors.primary, borderColor: colors.primaryBright },
  sectionTitle: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    marginBottom: spacing.md,
  },
  interestChip: {
    borderWidth: 1,
    borderColor: colors.stroke,
    backgroundColor: colors.card,
    borderRadius: radius.full,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  interestChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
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
    borderWidth: 1,
    borderColor: colors.accent,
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
