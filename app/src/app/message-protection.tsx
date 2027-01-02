import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { useTranslation } from 'react-i18next';
import { GlowCard, NeonButton, Screen } from '../components/ui';
import { GlassIconChip } from '../components/GlassIconButton';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
import { fonts, spacing } from '../theme';
import { appAlert } from '../lib/dialog';
import { formatTimeAr } from '../lib/format';
import { deferFocusWork } from '../lib/tabs/deferFocusWork';
import {
  confirmSafetyNumber,
  getSafetyNumber,
  listSafetyPeers,
  listSignalDevices,
  removeSignalDevice,
  type SafetyNumberResult,
  type SafetyPeer,
  type SignalDevice,
} from '../lib/signal/signal';
import {
  recoveryStatus,
  restoreRecoveryBackup,
  saveRecoveryBackup,
} from '../lib/signal/signalRecovery';

/** حماية رسائلك — بلغة بسيطة بلا مصطلحات: كود الاسترداد لتغيير
 *  الموبايل، والأجهزة اللي تقدر تقرا الرسائل. */
export default function MessageProtection() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile } = useAuth();
  const myId = profile?.id;

  const [hasBackup, setHasBackup] = useState<boolean | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savePct, setSavePct] = useState<number | null>(null);
  const [restoreInput, setRestoreInput] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [restorePct, setRestorePct] = useState<number | null>(null);
  const [devices, setDevices] = useState<SignalDevice[]>([]);
  const [peers, setPeers] = useState<SafetyPeer[] | null>(null);
  const [selectedPeer, setSelectedPeer] = useState<SafetyPeer | null>(null);
  const [safety, setSafety] = useState<SafetyNumberResult | null>(null);
  const [safetyLoading, setSafetyLoading] = useState(false);
  const [safetyCopied, setSafetyCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const refresh = useCallback(async () => {
    if (!myId) return;
    const [status, list, peerList] = await Promise.allSettled([
      recoveryStatus(myId),
      listSignalDevices(myId),
      listSafetyPeers(myId),
    ]);
    if (status.status === 'fulfilled') {
      setHasBackup(status.value.hasBackup);
      setUpdatedAt(status.value.updatedAt);
    }
    if (list.status === 'fulfilled') setDevices(list.value);
    setPeers(peerList.status === 'fulfilled' ? peerList.value : null);
  }, [myId]);

  useEffect(() => deferFocusWork(() => void refresh(), 0), [refresh]);

  const saveRef = useRef(false);
  const restoreRef = useRef(false);
  const onSave = async () => {
    if (!myId || saving || saveRef.current) return;
    saveRef.current = true;
    setSaving(true);
    setSavePct(0);
    try {
      const res = await saveRecoveryBackup(myId, setSavePct);
      if (!res) {
        appAlert(t('messageProtection.saveFailed'));
        return;
      }
      setCode(res.code);
      setCopied(false);
      await refresh();
    } finally {
      saveRef.current = false;
      setSaving(false);
    }
  };

  const onRestore = async () => {
    if (!myId || restoring || restoreRef.current || !restoreInput.trim()) return;
    restoreRef.current = true;
    setRestoring(true);
    setRestorePct(0);
    try {
      const res = await restoreRecoveryBackup(myId, restoreInput, setRestorePct);
      if (!res) {
        appAlert(t('messageProtection.restoreFailed'));
        return;
      }
      setRestoreInput('');
      appAlert(
        t('messageProtection.restoreDone', { count: res.count }),
      );
      await refresh();
    } finally {
      restoreRef.current = false;
      setRestoring(false);
    }
  };

  const onRemove = (device: SignalDevice) => {
    if (!myId) return;
    appAlert(t('messageProtection.removeConfirm'), undefined, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('messageProtection.removeDevice'),
        style: 'destructive',
        onPress: () => {
          void removeSignalDevice(myId, device.deviceId)
            .then(async (ok) => {
              if (!ok) appAlert(t('messageProtection.removeFailed'));
              await refresh();
            })
            .catch(() => appAlert(t('messageProtection.removeFailed')));
        },
      },
    ]);
  };

  const safetyRef = useRef(false);
  const onPickPeer = async (peer: SafetyPeer) => {
    if (!myId || safetyRef.current) return;
    safetyRef.current = true;
    setSelectedPeer(peer);
    setSafety(null);
    setSafetyCopied(false);
    setSafetyLoading(true);
    try {
      setSafety(await getSafetyNumber(myId, peer.id));
    } catch {
      setSafety({ status: 'unavailable' });
    } finally {
      safetyRef.current = false;
      setSafetyLoading(false);
    }
  };

  const onConfirmSafety = async () => {
    if (!myId || !selectedPeer || confirming) return;
    setConfirming(true);
    try {
      const ok = await confirmSafetyNumber(myId, selectedPeer.id);
      if (ok) {
        setSafety((prev) =>
          prev?.status === 'ok' ? { ...prev, verified: true } : prev,
        );
        appAlert(t('messageProtection.safetyConfirmed'));
      } else {
        appAlert(t('messageProtection.safetyUnavailable'));
      }
    } finally {
      setConfirming(false);
    }
  };

  const savedDate = updatedAt ? formatTimeAr(updatedAt, 'date') : null;

  return (
    <Screen title={t('messageProtection.title')}>
      <ScrollView showsVerticalScrollIndicator={false}>
        <GlowCard>
          <View style={styles.headRow}>
            <GlassIconChip name="shield-checkmark-outline" size={14} />
            <Text style={styles.plain}>{t('messageProtection.plain')}</Text>
          </View>
        </GlowCard>

        <Text style={styles.section}>
          {t('messageProtection.changePhone')}
        </Text>
        <GlowCard>
          <Text style={styles.desc}>
            {t('messageProtection.changePhoneDesc')}
          </Text>
          <Text style={styles.meta}>
            {hasBackup && savedDate
              ? t('messageProtection.lastSaved', { date: savedDate })
              : t('messageProtection.neverSaved')}
          </Text>
          {code ? (
            <View style={styles.codeBox}>
              <Text style={styles.codeLabel}>
                {t('messageProtection.yourCode')}
              </Text>
              <Text style={styles.code} selectable>
                {code}
              </Text>
              <Text style={styles.desc}>
                {t('messageProtection.codeWarning')}
              </Text>
              <View style={styles.codeActions}>
                <TouchableOpacity
                  style={styles.copyBtn}
                  accessibilityRole="button"
                  onPress={() => {
                    void Clipboard.setStringAsync(code).then(() =>
                      setCopied(true),
                    );
                  }}>
                  <Ionicons
                    name={copied ? 'checkmark' : 'copy-outline'}
                    size={18}
                    color={colors.primary}
                  />
                  <Text style={styles.copyText}>
                    {copied
                      ? t('messageProtection.copied')
                      : t('messageProtection.copyCode')}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.copyBtn}
                  accessibilityRole="button"
                  onPress={() => setCode(null)}>
                  <Text style={styles.copyText}>
                    {t('messageProtection.done')}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <NeonButton
              title={
                saving
                  ? `${t('messageProtection.saveCode')} ${savePct ?? 0}%`
                  : hasBackup
                    ? t('messageProtection.saveAgain')
                    : t('messageProtection.saveCode')
              }
              icon="key-outline"
              loading={saving}
              disabled={restoring}
              onPress={() => void onSave()}
            />
          )}
        </GlowCard>

        <GlowCard style={{ marginTop: spacing.md }}>
          <Text style={styles.desc}>
            {t('messageProtection.restoreDesc')}
          </Text>
          <TextInput
            style={styles.input}
            value={restoreInput}
            onChangeText={setRestoreInput}
            placeholder={t('messageProtection.codePlaceholder')}
            placeholderTextColor={colors.faint}
            autoCapitalize="characters"
            autoCorrect={false}
            selectionColor={colors.primary}
          />
          <NeonButton
            title={
              restoring
                ? `${t('messageProtection.restore')} ${restorePct ?? 0}%`
                : t('messageProtection.restore')
            }
            icon="refresh-outline"
            variant="ghost"
            loading={restoring}
            disabled={!restoreInput.trim() || saving}
            onPress={() => void onRestore()}
          />
        </GlowCard>

        <Text style={styles.section}>{t('messageProtection.devices')}</Text>
        <GlowCard>
          {devices.length === 0 ? (
            <Text style={styles.desc}>
              {t('messageProtection.noDevices')}
            </Text>
          ) : (
            devices.map((d) => (
              <View key={d.deviceId} style={styles.deviceRow}>
                <GlassIconChip name="phone-portrait-outline" size={14} />
                <View style={styles.deviceInfo}>
                  <Text style={styles.deviceName}>
                    {d.isCurrent
                      ? t('messageProtection.thisPhone')
                      : t('messageProtection.otherDevice', {
                          number: d.deviceId,
                        })}
                  </Text>
                  {d.createdAt ? (
                    <Text style={styles.deviceMeta}>
                      {t('messageProtection.deviceSince', {
                        date: formatTimeAr(d.createdAt, 'date'),
                      })}
                    </Text>
                  ) : null}
                </View>
                {!d.isCurrent ? (
                  <TouchableOpacity
                    style={styles.removeBtn}
                    accessibilityRole="button"
                    onPress={() => onRemove(d)}>
                    <Text style={styles.removeText}>
                      {t('messageProtection.removeDevice')}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ))
          )}
          <Text style={styles.meta}>
            {t('messageProtection.unknownDevice')}
          </Text>
          <Text style={styles.meta}>{t('messageProtection.onePhone')}</Text>
        </GlowCard>

        <Text style={styles.section}>{t('messageProtection.safety')}</Text>
        <GlowCard>
          <Text style={styles.desc}>{t('messageProtection.safetyDesc')}</Text>
          {peers === null ? (
            <Text style={styles.desc}>
              {t('messageProtection.safetyLoadFailed')}
            </Text>
          ) : peers.length === 0 ? (
            <Text style={styles.desc}>{t('messageProtection.safetyNone')}</Text>
          ) : (
            <>
              <Text style={styles.meta}>
                {t('messageProtection.safetyPick')}
              </Text>
              {peers.map((peer) => (
                <TouchableOpacity
                  key={peer.id}
                  style={styles.deviceRow}
                  accessibilityRole="button"
                  onPress={() => void onPickPeer(peer)}>
                  <GlassIconChip name="person-outline" size={14} />
                  <Text style={styles.deviceName}>{peer.name}</Text>
                  <Ionicons
                    name={
                      selectedPeer?.id === peer.id
                        ? 'chevron-down'
                        : 'chevron-back'
                    }
                    size={18}
                    color={colors.faint}
                  />
                </TouchableOpacity>
              ))}
              {selectedPeer ? (
                <View style={styles.safetyBox}>
                  {safetyLoading || !safety ? (
                    <Text style={styles.desc}>…</Text>
                  ) : safety.status === 'mismatch' ? (
                    <Text style={styles.warning}>
                      {t('messageProtection.safetyMismatch')}
                    </Text>
                  ) : safety.status === 'unavailable' ? (
                    <Text style={styles.desc}>
                      {t('messageProtection.safetyUnavailable')}
                    </Text>
                  ) : (
                    <>
                      <Text style={styles.safetyNumber} selectable>
                        {safety.numeric}
                      </Text>
                      {safety.verified ? (
                        <Text style={styles.verified}>
                          {t('messageProtection.safetyVerified')}
                        </Text>
                      ) : safety.source === 'published' ? (
                        <Text style={styles.desc}>
                          {t('messageProtection.safetyPublished')}
                        </Text>
                      ) : null}
                      <View style={styles.codeActions}>
                        <TouchableOpacity
                          style={styles.copyBtn}
                          accessibilityRole="button"
                          onPress={() => {
                            void Clipboard.setStringAsync(
                              safety.numeric,
                            ).then(() => setSafetyCopied(true));
                          }}>
                          <Ionicons
                            name={safetyCopied ? 'checkmark' : 'copy-outline'}
                            size={18}
                            color={colors.primary}
                          />
                          <Text style={styles.copyText}>
                            {safetyCopied
                              ? t('messageProtection.copied')
                              : t('messageProtection.safetyCopy')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                      {safety.source === 'pinned' && !safety.verified ? (
                        <NeonButton
                          title={t('messageProtection.safetyConfirm')}
                          icon="shield-checkmark-outline"
                          variant="ghost"
                          loading={confirming}
                          onPress={() => void onConfirmSafety()}
                        />
                      ) : null}
                    </>
                  )}
                </View>
              ) : null}
            </>
          )}
        </GlowCard>
        <View style={{ height: spacing.xl }} />
      </ScrollView>
    </Screen>
  );
}

function makeStyles(colors: ThemeColors) {
  return StyleSheet.create({
    headRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    plain: {
      flex: 1,
      color: colors.text,
      fontSize: fonts.sizes.md,
      lineHeight: 24,
    },
    section: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      marginTop: spacing.lg,
      marginBottom: spacing.sm,
    },
    desc: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      lineHeight: 22,
      marginBottom: spacing.sm,
    },
    meta: {
      color: colors.faint,
      fontSize: fonts.sizes.sm,
      marginBottom: spacing.md,
    },
    codeBox: { marginTop: spacing.xs },
    codeLabel: {
      color: colors.muted,
      fontSize: fonts.sizes.sm,
      marginBottom: spacing.xs,
    },
    code: {
      color: colors.text,
      fontSize: fonts.sizes.lg,
      fontWeight: '700',
      letterSpacing: 1,
      writingDirection: 'ltr',
      textAlign: 'center',
      marginVertical: spacing.sm,
    },
    codeActions: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: spacing.sm,
    },
    copyBtn: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingHorizontal: spacing.sm,
    },
    copyText: { color: colors.primary, fontSize: fonts.sizes.md },
    input: {
      color: colors.text,
      fontSize: fonts.sizes.md,
      minHeight: 48,
      writingDirection: 'ltr',
      textAlign: 'center',
      letterSpacing: 1,
      marginBottom: spacing.sm,
    },
    deviceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      minHeight: 48,
    },
    deviceInfo: { flex: 1 },
    deviceName: { flex: 1, color: colors.text, fontSize: fonts.sizes.md },
    deviceMeta: { color: colors.faint, fontSize: fonts.sizes.sm },
    safetyBox: { marginTop: spacing.sm },
    safetyNumber: {
      color: colors.text,
      fontSize: fonts.sizes.lg,
      fontWeight: '700',
      letterSpacing: 1,
      lineHeight: 32,
      writingDirection: 'ltr',
      textAlign: 'center',
      marginVertical: spacing.sm,
    },
    verified: {
      color: colors.primary,
      fontSize: fonts.sizes.sm,
      marginBottom: spacing.sm,
    },
    warning: {
      color: colors.danger,
      fontSize: fonts.sizes.sm,
      lineHeight: 22,
      marginBottom: spacing.sm,
    },
    removeBtn: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: spacing.sm,
    },
    removeText: { color: colors.danger, fontSize: fonts.sizes.sm },
  });
}
