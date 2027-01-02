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
import { HoldToConfirm } from '../components/HoldToConfirm';
import { GlowCard, NeonButton, Screen, Skeleton, ToggleRow } from '../components/ui';
import { GlassIconChip } from '../components/GlassIconButton';
import { Avatar } from '../components/Avatar';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import type { FontSize } from '../contexts/ThemeContext';
import {
  authenticateBiometric,
  biometricsAvailable,
  hasPin,
  isLockEnabled,
  setLockEnabled,
  setPin,
  verifyPin,
} from '../lib/account/applock';
import { loadDataSaver, setDataSaver } from '../lib/media/dataSaver';
import { reloadForDirection, setLanguage } from '../i18n';
import { supabase } from '../lib/supabase';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import {
  DEFAULT_NOTIFICATION_SOUND,
  getNotificationSound,
  isNotificationVibrationEnabled,
  NOTIFICATION_SOUNDS,
  NOTIF_PREFS_KEY,
  setNotificationSound,
  setNotificationVibrationEnabled,
  type NotificationSound,
} from '../services/push';
import {
  fetchBlockedUsers,
  fetchPublicProfile,
  unblockUser,
} from '../services/social';
import { avatarSignedUrl } from '../services/profile';
import { exportMyData } from '../services/dataExport';
import { getInstalledVersion } from '../services/updateCheck';
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import type { Language, NotificationType } from '../lib/types';
import type { ThemeColors, ThemeFamily, ThemeMode } from '../theme';
import { fonts, radius, spacing, themePalettes } from '../theme';

/** تفضيلات الإشعارات لكل نوع — محفوظة محليًا (AsyncStorage) ومتزامنة
 *  مع profiles.notif_disabled على الخادم (الخادم هو المرجع: push-send
 *  بيتخطى الأنواع المعطّلة قبل الإرسال). القايمة هنا هي أنواع
 *  الإشعارات في التطبيق (lib/types.ts: NotificationType). */
const NOTIF_GROUPS: { label: string; keys: NotificationType[] }[] = [
  { label: 'misc.notifGroupMessages', keys: ['new_message', 'voice_note'] },
  { label: 'misc.notifGroupInteraction', keys: ['post_like', 'post_comment'] },
  { label: 'misc.notifGroupFollows', keys: ['follow_request', 'follow_accepted'] },
  { label: 'misc.notifGroupAccount', keys: ['account', 'security', 'app_update'] },
];
const NOTIF_ALL_KEYS = NOTIF_GROUPS.flatMap((g) => g.keys);

/** مفتاح اسم صوت الإشعار في locales حسب رقمه (settings.notifSound<id>). */
const soundLabelKey = (id: number) => `settings.notifSound${id}`;

/** الثيمات: عائلتان في بوكس واحد، كل ثيم باسمه وعيّنة لونه المصمتة.
 *  الداكن/الفاتح اختيار منفصل صغير تحت البوكس وبيسري على الثيمين. */
