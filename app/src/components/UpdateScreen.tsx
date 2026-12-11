// DARKLINK — شاشة التحديث (بند 17): مسطّحة وهادئة، من غير GlowCard/NeonButton.
// الحالات: (1) تحديث متاح → النسخة + الجديد + «تحديث» + «بعدين» (أثناء المهلة)؛
// (2) جارٍ التنزيل → شريط تقدّم + % داخل التطبيق؛ (3) اتنزّل → «تثبيت»
// بيفتح مثبّت النظام. المهلة (3 أيام) والشاشة الإجبارية بيتحددوا من
// _layout (record_update_seen عند الوكيل A + بديل محلي) — هنا الـ status
// بس: 'optional' (فيه «بعدين») أو 'forced' (مفيش «بعدين»، والجملة الوحيدة
// هي «لازم تحدّث عشان تستخدم التطبيق» — جملة «انتهت مهلة ٣ أيام» ممنوعة
// تمامًا في أي مكان في التطبيق).
import React, { useMemo, useRef, useState } from 'react';
import {
  Linking,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { createDownloadResumable, cacheDirectory } from 'expo-file-system/legacy';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { fonts, radius, spacing, type ThemeColors } from '../theme';
import { PLAY_STORE_URL, type UpdateInfo } from '../services/updateCheck';

type Phase = 'idle' | 'downloading' | 'downloaded' | 'failed';

export default function UpdateScreen({
  info,
  onDismiss,
}: {
  info: UpdateInfo;
  onDismiss: () => void;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const forced = info.status === 'forced';
  const [phase, setPhase] = useState<Phase>('idle');
  const [pct, setPct] = useState(0);
  const [apkUri, setApkUri] = useState<string | null>(null);
  /** البند 93: بايتات التنزيل + الوقت المتبقّي (من سرعة التنزيل) */
  const [bytes, setBytes] = useState({ written: 0, total: 0 });
  const [etaSec, setEtaSec] = useState<number | null>(null);
  const taskRef = useRef<ReturnType<typeof createDownloadResumable> | null>(null);
  const cancelledRef = useRef(false);
  const speedRef = useRef<{ bytes: number; at: number } | null>(null);

  const fmtMB = (b: number) => `${(b / 1048576).toFixed(1)} MB`;

  const onUpdate = async () => {
    if (info.channel === 'play') {
      Linking.openURL(PLAY_STORE_URL).catch(() => {});
      return;
    }
    if (!info.downloadUrl) return;
    cancelledRef.current = false;
    speedRef.current = null;
    setBytes({ written: 0, total: 0 });
    setEtaSec(null);
    setPhase('downloading');
    setPct(0);
    try {
      const target = `${cacheDirectory ?? ''}darklink-update-${info.latest}.apk`;
      const task = createDownloadResumable(info.downloadUrl, target, {}, (p) => {
        if (p.totalBytesExpectedToWrite > 0) {
          setPct(Math.round((p.totalBytesWritten / p.totalBytesExpectedToWrite) * 100));
          setBytes({ written: p.totalBytesWritten, total: p.totalBytesExpectedToWrite });
          // سرعة لحظية → وقت متبقٍّ (بيتحدّث مع كل تقدّم)
          const now = Date.now();
          const prev = speedRef.current;
          speedRef.current = { bytes: p.totalBytesWritten, at: now };
          if (prev && now > prev.at) {
            const speed = (p.totalBytesWritten - prev.bytes) / ((now - prev.at) / 1000);
            if (speed > 0) {
              setEtaSec((p.totalBytesExpectedToWrite - p.totalBytesWritten) / speed);
            }
          }
        }
      });
      taskRef.current = task;
      const res = await task.downloadAsync();
      taskRef.current = null;
      if (res && res.status >= 200 && res.status < 300) {
        setApkUri(res.uri);
        setPhase('downloaded');
      } else {
        setPhase('failed');
      }
    } catch {
      taskRef.current = null;
      // الإلغاء اليدوي مش فشل — بيرجع للحالة العادية من غير رسالة خطأ
      if (!cancelledRef.current) setPhase('failed');
    }
  };

  /** البند 93: إلغاء أثناء التنزيل — بيوقف المهمة (قابلة للاستئناف
   *  من زر التحديث) وبيفضل على الشاشة؛ للإجباري الشاشة بتفضل
   *  مانعة والتحديث بيتعاد من الأول. */
  const onCancelDownload = async () => {
    cancelledRef.current = true;
    try {
      await taskRef.current?.cancelAsync();
    } catch {
      // المهمة خلصت/اتلغت أصلاً
    }
    taskRef.current = null;
    setPhase('idle');
    setPct(0);
    setBytes({ written: 0, total: 0 });
    setEtaSec(null);
  };

  const onInstall = () => {
    if (!apkUri) return;
    // مثبّت النظام (أندرويد) — محتاج REQUEST_INSTALL_PACKAGES
    // (app.json عند الوكيل B)؛ أول تثبيت ممكن يطلب إذن «التثبيت من
    // مصادر غير معروفة». مفيش تثبيت صامت على أندرويد.
    Linking.openURL(apkUri).catch(() => {});
  };

  // البند 93: الثلاثي الميت اتصلّح — قناة المتجر ليها تسمية
  // مختلفة (بتفتح المتجر) عن قناة الـ APK (بتنزّل)
  const actionLabel =
    info.channel === 'play' ? t('update.openStore') : t('update.update');
  const title = forced ? t('update.forcedTitle') : t('update.title');

  const body = (
    <View style={styles.card}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Ionicons name="cloud-download-outline" size={28} color={colors.primaryBright} />
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.version}>
            {t('update.newVersion')}: {info.latest}
            {info.installed ? ` • ${t('update.installedVersion')}: ${info.installed}` : ''}
          </Text>
        </View>
      </View>
      {info.changelog ? (
        <View style={{ marginTop: spacing.md }}>
          <Text style={styles.whatsNew}>{t('update.whatsNew')}</Text>
          <Text style={styles.changelog}>{info.changelog}</Text>
        </View>
      ) : null}
      {forced ? (
        <Text style={styles.forcedNote}>{t('update.mustUpdate')}</Text>
      ) : null}
      <View style={{ height: spacing.md }} />
      {phase === 'downloading' ? (
        <View>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${pct}%` }]} />
          </View>
          <Text style={styles.progressText}>
            {t('update.downloading', { pct })}
          </Text>
          {/* البند 93: حجم الملف + الوقت المتبقّي — عشان المستخدم
              يقدّر تنزيل 90MB؛ والمؤشر المكرر تحت الشريط اتشال */}
          {bytes.total > 0 ? (
            <Text style={styles.progressText}>
              {t('update.downloadSize', {
                done: fmtMB(bytes.written),
                total: fmtMB(bytes.total),
              })}
              {etaSec != null && etaSec > 0
                ? ` • ${
                    etaSec >= 60
                      ? t('update.timeRemainingMinutes', { n: Math.ceil(etaSec / 60) })
                      : t('update.timeRemainingSeconds', { n: Math.ceil(etaSec) })
                  }`
                : ''}
            </Text>
          ) : null}
          <TouchableOpacity
            onPress={() => void onCancelDownload()}
            style={styles.dismissBtn}>
            <Text style={styles.dismissText}>{t('common.cancel')}</Text>
          </TouchableOpacity>
        </View>
      ) : phase === 'downloaded' ? (
        <TouchableOpacity style={styles.primaryBtn} onPress={onInstall}>
          <Text style={styles.primaryBtnText}>{t('update.install')}</Text>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity style={styles.primaryBtn} onPress={() => void onUpdate()}>
          <Text style={styles.primaryBtnText}>{actionLabel}</Text>
        </TouchableOpacity>
      )}
      {phase === 'failed' ? (
        <Text style={styles.failedText}>{t('update.downloadFailed')}</Text>
      ) : null}
      {!forced && phase !== 'downloading' ? (
        <TouchableOpacity onPress={onDismiss} style={styles.dismissBtn}>
          <Text style={styles.dismissText}>{t('update.later')}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );

  if (forced) {
    return (
      <View style={styles.forcedWrap}>
        <View style={styles.forcedInner}>{body}</View>
      </View>
    );
  }
  return <View style={styles.optionalWrap}>{body}</View>;
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    forcedWrap: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      start: 0,
      end: 0,
      zIndex: 60,
      backgroundColor: colors.bg,
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
    },
    forcedInner: { width: '100%', maxWidth: 480, alignSelf: 'center' },
    optionalWrap: {
      position: 'absolute',
      start: spacing.lg,
      end: spacing.lg,
      top: spacing.lg,
      zIndex: 50,
    },
    card: {
      backgroundColor: colors.surface,
      borderRadius: radius.lg,
      padding: spacing.lg,
    },
    title: {
      color: colors.text,
      fontSize: fonts.sizes.lg,
      fontWeight: fonts.weights.bold,
    },
    version: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 },
    whatsNew: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      fontWeight: fonts.weights.bold,
      marginBottom: 4,
    },
    changelog: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      lineHeight: 22,
    },
    forcedNote: {
      color: colors.danger,
      fontSize: fonts.sizes.sm,
      lineHeight: 20,
      marginTop: spacing.sm,
    },
    primaryBtn: {
      backgroundColor: colors.primaryCalm,
      borderRadius: radius.md,
      paddingVertical: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primaryBtnText: {
      color: colors.onPrimary,
      fontSize: fonts.sizes.md,
      fontWeight: fonts.weights.bold,
    },
    progressTrack: {
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.glassStrong,
      overflow: 'hidden',
    },
    progressFill: { height: '100%', backgroundColor: colors.primary },
    progressText: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      textAlign: 'center',
      marginTop: spacing.sm,
    },
    failedText: {
      color: colors.danger,
      fontSize: fonts.sizes.sm,
      textAlign: 'center',
      marginTop: spacing.sm,
    },
    dismissBtn: { alignItems: 'center', paddingVertical: spacing.sm },
    dismissText: { color: colors.muted, fontSize: fonts.sizes.md, fontWeight: '700' },
  });
