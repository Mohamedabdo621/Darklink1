import React, { useMemo } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { isAppRTL } from '../lib/direction';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Paths } from 'expo-file-system';
import { appAlert, appPrompt } from '../lib/dialog';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { WebPageScroll } from '../components/WebPageScroll';
import { GlowCard, NeonButton, Screen, ToggleRow } from '../components/ui';
import { GlassIconChip } from '../components/GlassIconButton';
import { Avatar } from '../components/Avatar';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import {
  loadChatWallpaper,
  saveChatWallpaper,
  type ChatWallpaper,
  type FontSize,
} from '../contexts/ThemeContext';
import {
  authenticateBiometric,
  biometricsAvailable,
  hasPin,
  isLockEnabled,
  setLockEnabled,
  setPin,
  verifyPin,
} from '../lib/applock';
import { loadDataSaver, setDataSaver } from '../lib/dataSaver';
import { reloadForDirection, setLanguage } from '../i18n';
import { supabase } from '../lib/supabase';
import {
  createKeyBackup,
  ensureMyDevice,
  generateRecoveryCode,
  listMyDevices,
  restoreKeyBackup,
  revokeDevice,
  type E2EEDeviceRow,
} from '../lib/e2ee';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import {
  DEFAULT_NOTIFICATION_SOUND,
  getNotificationSound,
  isNotificationVibrationEnabled,
  NOTIFICATION_SOUNDS,
  setNotificationSound,
  setNotificationVibrationEnabled,
  type NotificationSound,
} from '../services/push';
import {
  fetchBlockedUsers,
  fetchPublicProfile,
  unblockUser,
} from '../services/social';
import type { Language, NotificationType } from '../lib/types';
import type { ThemeColors, ThemeMode } from '../theme';
import { fonts, spacing } from '../theme';

/** تفضيلات الإشعارات لكل نوع — محفوظة محليًا (AsyncStorage) ومتزامنة
 *  مع profiles.notif_disabled على الخادم (الخادم هو المرجع: push-send
 *  بيتخطى الأنواع المعطّلة قبل الإرسال). القايمة هنا هي أنواع
 *  الإشعارات في التطبيق (lib/types.ts: NotificationType). */
const NOTIF_PREFS_KEY = 'darklink:notif-prefs';
const NOTIF_TYPES: { key: NotificationType; label: string; desc: string }[] = [
  { key: 'new_message', label: 'misc.notifNewMessage', desc: 'misc.notifNewMessageDesc' },
  { key: 'voice_note', label: 'misc.notifVoice', desc: 'misc.notifVoiceDesc' },
  { key: 'post_like', label: 'misc.notifPostLike', desc: 'misc.notifPostLikeDesc' },
  { key: 'post_comment', label: 'misc.notifPostComment', desc: 'misc.notifPostCommentDesc' },
  { key: 'account', label: 'misc.notifAccount', desc: 'misc.notifAccountDesc' },
  { key: 'security', label: 'misc.notifSecurity', desc: 'misc.notifSecurityDesc' },
  { key: 'app_update', label: 'misc.notifAppUpdate', desc: 'misc.notifAppUpdateDesc' },
];

/** مفتاح اسم صوت الإشعار في locales حسب رقمه (settings.notifSound<id>). */
const soundLabelKey = (id: number) => `settings.notifSound${id}`;

const WALLPAPER_OPTIONS: { key: ChatWallpaper; label: string }[] = [
  // اختيار واحد بس — حسب الثيم (افتراضي). الفاتحة/الغامقة/بدون خلفية
  // اتشالوا بطلب Alex (2026-11-28): الثيم الافتراضي بس.
  { key: 'default', label: 'misc.wallpaperDefault' },
];

const FONT_OPTIONS: { key: FontSize; label: string }[] = [
  { key: 'small', label: 'misc.fontSmall' },
  { key: 'medium', label: 'misc.fontMedium' },
  { key: 'large', label: 'misc.fontLarge' },
];

