import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { isAppRTL } from '../lib/direction';
import { appAlert, appPrompt } from '../lib/dialog';
import { WebPageScroll } from '../components/WebPageScroll';
import { GlowCard, Screen } from '../components/ui';
import { GlassIconChip } from '../components/GlassIconButton';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import {
  createKeyBackup,
  ensureMyDevice,
  generateRecoveryCode,
  listMyDevices,
  restoreKeyBackup,
  revokeDevice,
  type E2EEDeviceRow,
} from '../lib/e2ee';
import type { ThemeColors } from '../theme';
import { fonts, spacing } from '../theme';

type Device = E2EEDeviceRow & { isCurrent: boolean };

/**
 * حماية رسائلك — صفحة لوحدها بيدخلها المستخدم من سطر واحد في
 * الإعدادات (قرار Alex 2026-12-16: «عايزها تكون سطر بدخل عليه»).
 * الأجهزة نظيفة: الموبايل الحالي لوحده، والتسجيلات القديمة مطوية
 * بعدّاد مع «شيله» لكل جهاز و«شيل كل الأجهزة القديمة» مرة واحدة.
 */
export default function MessageProtection() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile } = useAuth();
  const [devices, setDevices] = React.useState<Device[]>([]);
  const [showOld, setShowOld] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const refresh = async () => {
    if (!profile?.id) return;
    try {
      await ensureMyDevice(profile.id);
      setDevices(await listMyDevices(profile.id));
    } catch {
      setDevices([]);
    }
  };

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  const current = devices.find((d) => d.isCurrent) ?? null;
  const oldDevices = devices.filter((d) => !d.isCurrent);
  const activeOld = oldDevices.filter((d) => !d.revoked_at);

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
            await refresh();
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
              await refresh();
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

  const removeOne = (d: Device) => {
    if (!profile?.id || busy) return;
    appAlert(t('settings.e2eeRevoke'), t('settings.e2eeRemoveConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('settings.e2eeRevoke'),
        style: 'destructive',
        onPress: () => {
          setBusy(true);
          void revokeDevice(profile.id, d.device_id)
            .then(refresh)
            .catch(() => appAlert(t('common.error'), ''))
            .finally(() => setBusy(false));
        },
      },
    ]);
  };

  const removeAllOld = () => {
    if (!profile?.id || busy || activeOld.length === 0) return;
    appAlert(
      t('settings.e2eeRemoveAllOld'),
      t('settings.e2eeRemoveAllConfirm'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('settings.e2eeRemoveAllOld'),
          style: 'destructive',
          onPress: () => {
            setBusy(true);
            void (async () => {
              try {
                for (const d of activeOld) {
                  await revokeDevice(profile.id, d.device_id);
                }
                await refresh();
              } catch {
                appAlert(t('common.error'), '');
                await refresh();
              } finally {
                setBusy(false);
              }
            })();
          },
        },
      ],
    );
  };

  const chevron = isAppRTL() ? 'chevron-back' : 'chevron-forward';

  return (
    <Screen title={t('settings.e2eeSection')}>
      <WebPageScroll showsVerticalScrollIndicator={false}>
        <GlowCard>
          <View style={styles.introRow}>
            <GlassIconChip name="shield-checkmark-outline" size={16} />
            <View style={{ flex: 1 }}>
              <Text style={styles.introTitle}>
                {t('settings.e2eeProtectedTitle')}
              </Text>
              <Text style={styles.rowDesc}>{t('settings.e2eeIntro')}</Text>
            </View>
          </View>
        </GlowCard>

        <Text style={styles.section}>{t('settings.e2eePhoneChange')}</Text>
        <GlowCard>
          <TouchableOpacity style={styles.row} onPress={onCreateKeyBackup}>
            <View style={styles.rowMain}>
              <GlassIconChip name="key-outline" size={14} />
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{t('settings.e2eeBackup')}</Text>
                <Text style={styles.rowDesc}>
                  {t('settings.e2eeBackupDesc')}
                </Text>
              </View>
            </View>
            <Ionicons name={chevron} size={18} color={colors.faint} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.row} onPress={onRestoreKeyBackup}>
            <View style={styles.rowMain}>
              <GlassIconChip name="refresh-outline" size={14} />
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{t('settings.e2eeRestore')}</Text>
                <Text style={styles.rowDesc}>
                  {t('settings.e2eeRestoreDesc')}
                </Text>
              </View>
            </View>
            <Ionicons name={chevron} size={18} color={colors.faint} />
          </TouchableOpacity>
        </GlowCard>

        <Text style={styles.section}>{t('settings.e2eeDevices')}</Text>
        <GlowCard>
          {current ? (
            <View style={styles.row}>
              <View style={styles.rowMain}>
                <GlassIconChip name="phone-portrait-outline" size={14} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>
                    {t('settings.e2eeThisPhone')}
                  </Text>
                  <Text style={styles.rowDesc}>
                    {t('settings.e2eeLastActiveNow')}
                  </Text>
                </View>
              </View>
              <View style={styles.currentBadge}>
                <View style={styles.currentDot} />
                <Text style={styles.currentBadgeText}>
                  {t('settings.e2eeCurrentBadge')}
                </Text>
              </View>
            </View>
          ) : null}

          {oldDevices.length > 0 ? (
            <>
              <TouchableOpacity
                style={styles.row}
                onPress={() => setShowOld((v) => !v)}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>
                    {t('settings.e2eeOldDevices')}
                  </Text>
                  <Text style={styles.rowDesc}>
                    {t('settings.e2eeOldDevicesDesc')}
                  </Text>
                </View>
                <View style={styles.countBadge}>
                  <Text style={styles.countBadgeText}>{oldDevices.length}</Text>
                </View>
                <Ionicons
                  name={showOld ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color={colors.faint}
                />
              </TouchableOpacity>

              {showOld ? (
                <>
                  {oldDevices.map((d) => (
                    <View key={d.device_id} style={styles.oldRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rowTitle}>
                          {d.label ?? d.device_id.slice(0, 8)}
                        </Text>
                        <Text style={styles.rowDesc}>
                          {new Date(d.created_at).toLocaleDateString()}
                          {d.revoked_at
                            ? ` · ${t('settings.e2eeRevoked')}`
                            : ''}
                        </Text>
                      </View>
                      {!d.revoked_at ? (
                        <TouchableOpacity
                          disabled={busy}
                          onPress={() => removeOne(d)}
                          hitSlop={8}>
                          <Text style={styles.removeText}>
                            {t('settings.e2eeRevoke')}
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  ))}
                  {activeOld.length > 0 ? (
                    <TouchableOpacity
                      style={styles.row}
                      disabled={busy}
                      onPress={removeAllOld}>
                      <Text style={styles.removeText}>
                        {t('settings.e2eeRemoveAllOld')}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </>
              ) : null}
            </>
          ) : (
            <Text style={[styles.rowDesc, { paddingVertical: spacing.md }]}>
              {t('settings.e2eeOnlyThisDevice')}
            </Text>
          )}
        </GlowCard>

        <Text style={[styles.rowDesc, { marginTop: spacing.md }]}>
          {t('settings.e2eeUnknownDevice')}
        </Text>
        <View style={{ height: spacing.xxl }} />
      </WebPageScroll>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    section: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      fontWeight: fonts.weights.bold,
      marginTop: spacing.lg,
      marginBottom: spacing.sm,
    },
    row: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: spacing.sm,
      paddingVertical: spacing.md,
    },
    rowMain: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      flex: 1,
    },
    rowTitle: { color: colors.text, fontSize: fonts.sizes.md },
    rowDesc: { color: colors.muted, fontSize: fonts.sizes.sm, marginTop: 2 },
    introRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingVertical: spacing.sm,
    },
    introTitle: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      fontWeight: fonts.weights.bold,
    },
    currentBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.surfaceLight,
      borderRadius: 999,
      paddingHorizontal: spacing.sm,
      paddingVertical: 4,
    },
    currentDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: colors.success,
    },
    currentBadgeText: { color: colors.accent, fontSize: fonts.sizes.sm },
    countBadge: {
      minWidth: 26,
      height: 26,
      borderRadius: 13,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surfaceLight,
      paddingHorizontal: 6,
    },
    countBadgeText: { color: colors.muted, fontSize: fonts.sizes.sm },
    oldRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: spacing.sm,
      paddingVertical: spacing.sm,
      paddingStart: spacing.md,
    },
    removeText: { color: colors.danger, fontWeight: '700' },
  });
