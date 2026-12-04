import React, { useCallback, useState, useMemo } from 'react';
import {
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { GlowCard, NeonButton, Screen } from '../components/ui';
import { GlassIconChip } from '../components/GlassIconButton';
import { appAlert } from '../lib/dialog';
import { compressImage } from '../lib/compressImage';
import { createPaymentOrder, fetchCashNumbers, uploadProof } from '../services/economy';
import { fonts, radius, spacing } from '../theme';
import { useAuth } from '../contexts/AuthContext';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
export default function ManualPay() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile: me } = useAuth();
  const { packageId, gems, price } = useLocalSearchParams<{
    packageId: string;
    gems: string;
    price: string;
  }>();
  const [cash, setCash] = useState({ vodafone: '', etisalat: '', bonusPct: 0 });
  const [method, setMethod] = useState<'vodafone' | 'etisalat'>('vodafone');
  const [phone, setPhone] = useState('');
  const [proofUri, setProofUri] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setCash(await fetchCashNumbers());
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const gemsNum = parseInt(gems ?? '0', 10);
  const bonus = Math.floor((gemsNum * cash.bonusPct) / 100);
  const number = method === 'vodafone' ? cash.vodafone : cash.etisalat;
  const available = cash.vodafone !== '' || cash.etisalat !== '';

  const pickProof = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
    });
    if (!res.canceled && res.assets[0]) setProofUri(res.assets[0].uri);
  };

  const submit = async () => {
    if (!me || !packageId) return;
    if (phone.trim().length < 10) {
      appAlert(t('common.error'), t('store.phoneInvalid'));
      return;
    }
    if (!number) {
      appAlert(t('common.error'), t('store.methodUnavailable'));
      return;
    }
    setBusy(true);
    let proofPath: string | null = null;
    // ضغط قبل الرفع: أطول ضلع 1080 @ 85% عشان النص يفضل مقروء —
    // والضغط بيرجع الأصلي لو فشل.
    if (proofUri) {
      const uri = await compressImage(proofUri, { maxSide: 1080, quality: 0.85 });
      proofPath = await uploadProof(me.id, uri);
    }
    const res = await createPaymentOrder(packageId, method, phone.trim(), proofPath);
    setBusy(false);
    if (res.ok && res.result) {
      appAlert(
        '✅',
        t('store.orderCreated', {
          code: res.result.code,
          gems: res.result.gems + res.result.bonus_gems,
        }),
        [
          {
            text: t('common.ok'),
            onPress: () => router.replace('/my-orders'),
          },
        ],
      );
    } else if (res.error?.includes('pending_exists')) {
      appAlert(t('common.error'), t('store.pendingExists'));
    } else if (res.error?.includes('method_unavailable')) {
      appAlert(t('common.error'), t('store.methodUnavailable'));
    } else {
      appAlert(t('common.error'), res.error ?? t('common.error'));
    }
  };

  return (
    <Screen>
      <ScrollView showsVerticalScrollIndicator={false}>
      <View style={styles.titleRow}>
        <GlassIconChip name="card-outline" size={16} />
        <Text style={[styles.title, { marginVertical: 0 }]}>{t('store.manualPay')}</Text>
      </View>
        <Text style={{ color: colors.muted, lineHeight: 21, fontFamily: fonts.families.jakarta }}>
          {t('store.manualPayDesc')}
        </Text>

        <GlowCard style={{ marginTop: spacing.md }}>
          <Text style={{ color: colors.text, fontFamily: fonts.families.jakartaBold, fontSize: fonts.sizes.md }}>
            {gemsNum} 💎 = {price} {t('common.egp')}
          </Text>
          {bonus > 0 ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                marginTop: 4,
              }}>
              <GlassIconChip name="gift-outline" size={13} color={colors.gold} />
              <Text style={{ color: colors.gold, fontFamily: fonts.families.jakartaBold }}>
                +{bonus} {t('store.bonusNote', { pct: cash.bonusPct })}
              </Text>
            </View>
          ) : null}
        </GlowCard>

        {!available ? (
          <Text style={{ color: colors.danger, marginTop: spacing.lg, fontFamily: fonts.families.jakarta }}>
            {t('store.methodUnavailable')}
          </Text>
        ) : (
          <>
            <View style={styles.methodRow}>
              {(['vodafone', 'etisalat'] as const).map((m) => {
                const num = m === 'vodafone' ? cash.vodafone : cash.etisalat;
                return (
                  <TouchableOpacity
                    key={m}
                    disabled={!num}
                    onPress={() => setMethod(m)}
                    style={[
                      styles.methodBtn,
                      method === m && styles.methodActive,
                      !num && { opacity: 0.35 },
                    ]}>
                    <Text
                      style={{
                        color: method === m ? colors.onPrimary : colors.text,
                        fontFamily: fonts.families.jakartaBold,
                      }}>
                      {m === 'vodafone' ? '🔴' : '🟢'} {t(`store.${m}`)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.label}>{t('store.payTo')}</Text>
            <Text style={styles.number}>{number || '—'}</Text>
            <Text style={{ color: colors.muted, fontSize: fonts.sizes.sm, lineHeight: 20, fontFamily: fonts.families.jakarta }}>
              {t('store.paySteps')}
            </Text>

            <Text style={styles.label}>{t('store.senderPhone')}</Text>
            <TextInput
              style={styles.input}
              value={phone}
              onChangeText={setPhone}
              placeholder="01xxxxxxxxx"
              placeholderTextColor={colors.faint}
              keyboardType="phone-pad"
            />

            <Text style={styles.label}>{t('store.proof')}</Text>
            {proofUri ? (
              <Image source={{ uri: proofUri }} style={styles.proofImg} />
            ) : null}
            <NeonButton
              title={t('store.attachProof')}
              variant="ghost"
              onPress={pickProof}
            />
            <View style={{ height: spacing.md }} />
            <NeonButton
              title={t('store.submitOrder')}
              loading={busy}
              onPress={submit}
            />
          </>
        )}
        <View style={{ height: spacing.xxl }} />
      </ScrollView>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: fonts.sizes.xl,
    fontFamily: fonts.families.jakartaBold,
    marginVertical: spacing.md,
  },
  /** صف عنوان الصفحة: شريحة أيقونة زجاجية + العنوان */
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginVertical: spacing.md,
  },
  methodRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg },
  methodBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.stroke,
    backgroundColor: colors.card,
    borderRadius: radius.full,
    paddingVertical: 12,
    alignItems: 'center',
  },
  methodActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  label: {
    color: colors.text,
    fontFamily: fonts.families.jakartaBold,
    marginTop: spacing.lg,
    marginBottom: spacing.xs,
  },
  number: {
    color: colors.gold,
    fontSize: fonts.sizes.xxl,
    fontFamily: fonts.families.jakartaExtraBold,
    letterSpacing: 1,
  },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.families.jakarta,
  },
  proofImg: {
    width: '100%',
    height: 180,
    borderRadius: radius.md,
    marginBottom: spacing.sm,
  },
});