function fmtBytes(n: number | null): string {
  if (n === null || n === undefined) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export default function Settings() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  const { signOut, profile } = useAuth();
  const { mode, setMode, fontSize, setFontSize } = useTheme();
  const [blockedList, setBlockedList] = React.useState<
    { id: string; name: string }[]
  >([]);
  const [lockOn, setLockOn] = React.useState(false);
  const [saverOn, setSaverOn] = React.useState(false);
  const [wallpaper, setWallpaper] = React.useState<ChatWallpaper>('default');
  const [notifPrefs, setNotifPrefs] = React.useState<Record<NotificationType, boolean>>(
    () =>
      Object.fromEntries(NOTIF_TYPES.map((n) => [n.key, true])) as Record<
        NotificationType,
        boolean
      >,
  );
  // اهتزاز خفيف عند وصول إشعار — مفتاح محلي للجهاز (افتراضي شغال).
  // الصوت شغال دايمًا من غير مفتاح (قرار Alex).
  const [vibrateOn, setVibrateOn] = React.useState(true);
  // صوت الإشعار المختار — الافتراضي #7 «بلبل».
  const [soundFile, setSoundFile] = React.useState(
    DEFAULT_NOTIFICATION_SOUND,
  );
  // معاينة الصوت في المنتقي — مشغّل واحد لكل الأصوات.
  const previewPlayer = useAudioPlayer();
  const previewStatus = useAudioPlayerStatus(previewPlayer);
  const [previewId, setPreviewId] = React.useState<number | null>(null);
  // التخزين: حجم الكاش (ملفات مؤقتة في Paths.cache) + حجم بيانات
  // AsyncStorage المحلية (تقدير: طول النصوص × 2 بايت تقريبًا).
  const [cacheBytes, setCacheBytes] = React.useState<number | null>(null);
  const [localBytes, setLocalBytes] = React.useState<number | null>(null);
  const [clearingCache, setClearingCache] = React.useState(false);
  const [cacheMsg, setCacheMsg] = React.useState('');
  const [e2eeDevices, setE2eeDevices] = React.useState<
    (E2EEDeviceRow & { isCurrent: boolean })[]
  >([]);
  const [showOldDevices, setShowOldDevices] = React.useState(false);

  const refreshE2eeDevices = async () => {
    if (!profile?.id) return;
    try {
      await ensureMyDevice(profile.id);
      setE2eeDevices(await listMyDevices(profile.id));
    } catch {
      setE2eeDevices([]);
    }
  };

  React.useEffect(() => {
    // جلب أجهزة التشفير عند فتح الإعدادات
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshE2eeDevices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  const onCreateKeyBackup = () => {
    if (!profile?.id) return;
    appPrompt(
      t('settings.e2eeBackupPassTitle'),
      t('settings.e2eeBackupPassBody'),
      t('common.confirm'),
      (value) => {
        const pass = value.trim();
        void (async () => {
          try {
            if (pass && pass.length < 12) {
              appAlert('', t('settings.e2eePassTooShort'));
              return;
            }
            const code = pass ? null : generateRecoveryCode();
            await createKeyBackup(profile.id, pass || (code as string));
            await refreshE2eeDevices();
            if (code) {
              appAlert(
                t('settings.e2eeRecoveryCodeTitle'),
                `${t('settings.e2eeRecoveryCodeBody')}\n${code}`,
              );
            } else {
              appAlert('', t('settings.e2eeBackupDone'));
            }
          } catch {
            appAlert(t('common.error'), t('settings.e2eeRestoreFailed'));
          }
        })();
      },
      { secure: true },
    );
  };

  const onRestoreKeyBackup = () => {
    if (!profile?.id) return;
    appPrompt(
      t('settings.e2eeRestoreTitle'),
      t('settings.e2eeRestoreBody'),
      t('common.confirm'),
      (value) => {
        void (async () => {
          try {
            const ok = await restoreKeyBackup(profile.id, value.trim());
            if (ok) {
              await refreshE2eeDevices();
              appAlert('', t('settings.e2eeRestoreDone'));
            } else {
              appAlert('', t('settings.e2eeRestoreFailed'));
            }
          } catch {
            appAlert('', t('settings.e2eeRestoreFailed'));
          }
        })();
      },
      { secure: true },
    );
  };

  const refreshStorage = async () => {
    try {
      const keys = await AsyncStorage.getAllKeys();
      const pairs = await AsyncStorage.multiGet(keys);
      let total = 0;
      for (const [, v] of pairs) total += (v ?? '').length * 2;
      setLocalBytes(total);
    } catch {
      setLocalBytes(null);
    }
    if (Platform.OS === 'web') {
      setCacheBytes(null);
      return;
    }
    try {
      setCacheBytes(Paths.cache.size);
    } catch {
      setCacheBytes(null);
    }
  };

  React.useEffect(() => {
    (async () => {
      setLockOn(await isLockEnabled());
      setSaverOn(await loadDataSaver());
      setWallpaper(await loadChatWallpaper());
      setVibrateOn(await isNotificationVibrationEnabled());
      setSoundFile(await getNotificationSound());
      try {
        const raw = await AsyncStorage.getItem(NOTIF_PREFS_KEY);
        if (raw) {
          const disabled = JSON.parse(raw) as string[];
          if (Array.isArray(disabled)) {
            setNotifPrefs((prev) => {
              const next = { ...prev };
              for (const k of disabled) {
                if (k in next) next[k as NotificationType] = false;
              }
              return next;
            });
          }
        }
      } catch {
        // تجاهل — الافتراضي: الكل شغال
      }
      await refreshStorage();
    })();
  }, []);

  // تفضيلات الإشعارات من الخادم (profiles.notif_disabled) — هي المرجع
  // وتتفوق على المحلي: لو نوع معطّل على الخادم، يتقفل هنا حتى لو
  // المحلي كان شغّاله (مثلًا بعد تغيير من جهاز تاني).
  React.useEffect(() => {
    const disabled = profile?.notif_disabled ?? [];
    if (!disabled.length) return;
    // مزامنة تفضيلات الخادم إلى الحالة المحلية عند الفتح
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNotifPrefs((prev) => {
      const next = { ...prev };
      for (const k of disabled) {
        if (k in next) next[k as NotificationType] = false;
      }
      return next;
    });
  }, [profile?.notif_disabled]);

  /** مسح الكاش: بيمسح بس محتويات مجلد الكاش بتاع expo-file-system
   *  (Paths.cache) — نسخ وسائط منزّلة وملفات مؤقتة. مبيقربش من:
   *  المسودات (darklink:draft:*)، قائمة انتظار الرسايل (outbox)،
   *  جلسة الدخول، أو أي إعداد (ثيم/لغة/حجم خط/خلفية/إشعارات). */
  const onClearCache = async () => {
    if (Platform.OS === 'web') return;
    setClearingCache(true);
    setCacheMsg('');
    let freed = 0;
    try {
      const entries = Paths.cache.list();
      for (const e of entries) {
        try {
          freed += e.size ?? 0;
          e.delete();
        } catch {
          // ملف مشغول/متمسح — كمّل
        }
      }
    } catch {
      // مجلد الكاش نفسه مش متاح
    }
    setClearingCache(false);
    setCacheMsg(t('misc.cacheCleared', { size: fmtBytes(freed) }));
    await refreshStorage();
  };

  const onToggleNotif = async (key: NotificationType, v: boolean) => {
    const next = { ...notifPrefs, [key]: v };
    setNotifPrefs(next);
    const disabled = Object.entries(next)
      .filter(([, on]) => !on)
      .map(([k]) => k);
    try {
      await AsyncStorage.setItem(NOTIF_PREFS_KEY, JSON.stringify(disabled));
    } catch {
      // تجاهل
    }
    // مزامنة مع الخادم — push-send بيحترمها قبل الإرسال
    if (profile?.id) {
      try {
        await supabase
          .from('profiles')
          .update({ notif_disabled: disabled })
          .eq('id', profile.id);
      } catch {
        // تجاهل — المحلي بيضل، والخادم بيتزامن في الفتحة الجاية
      }
    }
  };

  /** مفتاح الاهتزاز — محلي للجهاز بس (مش على الخادم). الصوت
   *  شغال دايمًا من غير مفتاح. */
  const onToggleVibrate = async (v: boolean) => {
    setVibrateOn(v);
    await setNotificationVibrationEnabled(v);
  };

  /** اختيار صوت الإشعار — بيتسجّل محليًا وعلى الخادم (عشان
   *  push-send يبعت بيه)، وبيتطبق من أول إشعار بعده. */
  const onPickSound = async (file: string) => {
    setSoundFile(file);
    await setNotificationSound(file, profile?.id);
  };

  /** معاينة صوت من المنتقي — دوس تاني على نفس الصوت يوقفه. */
  const playPreview = (s: NotificationSound) => {
    try {
      if (previewId === s.id && previewStatus.playing) {
        previewPlayer.pause();
        setPreviewId(null);
        return;
      }
      previewPlayer.replace(s.asset);
      previewPlayer.play();
      setPreviewId(s.id);
    } catch {
      // تجاهل — المعاينة اختيارية
    }
  };

  // لما المعاينة تخلص، شيل علامة التشغيل من الصف
  React.useEffect(() => {
    if (
      previewId !== null &&
      !previewStatus.playing &&
      previewStatus.didJustFinish
    ) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPreviewId(null);
    }
  }, [previewStatus.playing, previewStatus.didJustFinish, previewId]);

  const onPickWallpaper = async (w: ChatWallpaper) => {
    setWallpaper(w);
    await saveChatWallpaper(w);
  };

  /** تفعيل/إيقاف قفل التطبيق — التفعيل يحتاج بصمة مسجلة أو PIN،
   *  والإيقاف يحتاج تأكيد بالبصمة أو الـ PIN الأول. */
  const onToggleLock = async (v: boolean) => {
    if (v) {
      const bio = await biometricsAvailable();
      if (bio.hardware && bio.enrolled) {
        await setLockEnabled(true);
        setLockOn(true);
        appAlert(t('settings.appLock'), t('settings.appLockEnabled'));
        return;
      }
      if (await hasPin()) {
        await setLockEnabled(true);
        setLockOn(true);
        appAlert(t('settings.appLock'), t('settings.appLockEnabled'));
        return;
      }
      // مفيش بصمة ولا PIN — لازم يعيّن PIN الأول
      appPrompt(
        t('settings.appLockSetPin'),
        t('settings.appLockPinPrompt'),
        t('common.continue'),
        (pin1) => {
          if (!/^\d{4,8}$/.test(pin1.trim())) return;
          appPrompt(
            t('settings.appLockSetPin'),
            t('settings.appLockPinConfirm'),
            t('common.save'),
            async (pin2) => {
              if (pin1.trim() !== pin2.trim()) {
                appAlert(t('common.error'), t('settings.appLockPinMismatch'));
                return;
              }
              await setPin(pin1.trim());
              await setLockEnabled(true);
              setLockOn(true);
              appAlert(t('settings.appLock'), t('settings.appLockEnabled'));
            },
            { secure: true, numeric: true },
          );
        },
        { secure: true, numeric: true },
      );
      return;
    }
    const bio = await biometricsAvailable();
    if (bio.hardware && bio.enrolled) {
      const ok = await authenticateBiometric(t('chat.unlockBiometrics'));
      if (!ok) return;
      await setLockEnabled(false);
      setLockOn(false);
      appAlert(t('settings.appLock'), t('settings.appLockDisabled'));
      return;
    }
    if (await hasPin()) {
      appPrompt(
        t('settings.appLock'),
        t('chat.unlockPin'),
        t('common.continue'),
        async (pin) => {
          if (await verifyPin(pin.trim())) {
            await setLockEnabled(false);
            setLockOn(false);
            appAlert(t('settings.appLock'), t('settings.appLockDisabled'));
          } else {
            appAlert(t('common.error'), t('chat.unlockFailed'));
          }
        },
        { secure: true, numeric: true },
      );
      return;
    }
    await setLockEnabled(false);
    setLockOn(false);
  };

  const onToggleSaver = async (v: boolean) => {
    setSaverOn(v);
    await setDataSaver(v);
  };

  React.useEffect(() => {
    (async () => {
      if (!profile) return;
      const ids = await fetchBlockedUsers(profile.id);
      const list: { id: string; name: string }[] = [];
      for (const bid of ids) {
        const p = await fetchPublicProfile(bid);
        list.push({ id: bid, name: p?.shown_name ?? bid.slice(0, 8) });
      }
      setBlockedList(list);
    })();
  }, [profile]);

  const unblock = async (otherId: string) => {
    if (!profile) return;
    if (await unblockUser(profile.id, otherId)) {
      setBlockedList((prev) => prev.filter((b) => b.id !== otherId));
    }
  };

  const changeLanguage = async (lang: Language) => {
    if (!profile) return;
    // الانعكاس لحظي: حفظ اللغة + قاعدة البيانات الأول، وبعدين
    // إعادة تحميل فورية لو الاتجاه اتقلب — بلا رسالة «أعد التشغيل».
    const flips = await setLanguage(lang);
    await supabase.from('profiles').update({ language: lang }).eq('id', profile.id);
    if (flips) await reloadForDirection();
  };

  const doLogout = () => {
    // تأكيد قبل الخروج — ضغطة مقصودة مش بالغلط.
    appAlert(t('auth.logout'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('auth.logout'),
        onPress: async () => {
          await signOut();
          router.replace('/(auth)/login');
        },
      },
    ]);
  };

  const deleteAccount = () => {
    appAlert(t('settings.deleteAccount'), t('settings.deleteConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: () => {
          appAlert(t('settings.deleteAccount'), t('settings.deleteConfirm2'), [
            { text: t('common.cancel'), style: 'cancel' },
            {
              text: t('common.delete'),
              style: 'destructive',
              onPress: async () => {
                const { error } = await supabase.functions.invoke('delete-account');
                if (error) {
                  appAlert(t('common.error'), t('common.error'));
                  return;
                }
                await signOut();
                router.replace('/(auth)/login');
              },
            },
          ]);
        },
      },
    ]);
  };

  return (
    <Screen title={t('settings.title')}>
      <WebPageScroll showsVerticalScrollIndicator={false}>
        {/* صف الحساب فوق */}
        {profile ? (
          <TouchableOpacity
            style={styles.accountRow}
            onPress={() => router.push('/edit-profile')}>
            <Avatar
              uri={null}
              name={profile.display_name ?? profile.anonymous_alias}
              size={52}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.accountName} numberOfLines={1}>
                {profile.display_name ?? profile.anonymous_alias}
              </Text>
              <Text style={styles.rowDesc} numberOfLines={1}>
                {profile.username ? `@${profile.username}` : ''}
                {profile.username && profile.public_code ? ' · ' : ''}
                {profile.public_code ?? ''}
              </Text>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={20} color={colors.faint} />
          </TouchableOpacity>
        ) : null}
        <Text style={styles.section}>{t('settings.account')}</Text>
        <GlowCard>
          <TouchableOpacity
            style={styles.row}
            onPress={() => router.push('/edit-profile')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}>
              <GlassIconChip name="person-outline" size={14} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                  {t('editProfile.title')}
                </Text>
                <Text style={styles.rowDesc}>{t('misc.profileRowDesc')}</Text>
              </View>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.row}
            onPress={() => router.push('/(auth)/forgot-password')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="key-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('settings.changePassword')}
              </Text>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.row}
            onPress={() => router.push('/trust-center')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="shield-checkmark-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('settings.trustCenter')}
              </Text>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.row} onPress={() => router.push('/support')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="chatbox-ellipses-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('settings.support')}
              </Text>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.row} onPress={() => router.push('/legal')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}>
              <GlassIconChip name="document-text-outline" size={14} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                  {t('settings.legal')}
                </Text>
                <Text style={styles.rowDesc}>{t('misc.legalRowDesc')}</Text>
              </View>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
        </GlowCard>

        <Text style={styles.section}>{t('settings.language')}</Text>
        <GlowCard>
          {(['ar', 'en'] as Language[]).map((l) => (
            <TouchableOpacity key={l} onPress={() => changeLanguage(l)} style={styles.row}>
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {l === 'ar' ? 'العربية' : 'English'}
              </Text>
              {i18n.language === l ? <Ionicons name="checkmark" size={20} color={colors.accent} /> : null}
            </TouchableOpacity>
          ))}
        </GlowCard>

        <View style={styles.sectionRow}>
          <GlassIconChip name="color-palette-outline" size={14} />
          <Text style={[styles.section, { marginTop: 0, marginBottom: 0 }]}>
            {t('settings.appearance')}
          </Text>
        </View>
        <GlowCard>
          {(
            [
              ['dark', t('settings.themeDark')],
              ['light', t('settings.themeLight')],
            ] as [ThemeMode, string][]
          ).map(([m, label]) => (
            <TouchableOpacity key={m} onPress={() => void setMode(m)} style={styles.row}>
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>{label}</Text>
              {mode === m ? <Ionicons name="checkmark" size={20} color={colors.accent} /> : null}
            </TouchableOpacity>
          ))}
        </GlowCard>

        <View style={styles.sectionRow}>
          <GlassIconChip name="text-outline" size={14} />
          <Text style={[styles.section, { marginTop: 0, marginBottom: 0 }]}>
            {t('misc.fontSize')}
          </Text>
        </View>
        <GlowCard>
          {FONT_OPTIONS.map((f) => (
            <TouchableOpacity
              key={f.key}
              onPress={() => void setFontSize(f.key)}
              style={styles.row}>
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t(f.label)}
              </Text>
              {fontSize === f.key ? <Ionicons name="checkmark" size={20} color={colors.accent} /> : null}
            </TouchableOpacity>
          ))}
        </GlowCard>

        <View style={styles.sectionRow}>
          <GlassIconChip name="image-outline" size={14} />
          <Text style={[styles.section, { marginTop: 0, marginBottom: 0 }]}>
            {t('misc.chatWallpaper')}
          </Text>
        </View>
        {/* خلفية الشات: سطح هادي (GlowCard) والصورة المصغرة فوقه */}
        <GlowCard>
          {WALLPAPER_OPTIONS.map((w) => (
            <TouchableOpacity
              key={w.key}
              onPress={() => void onPickWallpaper(w.key)}
              style={styles.row}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                <View style={[styles.wpThumb, { backgroundColor: colors.primary }]} />
                <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                  {t(w.label)}
                </Text>
              </View>
              {wallpaper === w.key ? (
                <Ionicons name="checkmark" size={20} color={colors.accent} />
              ) : null}
            </TouchableOpacity>
          ))}
        </GlowCard>

        <View style={styles.sectionRow}>
          <GlassIconChip name="lock-closed-outline" size={14} />
          <Text style={[styles.section, { marginTop: 0, marginBottom: 0 }]}>
            {t('settings.appLock')}
          </Text>
        </View>
        {/* حشوة أفقية حوالين المفاتيح: المفتاح كان لازق في طرف الكارت
            وبيتقصّ جزئيًا في الثيمين — الحشوة دي بتسيب مسافة أمان. */}
        <GlowCard>
          <View style={styles.toggleWrap}>
            <ToggleRow
              title={t('settings.appLock')}
              desc={t('settings.appLockDesc')}
              value={lockOn}
              onChange={(v) => void onToggleLock(v)}
            />
          </View>
          <View style={styles.toggleWrap}>
            <ToggleRow
              title={t('settings.dataSaver')}
              desc={t('settings.dataSaverDesc')}
              value={saverOn}
              onChange={(v) => void onToggleSaver(v)}
            />
          </View>
        </GlowCard>

        <View style={styles.sectionRow}>
          <GlassIconChip name="notifications-outline" size={14} />
          <Text style={[styles.section, { marginTop: 0, marginBottom: 0 }]}>
            {t('misc.notifPrefs')}
          </Text>
        </View>
        <GlowCard>
          {NOTIF_TYPES.map((n) => (
            <View key={n.key} style={styles.toggleWrap}>
              <ToggleRow
                title={t(n.label)}
                desc={t(n.desc)}
                value={notifPrefs[n.key]}
                onChange={(v) => void onToggleNotif(n.key, v)}
              />
            </View>
          ))}
          <View style={styles.toggleWrap}>
            <ToggleRow
              title={t('settings.notifVibrate')}
              desc={t('settings.notifVibrateDesc')}
              value={vibrateOn}
              onChange={(v) => void onToggleVibrate(v)}
            />
          </View>
          <Text
            style={{
              color: colors.muted,
              fontSize: fonts.sizes.sm,
              fontWeight: '700',
              marginTop: spacing.md,
              marginBottom: spacing.sm,
            }}>
            {t('settings.notifSound')}
          </Text>
          {NOTIFICATION_SOUNDS.map((s) => (
            <TouchableOpacity
              key={s.id}
              style={styles.row}
              onPress={() => void onPickSound(s.file)}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.sm,
                  flex: 1,
                }}>
                <GlassIconChip
                  name={
                    soundFile === s.file
                      ? 'checkmark-circle'
                      : 'ellipse-outline'
                  }
                  size={14}
                />
                <Text
                  style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                  {t(soundLabelKey(s.id))}
                </Text>
              </View>
              <TouchableOpacity onPress={() => playPreview(s)} hitSlop={8}>
                <GlassIconChip
                  name={
                    previewId === s.id && previewStatus.playing
                      ? 'pause-outline'
                      : 'play-outline'
                  }
                  size={14}
                />
              </TouchableOpacity>
            </TouchableOpacity>
          ))}
        </GlowCard>

        <View style={styles.sectionRow}>
          <GlassIconChip name="folder-outline" size={14} />
          <Text style={[styles.section, { marginTop: 0, marginBottom: 0 }]}>
            {t('misc.storage')}
          </Text>
        </View>
        <GlowCard>
          <View style={styles.row}>
            <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
              {t('misc.cacheFiles')}
            </Text>
            <Text style={{ color: colors.muted, fontSize: fonts.sizes.md }}>
              {Platform.OS === 'web' ? t('misc.browserManages') : fmtBytes(cacheBytes)}
            </Text>
          </View>
          <View style={styles.row}>
            <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
              {t('misc.localData')}
            </Text>
            <Text style={{ color: colors.muted, fontSize: fonts.sizes.md }}>
              {fmtBytes(localBytes)}
            </Text>
          </View>
          <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, lineHeight: 19 }}>
            {t('misc.clearCacheNote')}
          </Text>
          <View style={{ height: spacing.md }} />
          <NeonButton
            title={clearingCache ? '...' : t('misc.clearCache')}
            variant="ghost"
            disabled={Platform.OS === 'web' || clearingCache}
            onPress={() => void onClearCache()}
          />
          {cacheMsg ? (
            <Text style={{ color: colors.success, fontSize: fonts.sizes.sm, marginTop: spacing.sm }}>
              {cacheMsg}
            </Text>
          ) : null}
        </GlowCard>

        <View style={styles.sectionRow}>
          <GlassIconChip name="lock-closed-outline" size={14} />
          <Text style={[styles.section, { marginTop: 0, marginBottom: 0 }]}>
            {t('settings.e2eeSection')}
          </Text>
        </View>
        <GlowCard>
          <Text style={[styles.rowDesc, { marginBottom: spacing.sm }]}>
            {t('settings.e2eeIntro')}
          </Text>
          <Text style={[styles.section, { marginTop: spacing.sm }]}>
            {t('settings.e2eePhoneChange')}
          </Text>
          <TouchableOpacity style={styles.row} onPress={onCreateKeyBackup}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}>
              <GlassIconChip name="key-outline" size={14} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                  {t('settings.e2eeBackup')}
                </Text>
                <Text style={styles.rowDesc}>{t('settings.e2eeBackupDesc')}</Text>
              </View>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.row} onPress={onRestoreKeyBackup}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}>
              <GlassIconChip name="refresh-outline" size={14} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                  {t('settings.e2eeRestore')}
                </Text>
                <Text style={styles.rowDesc}>{t('settings.e2eeRestoreDesc')}</Text>
              </View>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
          <Text style={[styles.section, { marginTop: spacing.md }]}>
            {t('settings.e2eeDevices')}
          </Text>
          {e2eeDevices
            .filter((d) => !d.revoked_at || showOldDevices)
            .map((d) => (
              <View key={d.device_id} style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                    {d.isCurrent
                      ? t('settings.e2eeThisDevice')
                      : (d.label ?? d.device_id.slice(0, 8))}
                  </Text>
                  <Text style={styles.rowDesc}>
                    {new Date(d.created_at).toLocaleDateString()}
                    {d.revoked_at ? ` · ${t('settings.e2eeRevoked')}` : ''}
                  </Text>
                </View>
                {!d.isCurrent && !d.revoked_at ? (
                  <TouchableOpacity
                    onPress={() => {
                      if (!profile?.id) return;
                      appAlert(t('settings.e2eeRevoke'), t('settings.e2eeRemoveConfirm'), [
                        { text: t('common.cancel'), style: 'cancel' },
                        {
                          text: t('settings.e2eeRevoke'),
                          style: 'destructive',
                          onPress: () => {
                            void revokeDevice(profile.id, d.device_id)
                              .then(refreshE2eeDevices)
                              .catch(() => appAlert(t('common.error'), ''));
                          },
                        },
                      ]);
                    }}>
                    <Text style={{ color: colors.danger, fontWeight: '700' }}>
                      {t('settings.e2eeRevoke')}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ))}
          {e2eeDevices.some((d) => d.revoked_at) ? (
            <TouchableOpacity
              style={styles.row}
              onPress={() => setShowOldDevices((v) => !v)}>
              <Text style={{ color: colors.accent, fontSize: fonts.sizes.md }}>
                {t('settings.e2eeOldDevices')}
              </Text>
              <Ionicons
                name={showOldDevices ? 'chevron-up' : 'chevron-down'}
                size={18}
                color={colors.faint}
              />
            </TouchableOpacity>
          ) : null}
          <Text style={[styles.rowDesc, { marginTop: spacing.sm }]}>
            {t('settings.e2eeUnknownDevice')}
          </Text>
        </GlowCard>

        <View style={styles.sectionRow}>
          <GlassIconChip name="ban-outline" size={14} danger />
          <Text style={[styles.section, { marginTop: 0, marginBottom: 0 }]}>
            {t('settings.blockedUsers')}
          </Text>
        </View>
        <GlowCard>
          {blockedList.length === 0 ? (
            <Text style={{ color: colors.muted, paddingVertical: spacing.sm }}>
              {t('settings.noBlocked')}
            </Text>
          ) : (
            blockedList.map((b) => (
              <View key={b.id} style={styles.row}>
                <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                  {b.name}
                </Text>
                <TouchableOpacity onPress={() => unblock(b.id)}>
                  <Text style={{ color: colors.accent, fontWeight: '700' }}>
                    {t('settings.unblock')}
                  </Text>
                </TouchableOpacity>
              </View>
            ))
          )}
        </GlowCard>

        {/* حذف الحساب ثم تسجيل الخروج أخيرًا */}
        <View style={{ marginTop: spacing.lg }}>
          <TouchableOpacity style={styles.row} onPress={doLogout}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="log-out-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('auth.logout')}
              </Text>
            </View>
          </TouchableOpacity>
          <TouchableOpacity style={styles.row} onPress={deleteAccount}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="trash-outline" size={14} danger />
              <Text style={{ color: colors.danger, fontSize: fonts.sizes.md }}>
                {t('settings.deleteAccount')}
              </Text>
            </View>
          </TouchableOpacity>
        </View>
        <View style={{ height: spacing.xxl }} />
      </WebPageScroll>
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
  section: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  /** صف عنوان قسم: شريحة أيقونة زجاجية + العنوان */
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.md,
  },
  /** حشوة أفقية حوالين صفوف المفاتيح (ToggleRow) — بتمنع المفتاح
   *  من اللزوق في طرف الكارت والقصّ من اليمين في الثيمين. */
  toggleWrap: { paddingHorizontal: spacing.sm },
  wpThumb: { width: 34, height: 52, borderRadius: 6 },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  accountName: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontWeight: fonts.weights.bold,
  },
  rowDesc: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 },
});
