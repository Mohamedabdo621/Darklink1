import React, { useCallback, useEffect, useState, useMemo } from 'react';
import { FlatList, Image, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Sparkles } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { appAlert } from '../lib/dialog';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Screen } from '../components/ui';
import GiftAnimation from '../components/GiftAnimation';
import { useAuth } from '../contexts/AuthContext';
import { giftEmoji, giftImage } from '../lib/giftAssets';
import type { Gift } from '../lib/types';
import { fetchGiftsCatalog, fetchWallet, sendGift } from '../services/wallet';
import { fonts, radius, spacing } from '../theme';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
export default function GiftPicker() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const { profile: me } = useAuth();
  const [gifts, setGifts] = useState<Gift[]>([]);
  const [balance, setBalance] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sentGift, setSentGift] = useState<Gift | null>(null);

  const load = useCallback(async () => {
    if (!me) return;
    const [g, w] = await Promise.all([fetchGiftsCatalog(), fetchWallet(me.id)]);
    setGifts(
      g.filter(
        (x) =>
          !x.seasonal ||
          !x.available_until ||
          new Date(x.available_until).getTime() > Date.now(),
      ),
    );
    if (w) setBalance(w.balance);
  }, [me]);

  useEffect(() => {
    // تحميل الكتالوج والرصيد عند الفتح (نمط جلب بيانات قياسي)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  if (!me || !userId) return <Screen>{null}</Screen>;

  const pick = (gift: Gift) => {
    appAlert(
      t('giftPicker.title'),
      t('giftPicker.confirmSend', {
        gift: t(`gifts.${gift.name_key}`),
        price: gift.price_gems,
      }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.send'),
          onPress: async () => {
            setBusyId(gift.id);
            const res = await sendGift(userId, gift.id);
            setBusyId(null);
            if (res.ok) {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              if (res.balance !== undefined) setBalance(res.balance);
              setSentGift(gift);
            } else if (res.error === 'insufficient') {
              appAlert(t('common.error'), t('giftPicker.insufficient'), [
                { text: t('common.cancel'), style: 'cancel' },
                { text: t('wallet.buyGems'), onPress: () => router.push('/store') },
              ]);
            } else if (res.error === 'blocked') {
              appAlert(t('common.error'), t('giftPicker.blocked'));
            } else {
              appAlert(t('common.error'), t('common.error'));
            }
          },
        },
      ],
    );
  };

  if (sentGift) {
    return (
      <Screen>
        <GiftAnimation
          visible
          giftNameKey={sentGift.name_key}
          giftLabel={t(`gifts.${sentGift.name_key}`)}
          title={t('giftPicker.sent')}
          onClose={() => router.back()}
        />
      </Screen>
    );
  }

  return (
    <Screen>
      <Text style={styles.title}>{t('giftPicker.title')}</Text>
      <Text style={{ color: colors.muted, marginBottom: spacing.md, fontFamily: fonts.families.jakarta }}>
        {t('giftPicker.yourBalance', { balance })}
      </Text>
      <FlatList
        data={gifts}
        keyExtractor={(g) => g.id}
        numColumns={3}
        columnWrapperStyle={{ gap: spacing.md }}
        contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.xl }}
        renderItem={({ item }) => {
          const affordable = balance >= item.price_gems;
          return (
            <TouchableOpacity
              style={[styles.item, !affordable && { opacity: 0.45 }]}
              disabled={busyId !== null}
              onPress={() => pick(item)}>
              {giftImage(item.asset) ? (
                <Image source={giftImage(item.asset)} style={styles.img} />
              ) : giftEmoji(item.asset) ? (
                <Text style={{ fontSize: 44 }}>{giftEmoji(item.asset)}</Text>
              ) : null}
              <Text style={{ color: colors.text, fontSize: fonts.sizes.xs, fontFamily: fonts.families.jakarta }}>
                {t(`gifts.${item.name_key}`)}
              </Text>
              {item.seasonal ? (
                <View style={styles.seasonalTag}>
                  <Sparkles size={10} color="#121219" />
                  <Text style={styles.seasonalText}>
                    {t('giftPicker.seasonal')}
                  </Text>
                </View>
              ) : null}
              <Text style={{ color: colors.primaryBright, fontSize: fonts.sizes.xs, fontFamily: fonts.families.jakartaBold }}>
                {busyId === item.id ? '...' : `${item.price_gems} 💎`}
              </Text>
            </TouchableOpacity>
          );
        }}
      />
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
  item: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.lg,
    padding: spacing.sm,
  },
  img: { width: 64, height: 64, borderRadius: radius.md },
  /** شارة موسمية صغيرة — سطح ليموني Vibely بنص غامق (تاج صغير فقط،
   *  مش لون أساسي؛ في الكلاسيك الليموني بيتحوّل لميرمية مطفية) */
  seasonalTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: colors.lime,
    borderRadius: radius.full,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  seasonalText: {
    color: '#121219',
    fontSize: 10,
    fontFamily: fonts.families.interSemiBold,
  },
});
