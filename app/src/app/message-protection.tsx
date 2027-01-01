import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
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
import { deferFocusWork } from '../lib/deferFocusWork';
import {
  listSignalDevices,
  removeSignalDevice,
  type SignalDevice,
} from '../lib/signal';
import {
  recoveryStatus,
  restoreRecoveryBackup,
  saveRecoveryBackup,
} from '../lib/signalRecovery';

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

  const refresh = useCallback(async () => {
    if (!myId) return;
    const [status, list] = await Promise.all([
      recoveryStatus(myId),
      listSignalDevices(myId),
    ]);
    setHasBackup(status.hasBackup);
    setUpdatedAt(status.updatedAt);
    setDevices(list);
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
          void removeSignalDevice(myId, device.deviceId).then(refresh);
        },
      },
    ]);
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
                <Text style={styles.deviceName}>
                  {d.isCurrent
                    ? t('messageProtection.thisPhone')
                    : t('messageProtection.otherDevice')}
                </Text>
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
    deviceName: { flex: 1, color: colors.text, fontSize: fonts.sizes.md },
    removeBtn: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: spacing.sm,
    },
    removeText: { color: colors.danger, fontSize: fonts.sizes.sm },
  });
}
