import React, { useMemo } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Paths } from 'expo-file-system';
import { appAlert, appPrompt } from '../lib/dialog';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { WebPageScroll } from '../components/WebPageScroll';
import { Screen, ToggleRow } from '../components/ui';
import { GlassIconChip } from '../components/GlassIconButton';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { type FontSize } from '../contexts/ThemeContext';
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
import { setLanguage } from '../i18n';
import { supabase } from '../lib/supabase';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import {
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
import { fonts, radius, spacing } from '../theme';

/** تفضيلات الإشعارات لكل نوع — محفوظة محليًا (AsyncStorage) ومتزامنة
 *  مع profiles.notif_disabled على الخادم (الخادم هو المرجع: push-send
 *  بيتخطى الأنواع المعطّلة قبل الإرسال). القايمة هنا هي أنواع
 *  الإشعارات في التطبيق (lib/types.ts: NotificationType). */
const NOTIF_PREFS_KEY = 'darklink:notif-prefs';
const NOTIF_TYPES: { key: NotificationType; label: string; desc: string }[] = [
  { key: 'new_message', label: 'رسائل جديدة', desc: 'لما حد يبعتلك رسالة' },
  { key: 'voice_note', label: 'رسائل صوتية', desc: 'فويس نوت جديد' },
  { key: 'post_like', label: 'إعجابات المنشورات', desc: 'لما حد يعجبه منشورك' },
  { key: 'post_comment', label: 'تعليقات المنشورات', desc: 'لما حد يعلّق على منشورك' },
  { key: 'account', label: 'الحساب', desc: 'إشعارات تخص حسابك' },
  { key: 'security', label: 'الأمان', desc: 'تنبيهات أمان مهمة' },
  { key: 'app_update', label: 'تحديثات التطبيق', desc: 'لما ينزل تحديث جديد' },
];

/** مفاتيح أسماء أصوات الإشعارات في locales — خريطة بالمعرّف (مش
 *  بالفهرس): الفهرسة بـ s.id - 1 اتكسرت لما اتشالت الأصوات 4/5/6
 *  (بند 2). الأصوات السبعة الباقية بس هي اللي في القايمة. */
const SOUND_LABEL_KEYS: Record<number, string> = {
  1: 'settings.notifSound1',
  2: 'settings.notifSound2',
  3: 'settings.notifSound3',
  7: 'settings.notifSound7',
  8: 'settings.notifSound8',
  9: 'settings.notifSound9',
  10: 'settings.notifSound10',
};

const FONT_OPTIONS: { key: FontSize; label: string }[] = [
  { key: 'small', label: 'صغير' },
  { key: 'medium', label: 'متوسط' },
  { key: 'large', label: 'كبير' },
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
  const { mode, setMode, fontSize, setFontSize, accent, setAccent } = useTheme();
  const [blockedList, setBlockedList] = React.useState<
    { id: string; name: string }[]
  >([]);
  const [lockOn, setLockOn] = React.useState(false);
  const [saverOn, setSaverOn] = React.useState(false);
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
  // صوت الإشعار المختار — الافتراضي #7 «بلبل» (بند 2).
  const [soundFile, setSoundFile] = React.useState(
    'sound_7_bird.wav',
  );
  // بند 35: صفحة فرعية لاختيار الصوت (بدل القايمة الطويلة في الصفحة)
  const [soundPage, setSoundPage] = React.useState(false);
  // بند 18: لون التمييز — من ThemeContext (آلية الوكيل B في theme.ts:
  // ACCENT_THEMES / setAccent): الاختيار محفوظ في AsyncStorage
  // 'darklink:accent' وبيتطبّق فورًا على كل الشاشات. مفيش state محلي
  // هنا عشان ميظلّلش setAccent بتاع الـ context.

  // معاينة الصوت في المنتقي — مشغّل واحد لكل الأصوات.
  const previewPlayer = useAudioPlayer();
  const previewStatus = useAudioPlayerStatus(previewPlayer);
  const [previewId, setPreviewId] = React.useState<number | null>(null);
  // التخزين: حجم الكاش (ملفات مؤقتة في Paths.cache) + حجم بيانات
  // AsyncStorage المحلية (تقدير: طول النصوص × 2 بايت تقريبًا).
  const [cacheBytes, setCacheBytes] = React.useState<number | null>(null);
  const [clearingCache, setClearingCache] = React.useState(false);
  const [cacheMsg, setCacheMsg] = React.useState('');
  /** البند 71: خطأ مزامنة تفضيلات الإشعارات — بيظهر تحت القسم */
  const [notifError, setNotifError] = React.useState('');

  const refreshStorage = async () => {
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
    void freed;
    setCacheMsg(t('settings.storageCleared'));
    await refreshStorage();
  };

  const onToggleNotif = async (key: NotificationType, v: boolean) => {
    const prev = notifPrefs;
    const next = { ...notifPrefs, [key]: v };
    setNotifPrefs(next);
    setNotifError('');
    const disabled = Object.entries(next)
      .filter(([, on]) => !on)
      .map(([k]) => k);
    try {
      await AsyncStorage.setItem(NOTIF_PREFS_KEY, JSON.stringify(disabled));
    } catch {
      // تجاهل
    }
    // مزامنة مع الخادم — push-send بيحترمها قبل الإرسال.
    // البند 71: لو المزامنة فشلت، المفتاح بيرجع لوضعه وبيظهر خطأ
    // — مش بيفضل كاذب إن الإعداد اتغيّر.
    if (profile?.id) {
      const { error } = await supabase
        .from('profiles')
        .update({ notif_disabled: disabled })
        .eq('id', profile.id);
      if (error) {
        setNotifPrefs(prev);
        setNotifError(t('settings.notifSaveFailed'));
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

  /** بند 18: اختيار لون التمييز — بينادي setAccent بتاع ThemeContext
   *  (theme.ts): بيحفظ في AsyncStorage 'darklink:accent' وبيعيد رسم
   *  كل الشاشات فورًا بالتوكنات الجديدة (applyAccent). */
  const onPickAccent = async (a: 'purple' | 'calm-blue') => {
    await setAccent(a);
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
    // البند 79: إلغاء الحظر بتأكيد — قرار خصوصية
    appAlert(t('settings.unblockConfirmTitle'), t('settings.unblockConfirmBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('settings.unblock'),
        onPress: async () => {
          if (await unblockUser(profile.id, otherId)) {
            setBlockedList((prev) => prev.filter((b) => b.id !== otherId));
          }
        },
      },
    ]);
  };

  /** البند 74: اللغة بتتطبّق فوراً زي الثيم — من غير تنبيه
   *  «يلزم إعادة تشغيل». */
  const changeLanguage = async (lang: Language) => {
    if (!profile) return;
    await setLanguage(lang);
    await supabase.from('profiles').update({ language: lang }).eq('id', profile.id);
  };

  const doLogout = async () => {
    await signOut();
    router.replace('/(auth)/login');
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

  const soundLabel =
    NOTIFICATION_SOUNDS.find((x) => x.file === soundFile)?.id ?? 7;

  if (soundPage) {
    // بند 35: صفحة فرعية لصوت الإشعار (بند 2: 7 أصوات بس)
    return (
      <Screen title={t('settings.soundPageTitle')}>
        <WebPageScroll showsVerticalScrollIndicator={false}>
          <TouchableOpacity
            onPress={() => setSoundPage(false)}
            style={styles.backRow}>
            <Text style={{ color: colors.primaryBright, fontWeight: '700' }}>
              ‹ {t('settings.title')}
            </Text>
          </TouchableOpacity>
          {NOTIFICATION_SOUNDS.map((snd) => (
            // البند 75: زر المعاينة برّه منطقة لمس صف الاختيار —
            // الصف نفسه View، والاختيار على منطقة النص، والمعاينة
            // زر مستقل جنبه (hitSlop 12)
            <View key={snd.id} style={styles.soundRow}>
              <TouchableOpacity
                style={styles.soundPick}
                onPress={() => void onPickSound(snd.file)}>
                <GlassIconChip
                  name={
                    soundFile === snd.file
                      ? 'checkmark-circle'
                      : 'ellipse-outline'
                  }
                  size={14}
                />
                <Text
                  style={{ color: colors.text, fontSize: fonts.sizes.md, flex: 1 }}>
                  {t(SOUND_LABEL_KEYS[snd.id] ?? 'settings.notifSound7')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => playPreview(snd)} hitSlop={12}>
                <GlassIconChip
                  name={
                    previewId === snd.id && previewStatus.playing
                      ? 'pause-outline'
                      : 'play-outline'
                  }
                  size={14}
                />
              </TouchableOpacity>
            </View>
          ))}
          <View style={{ height: spacing.xxl }} />
        </WebPageScroll>
      </Screen>
    );
  }

  return (
    <Screen title={t('settings.title')}>
      <WebPageScroll showsVerticalScrollIndicator={false}>
        {/* المظهر (البند 74): عناوين فرعية لكل مجموعة بدل قايمة
            واحدة متطابقة؛ وصف الخلفية اتشال خالص (خيار واحد ميت)؛
            وكل خيار خط بيظهر بحجمه الخاص */}
        <Text style={styles.section}>{t('settings.groupAppearance')}</Text>
        <Text style={styles.subSection}>{t('settings.appearanceLanguage')}</Text>
        <View style={styles.flatSection}>
          {(['ar', 'en'] as Language[]).map((l) => (
            <TouchableOpacity key={l} onPress={() => changeLanguage(l)} style={styles.row}>
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {l === 'ar' ? 'العربية' : 'English'}
              </Text>
              {i18n.language === l ? <Text style={{ color: colors.accent }}>✓</Text> : null}
            </TouchableOpacity>
          ))}
        </View>
        <Text style={styles.subSection}>{t('settings.appearanceTheme')}</Text>
        <View style={styles.flatSection}>
          {(
            [
              ['dark', t('settings.themeDark')],
              ['light', t('settings.themeLight')],
            ] as [ThemeMode, string][]
          ).map(([m, label]) => (
            <TouchableOpacity key={m} onPress={() => void setMode(m)} style={styles.row}>
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>{label}</Text>
              {mode === m ? <Text style={{ color: colors.accent }}>✓</Text> : null}
            </TouchableOpacity>
          ))}
        </View>
        <Text style={styles.subSection}>{t('settings.appearanceAccent')}</Text>
        <View style={styles.flatSection}>
          <TouchableOpacity
            style={styles.row}
            onPress={() => void onPickAccent('purple')}>
            <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
              {t('settings.accentPurple')}
            </Text>
            {accent === 'purple' ? <Text style={{ color: colors.accent }}>✓</Text> : null}
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.row}
            onPress={() => void onPickAccent('calm-blue')}>
            <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
              {t('settings.accentCalmBlue')}
            </Text>
            {accent === 'calm-blue' ? <Text style={{ color: colors.accent }}>✓</Text> : null}
          </TouchableOpacity>
        </View>
        <Text style={styles.subSection}>{t('settings.appearanceFontSize')}</Text>
        <View style={styles.flatSection}>
          {FONT_OPTIONS.map((f) => (
            <TouchableOpacity
              key={f.key}
              onPress={() => void setFontSize(f.key)}
              style={styles.row}>
              <Text
                style={{
                  color: colors.text,
                  fontSize:
                    f.key === 'small'
                      ? fonts.sizes.sm
                      : f.key === 'large'
                        ? fonts.sizes.lg
                        : fonts.sizes.md,
                }}>
                {f.label}
              </Text>
              {fontSize === f.key ? <Text style={{ color: colors.accent }}>✓</Text> : null}
            </TouchableOpacity>
          ))}
        </View>

        {/* الإشعارات: التفضيلات + الاهتزاز + صوت (صف واحد يفتح صفحة فرعية) */}
        <Text style={styles.section}>{t('settings.groupNotifications')}</Text>
        <View style={styles.flatSection}>
          {NOTIF_TYPES.map((n) => (
            <View key={n.key} style={styles.toggleWrap}>
              <ToggleRow
                title={n.label}
                desc={n.desc}
                value={notifPrefs[n.key]}
                onChange={(v) => void onToggleNotif(n.key, v)}
              />
            </View>
          ))}
          {/* البند 71: خطأ مزامنة تفضيلات الإشعارات */}
          {notifError ? (
            <Text style={styles.inlineError}>{notifError}</Text>
          ) : null}
          <View style={styles.toggleWrap}>
            <ToggleRow
              title={t('settings.notifVibrate')}
              desc={t('settings.notifVibrateDesc')}
              value={vibrateOn}
              onChange={(v) => void onToggleVibrate(v)}
            />
          </View>
          <TouchableOpacity style={styles.row} onPress={() => setSoundPage(true)}>
            <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
              {t('settings.notifSound')}
            </Text>
            <Text style={{ color: colors.muted, fontSize: fonts.sizes.md }}>
              {t(SOUND_LABEL_KEYS[soundLabel] ?? 'settings.notifSound7')} ‹
            </Text>
          </TouchableOpacity>
        </View>

        {/* الخصوصية والأمان: القفل + توفير البيانات + مركز الثقة + المحظورون */}
        <Text style={styles.section}>{t('settings.groupPrivacy')}</Text>
        <View style={styles.flatSection}>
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
          <TouchableOpacity style={styles.row} onPress={() => router.push('/trust-center')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="shield-checkmark-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('settings.trustCenter')}
              </Text>
            </View>
          </TouchableOpacity>
          <TouchableOpacity style={styles.row} onPress={() => router.push('/support')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="chatbox-ellipses-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('settings.support')}
              </Text>
            </View>
          </TouchableOpacity>
          {/* البند 79: حالة الفراغ نص باهت عادي مش صف؛ وإلغاء
              الحظر زر مبطّن بهدف لمس كامل */}
          {blockedList.length === 0 ? (
            <Text style={styles.emptyNote}>
              {t('settings.blockedUsers')} — {t('settings.noBlocked')}
            </Text>
          ) : (
            blockedList.map((b) => (
              <View key={b.id} style={styles.row}>
                <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                  {b.name}
                </Text>
                <TouchableOpacity
                  style={styles.unblockBtn}
                  onPress={() => void unblock(b.id)}
                  hitSlop={8}>
                  <Text style={{ color: colors.accent, fontWeight: '700' }}>
                    {t('settings.unblock')}
                  </Text>
                </TouchableOpacity>
              </View>
            ))
          )}
        </View>

        {/* التخزين (بند 9): صف واحد + زر مسح — من غير فقرة ومن غير صف البيانات المحلية */}
        <Text style={styles.section}>{t('settings.groupStorage')}</Text>
        <View style={styles.flatSection}>
          <View style={styles.row}>
            <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
              {t('settings.storageTitle')}
            </Text>
            <Text style={{ color: colors.muted, fontSize: fonts.sizes.md }}>
              {Platform.OS === 'web' ? 'المتصفح بيديره' : fmtBytes(cacheBytes)}
            </Text>
          </View>
          {/* البند 80: على الويب الزر مخفي خالص بدل عرضه معطّلاً؛
              وأثناء المسح فيه مؤشر + تسمية «جارٍ المسح…» */}
          {Platform.OS !== 'web' ? (
            <TouchableOpacity
              style={[styles.clearBtn, clearingCache && { opacity: 0.7 }]}
              disabled={clearingCache}
              onPress={() => void onClearCache()}>
              {clearingCache ? (
                <Text style={styles.clearBtnText}>{t('settings.clearingStorage')}</Text>
              ) : (
                <Text style={styles.clearBtnText}>{t('settings.clearStorage')}</Text>
              )}
            </TouchableOpacity>
          ) : null}
          {cacheMsg ? (
            <Text style={{ color: colors.success, fontSize: fonts.sizes.sm, marginTop: spacing.sm }}>
              {cacheMsg}
            </Text>
          ) : null}
        </View>

        {/* الحساب: تغيير كلمة المرور + تسجيل الخروج + حذف الحساب (أحمر هادئ في الآخر) */}
        <Text style={styles.section}>{t('settings.groupAccount')}</Text>
        <View style={styles.flatSection}>
          <TouchableOpacity
            style={styles.row}
            onPress={() => router.push('/(auth)/forgot-password')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="key-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('settings.changePassword')}
              </Text>
            </View>
          </TouchableOpacity>
          <TouchableOpacity style={styles.row} onPress={doLogout}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="log-out-outline" size={14} />
              <Text style={{ color: colors.text, fontSize: fonts.sizes.md }}>
                {t('auth.logout')}
              </Text>
            </View>
          </TouchableOpacity>
          {/* البند 83: فاصل + مسافة فوق «حذف الحساب نهائياً» —
              مش صف عادي جنب تسجيل الخروج */}
          <View style={styles.deleteSeparator} />
          <TouchableOpacity style={styles.row} onPress={deleteAccount}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <GlassIconChip name="trash-outline" size={14} danger />
              <Text style={{ color: colors.danger, fontSize: fonts.sizes.md }}>
                {t('settings.deleteAccountFinal')}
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
  /** البند 74: عنوان فرعي لمجموعة داخل قسم المظهر */
  subSection: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  /** البند 75: صف صوت — View مش TouchableOpacity، والاختيار
   *  والمعاينة زرّان مستقلان */
  soundRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  soundPick: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
  },
  /** البند 71: خطأ مزامنة الإشعارات */
  inlineError: {
    color: colors.danger,
    fontSize: fonts.sizes.sm,
    paddingVertical: spacing.sm,
  },
  /** البند 79: حالة فراغ المحظورين — نص باهت مش صف */
  emptyNote: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    paddingVertical: spacing.sm,
  },
  /** البند 79: زر إلغاء حظر مبطّن */
  unblockBtn: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** البند 83: فاصل فوق حذف الحساب */
  deleteSeparator: {
    height: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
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
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
  /** بند 35: قسم مسطّح — قايمة عادية من غير كارت/إزاز/حدود */
  flatSection: { backgroundColor: 'transparent' },
  backRow: { paddingVertical: spacing.sm, marginBottom: spacing.sm },
  clearBtn: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: spacing.md,
  },
  clearBtnText: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  /** حشوة أفقية حوالين صفوف المفاتيح (ToggleRow) — بتمنع المفتاح
   *  من اللزوق في طرف الكارت والقصّ من اليمين في الثيمين. */
  toggleWrap: { paddingHorizontal: spacing.sm },
});