const THEME_OPTIONS: { key: ThemeFamily; label: string }[] = [
  { key: 'calm', label: 'settings.themeDark' },
  { key: 'royal', label: 'settings.themeRoyal' },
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
  const { mode, setMode, family, setFamily, fontSize, setFontSize } = useTheme();
  // صورة الحساب في الهيدر — كانت uri={null} ثابتة فدايمًا حرف أول
  const [myAvatar, setMyAvatar] = React.useState<string | null>(null);
  React.useEffect(() => {
    let live = true;
    avatarSignedUrl(profile?.avatar_url ?? null).then((url) => {
      if (live) setMyAvatar(url);
    });
    return () => {
      live = false;
    };
  }, [profile?.avatar_url]);
  // null = لسه ما اتحمّلتش/فشلت — مش «لا يوجد محظورون» كذبًا
  const [blockedList, setBlockedList] = React.useState<
    { id: string; name: string; username: string | null; avatar: string | null }[] | null
  >(null);
  const [blockedLoadFailed, setBlockedLoadFailed] = React.useState(false);
  const [unblockingId, setUnblockingId] = React.useState<string | null>(null);
  const blockedLoadedRef = React.useRef(false);
  const [lockOn, setLockOn] = React.useState(false);
  const [saverOn, setSaverOn] = React.useState(false);
  const [notifPrefs, setNotifPrefs] = React.useState<Record<NotificationType, boolean>>(
    () =>
      Object.fromEntries(NOTIF_ALL_KEYS.map((k) => [k, true])) as Record<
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
  // «نزّل بياناتي»: تجهيز الملف بياخد وقت حسب حجم الحساب — الصف
  // بيقفل أثناءه عشان ضغطة تانية ما تجهزش نسخة تانية فوقه.
  const [exportingData, setExportingData] = React.useState(false);
  const [exportPct, setExportPct] = React.useState<number | null>(null);
  const [cacheMsg, setCacheMsg] = React.useState('');
  // إصدار التطبيق المعروض في الإعدادات — المثبت فعليًا على الجهاز،
  // وعلى الويب من إعدادات Expo. رقم البناء بيظهر لو متاح.
  const appVersion =
    getInstalledVersion() ??
    (Constants.expoConfig?.version as string | undefined) ??
    null;
  const appBuild = Application.nativeBuildVersion ?? null;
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

  /** تأكيد قبل مسح الكاش — بيقول بالظبط إيه هيتمسح وإيه لأ */
  const confirmClearCache = () => {
    if (Platform.OS === 'web' || clearingCache) return;
    appAlert(
      t('settings.clearCacheConfirmTitle'),
      t('settings.clearCacheConfirmBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('misc.clearCache'),
          style: 'destructive',
          onPress: () => void onClearCache(),
        },
      ],
      'trash-outline',
    );
  };

  // قفل تسلسلي: تبديلات سريعة ما تكتبش فوق بعضها على الخادم.
  const notifSaveRef = React.useRef<Promise<void>>(Promise.resolve());
  const onToggleNotif = (keys: NotificationType[], v: boolean) => {
    const prev = notifPrefs;
    const next = { ...prev };
    keys.forEach((k) => { next[k] = v; });
    setNotifPrefs(next);
    const disabledOf = (prefs: Record<NotificationType, boolean>) =>
      Object.entries(prefs)
        .filter(([, on]) => !on)
        .map(([k]) => k);
    notifSaveRef.current = notifSaveRef.current.then(async () => {
      // إعداد صادق: push-send بيقرأ الخادم، فلو الحفظ فشل نرجع
      // للمفتاح القديم محليًا وفي الواجهة وننبّه — إطفاء إشعار
      // ما يبانش ناجح وهو لسه بيتبعت.
      try {
        await AsyncStorage.setItem(
          NOTIF_PREFS_KEY,
          JSON.stringify(disabledOf(next)),
        );
        if (profile?.id) {
          const { data, error } = await supabase
            .from('profiles')
            .update({ notif_disabled: disabledOf(next) })
            .eq('id', profile.id)
            .select('id');
          if (error || !data?.length) throw error ?? new Error('no row updated');
        }
      } catch {
        setNotifPrefs(prev);
        try {
          await AsyncStorage.setItem(
            NOTIF_PREFS_KEY,
            JSON.stringify(disabledOf(prev)),
          );
        } catch {
          // الواجهة رجعت على الأقل
        }
        appAlert(t('common.error'), t('misc.settingsSaveFailed'));
      }
    });
  };

  /** مفتاح الاهتزاز — محلي للجهاز بس (مش على الخادم). الصوت
   *  شغال دايمًا من غير مفتاح. */
  const onToggleVibrate = async (v: boolean) => {
    const prev = vibrateOn;
    setVibrateOn(v);
    if (!(await setNotificationVibrationEnabled(v))) {
      setVibrateOn(prev);
      appAlert(t('common.error'), t('misc.settingsSaveFailed'));
    }
  };

  /** اختيار صوت الإشعار — بيتسجّل محليًا وعلى الخادم (عشان
   *  push-send يبعت بيه)، وبيتطبق من أول إشعار بعده. */
  const onPickSound = async (file: string) => {
    const prev = soundFile;
    setSoundFile(file);
    if (!(await setNotificationSound(file, profile?.id))) {
      setSoundFile(prev);
      appAlert(t('common.error'), t('misc.settingsSaveFailed'));
    }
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

  const profileId = profile?.id;
  const loadBlocked = React.useCallback(async () => {
    if (!profileId) return;
    try {
      const ids = await fetchBlockedUsers(profileId);
      // الملفات بالتوازي — فشل ملف واحد ما يوقعش القائمة كلها
      const profiles = await Promise.all(
        ids.map((bid) => fetchPublicProfile(bid).catch(() => null)),
      );
      // القائمة تظهر فورًا — الصور تيجي بعدها بالتوازي
      setBlockedList(
        ids.map((bid, i) => ({
          id: bid,
          name: profiles[i]?.shown_name ?? bid.slice(0, 8),
          username: profiles[i]?.username ?? null,
          avatar: null,
        })),
      );
      blockedLoadedRef.current = true;
      setBlockedLoadFailed(false);
      const entries = await Promise.all(
        ids.map(
          async (bid, i) =>
            [
              bid,
              await avatarSignedUrl(profiles[i]?.avatar_url ?? null).catch(
                () => null,
              ),
            ] as const,
        ),
      );
      const avatarMap = Object.fromEntries(entries);
      setBlockedList((prev) =>
        prev
          ? prev.map((b) => ({ ...b, avatar: avatarMap[b.id] ?? b.avatar }))
          : prev,
      );
    } catch {
      // فشل الشبكة: ما نعرضش «لا يوجد محظورون» — حالة فشل صريحة
      // مع إعادة محاولة. لو قائمة معروضة أصلًا تفضل كما هي.
      if (!blockedLoadedRef.current) setBlockedLoadFailed(true);
    }
  }, [profileId]);

  React.useEffect(() => {
    // تحميل قائمة المحظورين عند فتح الإعدادات
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadBlocked();
  }, [loadBlocked]);

  const retryBlocked = () => {
    setBlockedLoadFailed(false);
    setBlockedList(null);
    void loadBlocked();
  };

  const unblock = async (otherId: string) => {
    if (!profileId || unblockingId) return;
    setUnblockingId(otherId);
    try {
      if (await unblockUser(profileId, otherId)) {
        setBlockedList((prev) => (prev ?? []).filter((b) => b.id !== otherId));
      } else {
        appAlert(t('common.error'), t('misc.unblockFailed'));
      }
    } finally {
      setUnblockingId(null);
    }
  };

  /** تأكيد هادي قبل إلغاء الحظر — ضغطة بالغلط ما تفتحش الباب */
  const confirmUnblock = (b: { id: string; name: string }) => {
    appAlert(
      t('settings.unblock'),
      t('settings.unblockConfirm', { name: b.name }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('settings.unblock'), onPress: () => void unblock(b.id) },
      ],
      'ban-outline',
    );
  };

  const changeLanguage = async (lang: Language) => {
    if (!profile || i18n.language === lang) return;
    // إعداد صادق: الخادم الأول — لو رفض/ما حدّثش صف، اللغة ما
    // تتغيرش أصلًا وننبّه، بدل ما تبان اتغيرت وترجع عند الفتح.
    try {
      const { data, error } = await supabase
        .from('profiles')
        .update({ language: lang })
        .eq('id', profile.id)
        .select('id');
      if (error || !data?.length) throw error ?? new Error('no row updated');
    } catch {
      appAlert(t('common.error'), t('misc.languageChangeFailed'));
      return;
    }
    // الانعكاس لحظي بعد نجاح الخادم، وإعادة تحميل فورية لو
    // الاتجاه اتقلب — بلا رسالة «أعد التشغيل».
    const flips = await setLanguage(lang);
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

  const onDownloadMyData = () => {
    if (!profile || exportingData) return;
    appAlert(
      t('settings.downloadMyData'),
      t('settings.downloadMyDataConfirm'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settings.downloadMyData'),
          onPress: async () => {
            setExportingData(true);
            setExportPct(0);
            try {
              const result = await exportMyData(
                profile.id,
                t('settings.downloadMyData'),
                setExportPct,
              );
              if (result === 'unavailable') {
                appAlert(
                  t('settings.downloadMyData'),
                  t('settings.downloadMyDataUnavailable'),
                );
              }
            } catch {
              appAlert(t('common.error'), t('settings.downloadMyDataFailed'));
            } finally {
              setExportingData(false);
              setExportPct(null);
            }
          },
        },
      ],
    );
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
                  appAlert(t('common.error'), t('misc.deleteAccountFailed'));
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
              uri={myAvatar}
              name={profile.display_name ?? profile.anonymous_alias}
              size={52}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.accountName} numberOfLines={1}>
                {profile.display_name ?? profile.anonymous_alias}
              </Text>
              {profile.username ? (
                <Text style={styles.rowDesc} numberOfLines={1}>
                  {`@${profile.username}`}
                </Text>
              ) : null}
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
              </View>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.row, styles.rowDivider]}
            onPress={() => router.push('/(auth)/forgot-password')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="key-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('settings.changePassword')}
              </Text>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
        </GlowCard>

        <Text style={styles.section}>{t('settings.groupProtection')}</Text>
        <GlowCard>
          <TouchableOpacity
            style={styles.row}
            onPress={() => router.push('/privacy-settings')}
            accessibilityRole="button"
            accessibilityLabel={t('privacy.title')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}>
              <GlassIconChip name="lock-closed-outline" size={14} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                  {t('privacy.title')}
                </Text>
              </View>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.row, styles.rowDivider]}
            onPress={() => router.push('/message-protection')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}>
              <GlassIconChip name="shield-checkmark-outline" size={14} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                  {t('messageProtection.title')}
                </Text>
              </View>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.row, styles.rowDivider]}
            onPress={() => router.push('/trust-center')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="shield-checkmark-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('settings.trustCenter')}
              </Text>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
          <View style={styles.toggleWrap}>
            <ToggleRow
              title={t('settings.appLock')}
              value={lockOn}
              onChange={(v) => void onToggleLock(v)}
            />
          </View>
        </GlowCard>

        <Text style={styles.section}>{t('settings.groupData')}</Text>
        <GlowCard>
          <TouchableOpacity
            style={[styles.row, { minHeight: 56 }]}
            disabled={exportingData}
            accessibilityRole="button"
            accessibilityLabel={t('settings.downloadMyData')}
            accessibilityState={{ disabled: exportingData, busy: exportingData }}
            onPress={onDownloadMyData}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}>
              <GlassIconChip name="download-outline" size={14} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                  {exportingData
                    ? `${t('settings.preparingData')} ${exportPct ?? 0}%`
                    : t('settings.downloadMyData')}
                </Text>
              </View>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
        </GlowCard>

        <View style={styles.sectionRow}>
          <GlassIconChip name="notifications-outline" size={14} />
          <Text style={[styles.section, { marginTop: 0, marginBottom: 0 }]}>
            {t('misc.notifPrefs')}
          </Text>
        </View>
        <GlowCard>
          {NOTIF_GROUPS.map((g) => (
            <View key={g.label} style={styles.toggleWrap}>
              <ToggleRow
                title={t(g.label)}
                value={g.keys.some((k) => notifPrefs[k])}
                onChange={(v) => void onToggleNotif(g.keys, v)}
              />
            </View>
          ))}
          <View style={styles.toggleWrap}>
            <ToggleRow
              title={t('settings.notifVibrate')}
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
          <View style={styles.soundChips}>
            {NOTIFICATION_SOUNDS.map((snd) => {
              const selected = soundFile === snd.file;
              const playing = previewId === snd.id && previewStatus.playing;
              return (
                <View
                  key={snd.id}
                  style={[styles.soundChip, selected && styles.soundChipOn]}>
                  {/* المعاينة منفصلة عن الاختيار: سماع صوت ما يغيّرش
                      المختار، والاختيار ما يشغّلش حاجة لوحده */}
                  <TouchableOpacity
                    style={styles.soundPreviewBtn}
                    onPress={() => playPreview(snd)}
                    accessibilityRole="button"
                    accessibilityLabel={`${t(soundLabelKey(snd.id))} — ${
                      playing
                        ? t('settings.soundPlaying')
                        : t('settings.soundPreviewHint')
                    }`}
                    accessibilityState={{ selected: playing }}>
                    <Ionicons
                      name={playing ? 'pause' : 'play'}
                      size={16}
                      color={
                        selected
                          ? colors.onPrimary
                          : playing
                            ? colors.primaryBright
                            : colors.muted
                      }
                    />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.soundSelectBtn}
                    onPress={() => void onPickSound(snd.file)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={t(soundLabelKey(snd.id))}>
                    <Text
                      style={[
                        styles.soundChipText,
                        selected && styles.soundChipTextOn,
                      ]}>
                      {t(soundLabelKey(snd.id))}
                    </Text>
                    {selected ? (
                      <Ionicons
                        name="checkmark"
                        size={15}
                        color={colors.onPrimary}
                      />
                    ) : null}
                  </TouchableOpacity>
                  {playing ? (
                    <Text
                      style={[
                        styles.soundPlayingText,
                        selected && styles.soundChipTextOn,
                      ]}>
                      {t('settings.soundPlaying')}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </View>
        </GlowCard>

        <Text style={styles.section}>{t('settings.appearance')}</Text>
        <View style={[styles.sectionRow, { marginTop: 0 }]}>
          <GlassIconChip name="language-outline" size={14} />
          <Text style={[styles.subSection, { marginTop: 0, marginBottom: 0 }]}>
            {t('settings.language')}
          </Text>
        </View>
        <GlowCard>
          {(['ar', 'en'] as Language[]).map((l, i) => (
            <TouchableOpacity key={l} onPress={() => changeLanguage(l)} style={[styles.row, i > 0 && styles.rowDivider]}>
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {l === 'ar' ? 'العربية' : 'English'}
              </Text>
              {i18n.language === l ? <Ionicons name="checkmark" size={20} color={colors.accent} /> : null}
            </TouchableOpacity>
          ))}
        </GlowCard>

        <View style={styles.sectionRow}>
          <GlassIconChip name="color-palette-outline" size={14} />
          <Text style={[styles.subSection, { marginTop: 0, marginBottom: 0 }]}>
            {t('settings.themes')}
          </Text>
        </View>
        {/* الثيمان في بوكس واحد صغير: صف لكل ثيم — عيّنة لون، الاسم،
            وعلامة صح على المختار (نموذج الثيمات المعتمد 2026-12-20) */}
        <View style={styles.themeBox}>
          {THEME_OPTIONS.map((th, i) => (
            <TouchableOpacity
              key={th.key}
              onPress={() => void setFamily(th.key).then((ok) => { if (!ok) appAlert(t('common.error'), t('misc.settingsSaveFailed')); })}
              style={[styles.themeRow, i > 0 && styles.themeRowDivider]}
              accessibilityRole="radio"
              accessibilityState={{ selected: family === th.key }}
              accessibilityLabel={t(th.label)}>
              <View
                style={[
                  styles.themeSwatch,
                  { backgroundColor: themePalettes[th.key].dark.primary },
                ]}
              />
              <Text style={styles.themeName}>{t(th.label)}</Text>
              {family === th.key ? (
                <Ionicons
                  name="checkmark"
                  size={26}
                  color={colors.accent}
                  style={styles.themeCheck}
                />
              ) : null}
            </TouchableOpacity>
          ))}
        </View>
        {/* داكن/فاتح — بيسري على الثيم المختار */}
        <View style={styles.modeSwitch}>
          {(
            [
              ['dark', t('settings.modeDark')],
              ['light', t('settings.modeLight')],
            ] as [ThemeMode, string][]
          ).map(([m, label]) => (
            <TouchableOpacity
              key={m}
              onPress={() => void setMode(m).then((ok) => { if (!ok) appAlert(t('common.error'), t('misc.settingsSaveFailed')); })}
              style={[styles.modeOption, mode === m && styles.modeOptionOn]}
              accessibilityRole="radio"
              accessibilityState={{ selected: mode === m }}
              accessibilityLabel={label}>
              <Text
                style={[
                  styles.modeLabel,
                  mode === m && styles.modeLabelOn,
                ]}>
                {label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.sectionRow}>
          <GlassIconChip name="text-outline" size={14} />
          <Text style={[styles.subSection, { marginTop: 0, marginBottom: 0 }]}>
            {t('misc.fontSize')}
          </Text>
        </View>
        <GlowCard>
          {FONT_OPTIONS.map((f, i) => (
            <TouchableOpacity
              key={f.key}
              onPress={() => void setFontSize(f.key).then((ok) => { if (!ok) appAlert(t('common.error'), t('misc.settingsSaveFailed')); })}
              style={[styles.row, i > 0 && styles.rowDivider]}>
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t(f.label)}
              </Text>
              {fontSize === f.key ? <Ionicons name="checkmark" size={20} color={colors.accent} /> : null}
            </TouchableOpacity>
          ))}
        </GlowCard>

        <Text style={styles.section}>{t('settings.groupStorageBlocked')}</Text>
        <View style={[styles.sectionRow, { marginTop: 0 }]}>
          <GlassIconChip name="folder-outline" size={14} />
          <Text style={[styles.subSection, { marginTop: 0, marginBottom: 0 }]}>
            {t('misc.storage')}
          </Text>
        </View>
        <GlowCard>
          <View style={styles.toggleWrap}>
            <ToggleRow
              title={t('settings.dataSaver')}
              value={saverOn}
              onChange={(v) => void onToggleSaver(v)}
            />
          </View>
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
          <View style={{ height: spacing.md }} />
          <NeonButton
            title={clearingCache ? '...' : t('misc.clearCache')}
            variant="ghost"
            disabled={Platform.OS === 'web' || clearingCache}
            onPress={confirmClearCache}
          />
          {cacheMsg ? (
            <Text style={{ color: colors.success, fontSize: fonts.sizes.sm, marginTop: spacing.sm }}>
              {cacheMsg}
            </Text>
          ) : null}
        </GlowCard>

        <View style={styles.sectionRow}>
          <GlassIconChip name="ban-outline" size={14} danger />
          <Text style={[styles.subSection, { marginTop: 0, marginBottom: 0 }]}>
            {t('settings.blockedUsers')}
          </Text>
        </View>
        <GlowCard>
          {blockedList === null ? (
            blockedLoadFailed ? (
              <View style={styles.blockedStateWrap}>
                <Ionicons name="cloud-offline-outline" size={32} color={colors.faint} />
                <Text style={styles.blockedStateText}>
                  {t('settings.blockedLoadFailed')}
                </Text>
                <TouchableOpacity
                  style={styles.retryBtn}
                  onPress={retryBlocked}
                  accessibilityRole="button"
                  accessibilityLabel={t('common.retry')}>
                  <Text style={styles.retryText}>{t('common.retry')}</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View>
                {[0, 1].map((i) => (
                  <View key={i} style={styles.blockedRow}>
                    <Skeleton circle height={44} width={44} />
                    <Skeleton height={16} width="45%" />
                  </View>
                ))}
              </View>
            )
          ) : blockedList.length === 0 ? (
            <View style={styles.blockedStateWrap}>
              <Ionicons name="shield-checkmark-outline" size={32} color={colors.faint} />
              <Text style={styles.blockedStateText}>
                {t('settings.noBlocked')}
              </Text>
            </View>
          ) : (
            blockedList.map((b) => (
              <View key={b.id} style={styles.blockedRow}>
                <Avatar uri={b.avatar} name={b.name} size={44} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.blockedName} numberOfLines={1}>
                    {b.name}
                  </Text>
                  {b.username ? (
                    <Text style={styles.rowDesc} numberOfLines={1}>
                      @{b.username}
                    </Text>
                  ) : null}
                </View>
                <TouchableOpacity
                  style={[
                    styles.unblockBtn,
                    unblockingId === b.id && { opacity: 0.5 },
                  ]}
                  onPress={() => confirmUnblock(b)}
                  disabled={unblockingId !== null}
                  accessibilityRole="button"
                  accessibilityLabel={`${t('settings.unblock')} ${b.name}`}>
                  <Text style={styles.unblockText}>
                    {t('settings.unblock')}
                  </Text>
                </TouchableOpacity>
              </View>
            ))
          )}
        </GlowCard>

        <Text style={styles.section}>{t('settings.groupHelp')}</Text>
        <GlowCard>
          <TouchableOpacity style={styles.row} onPress={() => router.push('/support')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="chatbox-ellipses-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('settings.support')}
              </Text>
            </View>
            <Ionicons name={isAppRTL() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.faint} />
          </TouchableOpacity>
          <View
            style={[styles.row, styles.rowDivider]}
            accessibilityLabel={`${t('settings.appVersion')} ${appVersion ?? ''}`}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="information-circle-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('settings.appVersion')}
              </Text>
            </View>
            <Text
              style={{ color: colors.muted, fontSize: fonts.sizes.md, writingDirection: 'ltr' }}>
              {appVersion
                ? appBuild
                  ? `${appVersion} (${appBuild})`
                  : appVersion
                : '—'}
            </Text>
          </View>
        </GlowCard>

        {/* تسجيل الخروج وحذف الحساب أخيرًا في مجموعة لوحدهم */}
        <View style={{ height: spacing.lg }} />
        <GlowCard>
          <TouchableOpacity style={styles.row} onPress={doLogout}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="log-out-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('auth.logout')}
              </Text>
            </View>
          </TouchableOpacity>
          <HoldToConfirm
            style={[styles.row, styles.rowDivider]}
            accessibilityLabel={t('settings.deleteAccount')}
            onConfirm={deleteAccount}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="trash-outline" size={14} danger />
              <Text style={{ color: colors.danger, fontSize: fonts.sizes.md }}>
                {t('settings.deleteAccount')}
              </Text>
            </View>
          </HoldToConfirm>
        </GlowCard>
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
  /** عنوان فرعي تحت مجموعة (لغة/ثيمات/تخزين...) — أهدى من عنوان المجموعة */
  subSection: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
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
    minHeight: 56,
  },
  /** فاصل هادي داخل المجموعة بس، بين الصفوف */
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  /** حشوة أفقية حوالين صفوف المفاتيح (ToggleRow) — بتمنع المفتاح
   *  من اللزوق في طرف الكارت والقصّ من اليمين في الثيمين. */
  toggleWrap: { paddingHorizontal: spacing.sm },
  soundChips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingBottom: spacing.sm },
  soundChip: { minHeight: 44, flexDirection: 'row', alignItems: 'center', paddingStart: spacing.xs, paddingEnd: spacing.md, borderRadius: 999, borderWidth: 1, borderColor: colors.divider },
  soundChipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  soundPreviewBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  soundSelectBtn: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 4, justifyContent: 'center' },
  soundChipText: { color: colors.text, fontSize: fonts.sizes.sm, fontWeight: '600' },
  soundChipTextOn: { color: colors.onPrimary },
  soundPlayingText: { color: colors.primaryBright, fontSize: fonts.sizes.xs, fontWeight: '700', marginStart: spacing.xs },
  /** بوكس الثيمات: سطح صلب من الثيم، زوايا 28، بلا إطار */
  themeBox: {
    backgroundColor: colors.sheet,
    borderRadius: 28,
    overflow: 'hidden',
  },
  themeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    minHeight: 92,
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  themeRowDivider: {
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  themeSwatch: { width: 36, height: 54, borderRadius: 10 },
  themeName: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  themeCheck: { marginStart: 'auto' },
  /** مبدّل داكن/فاتح: كبسولة هادية تحت بوكس الثيمات */
  modeSwitch: {
    flexDirection: 'row',
    backgroundColor: colors.sheet,
    borderRadius: 999,
    padding: 4,
    marginTop: spacing.sm,
  },
  modeOption: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 999,
  },
  modeOptionOn: { backgroundColor: colors.primary },
  modeLabel: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontWeight: '600',
  },
  modeLabelOn: { color: colors.onPrimary },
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
  /** صف محظور: صورة + اسم مقصوص بسطر + زر إلغاء حظر ≥44 */
  blockedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 60,
    paddingVertical: spacing.sm,
  },
  blockedName: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  unblockBtn: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  unblockText: { color: colors.accent, fontWeight: '700', fontSize: fonts.sizes.md },
  /** حالة فراغ/خطأ المحظورين — أيقونة هادية ونص قصير */
  blockedStateWrap: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.lg,
  },
  blockedStateText: {
    color: colors.muted,
    textAlign: 'center',
    fontSize: fonts.sizes.md,
  },
  retryBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    marginTop: spacing.sm,
  },
  retryText: { color: colors.primaryBright, fontSize: fonts.sizes.md, fontWeight: fonts.weights.bold },
});
