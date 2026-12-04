import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  FlatList,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { GlowCard, Screen } from '../../components/ui';
import { Skeleton, SkeletonChatRow } from '../../components/Skeleton';
import { GlassIconChip, type GlassIconName } from '../../components/GlassIconButton';
import { useWebWindowScrollEndReached } from '../../components/WebPageScroll';
import { useAuth } from '../../contexts/AuthContext';
import { appAlert } from '../../lib/dialog';
import type { Transaction } from '../../lib/types';
import { redeemPromo } from '../../services/economy';
import { fetchTransactions, fetchWallet } from '../../services/wallet';
import {
  TAB_CACHE_TTL_MS,
  isCacheFresh,
  readTabCache,
  writeTabCache,
} from '../../lib/tabCache';
import { REFRESH_TIMEOUT_MS, withTimeout } from '../../lib/withTimeout';
import { fonts, radius, spacing } from '../../theme';

import { useTheme } from '../../contexts/ThemeContext';
import type { ThemeColors } from '../../theme';
/** أيقونة كل نوع معاملة — VIP بيضل 👑 حسب قواعد الأيقونات */
const TX_ICON: Record<Exclude<Transaction['type'], 'vip'>, GlassIconName> = {
  purchase: 'diamond-outline',
  gift_sent: 'gift-outline',
  gift_received: 'gift-outline',
  bonus: 'star-outline',
  refund: 'return-up-back-outline',
  transfer_sent: 'paper-plane-outline',
  transfer_received: 'download-outline',
};

const TX_KEY: Record<Transaction['type'], string> = {
  purchase: 'wallet.txPurchase',
  gift_sent: 'wallet.txGiftSent',
  gift_received: 'wallet.txGiftReceived',
  bonus: 'wallet.txBonus',
  refund: 'wallet.txRefund',
  vip: 'wallet.txVip',
  transfer_sent: 'wallet.txTransferSent',
  transfer_received: 'wallet.txTransferReceived',
};

/** صف معاملة واحد — مكون مستقل عشان يترسم في الـ FlatList (موبايل)
 *  وفي قايمة الـ View العادية (ويب) من غير تكرار الـ JSX. */
function TxRow({ item }: { item: Transaction }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  return (
    <View style={styles.txRow}>
      {item.type === 'vip' ? (
        <View style={styles.txIconWrap}>
          <Text style={{ fontSize: 18 }}>👑</Text>
        </View>
      ) : (
        <GlassIconChip name={TX_ICON[item.type]} size={18} />
      )}
      {/* minWidth:0 + numberOfLines عشان التاريخ ميتقصّش من اليمين:
          النص الطويل كان بيطلع برّه حدود الصف وبيتقص. */}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: colors.text, fontSize: fonts.sizes.md, fontFamily: fonts.families.jakarta }} numberOfLines={1}>
          {t(TX_KEY[item.type])}
        </Text>
        <Text
          style={{ color: colors.faint, fontSize: fonts.sizes.xs, fontFamily: fonts.families.inter }}
          numberOfLines={1}
          ellipsizeMode="tail">
          {new Date(item.created_at).toLocaleString(undefined, {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })}
          {item.status === 'sandbox_verified' ? ` • ${t('wallet.sandboxBadge')}` : ''}
        </Text>
      </View>
      <Text
        style={{
          color: item.amount >= 0 ? colors.success : colors.danger,
          fontFamily: fonts.families.jakartaBold,
          fontSize: fonts.sizes.md,
          flexShrink: 0,
        }}>
        {item.amount >= 0 ? '+' : ''}
        {item.amount} 💎
      </Text>
    </View>
  );
}

export default function WalletTab() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t } = useTranslation();
  const { profile: me } = useAuth();
  /** الرصيد null لحد ما يتحمل — 0 قبل التحميل كانت بتتعرض كرصيد حقيقي */
  const [balance, setBalance] = useState<number | null>(null);
  const [txs, setTxs] = useState<Transaction[]>([]);
  const [page, setPage] = useState(0);
  const [ended, setEnded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [firstLoaded, setFirstLoaded] = useState(false);
  /** كاش أولي (الرصيد + أول صفحة معاملات) + خنق 60 ثانية — نفس نمط
   *  home. الترقيم (صفحات تانية) مبيتخنقش لأنه طلب صريح من المستخدم. */
  const lastLoadRef = useRef(0);
  const loadingRef = useRef(false);
  const networkLoadedRef = useRef(false);
  const cacheKey = me ? `tabcache:wallet:${me.id}` : null;

  type WalletCache = { balance: number | null; txs: Transaction[] };

  // استرجاع الكاش: الرصيد والمعاملات المحفوظة بيظهروا فورًا.
  useEffect(() => {
    if (!me || !cacheKey) return;
    let live = true;
    readTabCache<WalletCache>(cacheKey).then((c) => {
      if (!live || !c || networkLoadedRef.current) return;
      setBalance(c.data.balance);
      setTxs(c.data.txs);
      setPage(0);
      setEnded(c.data.txs.length < 30);
      lastLoadRef.current = c.savedAt;
      setFirstLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [me, cacheKey]);

  const load = useCallback(
    async (p: number, replace: boolean, force = false) => {
      if (!me) return;
      const isInitial = p === 0 && replace;
      if (isInitial) {
        if (loadingRef.current) return;
        if (!force && isCacheFresh(lastLoadRef.current, TAB_CACHE_TTL_MS)) return;
        loadingRef.current = true;
      }
      try {
      const [w, rows] = await Promise.all([
        fetchWallet(me.id),
        fetchTransactions(me.id, p),
      ]);
      if (w) setBalance(w.balance);
      setEnded(rows.length < 30);
      setTxs((prev) => (replace ? rows : [...prev, ...rows]));
      setPage(p);
      setFirstLoaded(true);
      if (isInitial) {
        lastLoadRef.current = Date.now();
        networkLoadedRef.current = true;
        if (cacheKey) {
          await writeTabCache(cacheKey, {
            balance: w?.balance ?? null,
            txs: rows,
          });
        }
      }
      } finally {
        if (isInitial) loadingRef.current = false;
      }
    },
    [me, cacheKey],
  );

  useFocusEffect(
    useCallback(() => {
      load(0, true);
    }, [load]),
  );

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      // مهلة قصوى: السهم ميفضلش معلق لو طلب شبكة وقف
      await withTimeout(load(0, true, true), REFRESH_TIMEOUT_MS, 'refresh');
    } catch {
      // المهلة خلصت أو التحميل فشل — السهم يتطفى في finally
    } finally {
      setRefreshing(false);
    }
  };

  const [promoCode, setPromoCode] = useState('');
  const [promoBusy, setPromoBusy] = useState(false);
  const onRedeem = async () => {
    if (!promoCode.trim() || promoBusy) return;
    setPromoBusy(true);
    const res = await redeemPromo(promoCode);
    setPromoBusy(false);
    if (res.ok) {
      setPromoCode('');
      appAlert(
        res.kind === 'gems'
          ? t('wallet.promoGems', { value: res.value })
          : t('wallet.promoVip', { value: res.value }),
      );
      load(0, true, true);
    } else {
      appAlert(t('common.error'), t(`wallet.promoErr_${res.reason ?? 'invalid'}`));
    }
  };

  // تحميل لا نهائي على سكرول الصفحة — ويب بس (بديل onEndReached بتاع
  // الـ FlatList). على الموبايل مفيش أي تغيير.
  useWebWindowScrollEndReached(
    useCallback(() => {
      if (ended) return;
      load(page + 1, false);
    }, [ended, page, load]),
    Platform.OS === 'web',
  );

  // المحفظة بقت شاشة مستقلة (بتتفتح من البروفايل) مش تبويب —
  // فمفيش سحب بين التبويبات هنا.
  return (
      <Screen>
      <Text style={styles.title}>{t('wallet.title')}</Text>

      <GlowCard style={styles.balanceCard}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <GlassIconChip name="diamond-outline" size={14} />
          <Text style={{ color: colors.muted, fontFamily: fonts.families.jakarta }}>{t('wallet.balance')}</Text>
        </View>
        {balance === null ? (
          <Skeleton width="45%" height={34} borderRadius={8} style={{ marginTop: 8 }} />
        ) : (
          <Text style={styles.balance}>
            {balance}{' '}
            <Text style={{ fontSize: fonts.sizes.md, color: colors.primaryBright }}>
              {t('common.gems')}
            </Text>
          </Text>
        )}
        <View style={{ flexDirection: 'row', gap: spacing.md, marginTop: spacing.md }}>
          <TouchableOpacity style={styles.actionBtn} onPress={() => router.push('/store')}>
            <View style={styles.btnContent}>
              <GlassIconChip name="cart-outline" size={14} color={colors.onPrimary} />
              <Text style={styles.actionText}>{t('wallet.buyGems')}</Text>
            </View>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.actionBtn}
            onPress={() => router.push('/gifts-history')}>
            <View style={styles.btnContent}>
              <GlassIconChip name="gift-outline" size={14} color={colors.onPrimary} />
              <Text style={styles.actionText}>{t('wallet.giftsHistory')}</Text>
            </View>
          </TouchableOpacity>
        </View>
        <TouchableOpacity
          style={[styles.actionBtn, { marginTop: spacing.md, backgroundColor: colors.card }]}
          onPress={() => router.push('/my-orders')}>
          <View style={styles.btnContent}>
            <GlassIconChip name="receipt-outline" size={14} color={colors.white} />
            <Text style={[styles.actionText, { color: colors.white }]}>{t('wallet.myOrders')}</Text>
          </View>
        </TouchableOpacity>
      </GlowCard>

      <View style={styles.promoRow}>
        <TextInput
          style={styles.promoInput}
          value={promoCode}
          onChangeText={setPromoCode}
          placeholder={t('wallet.promoPlaceholder')}
          placeholderTextColor={colors.faint}
          autoCapitalize="characters"
        />
        <TouchableOpacity style={styles.promoBtn} onPress={onRedeem}>
          <View style={styles.btnContent}>
            <GlassIconChip name="ticket-outline" size={14} />
            <Text style={styles.actionText}>
              {promoBusy ? '...' : t('wallet.promoRedeem')}
            </Text>
          </View>
        </TouchableOpacity>
      </View>

      <Text style={styles.section}>{t('wallet.history')}</Text>
      {!firstLoaded ? (
        <View style={{ gap: 4, paddingBottom: Platform.OS === 'web' ? 86 : 0 }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <SkeletonChatRow key={i} />
          ))}
        </View>
      ) : Platform.OS === 'web' ? (
        <View style={{ paddingBottom: 86 }}>
          {txs.map((tx) => (
            <TxRow key={tx.id} item={tx} />
          ))}
          {txs.length === 0 ? (
            <Text style={styles.empty}>{t('wallet.noTransactions')}</Text>
          ) : null}
        </View>
      ) : (
      <FlatList
        data={txs}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 0 }}
        keyExtractor={(tx) => tx.id}
        refreshing={refreshing}
        onRefresh={onRefresh}
        onEndReached={() => {
          if (!ended) load(page + 1, false);
        }}
        onEndReachedThreshold={0.4}
        ListEmptyComponent={() => (
          <Text style={styles.empty}>{t('wallet.noTransactions')}</Text>
        )}
        renderItem={({ item }) => <TxRow item={item} />}
      />
      )}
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
  balanceCard: { marginBottom: spacing.lg },
  balance: {
    color: colors.text,
    fontSize: fonts.sizes.hero,
    fontFamily: fonts.families.jakartaExtraBold,
    marginTop: 4,
  },
  actionBtn: {
    flex: 1,
    backgroundColor: colors.primary,
    borderRadius: radius.full,
    paddingVertical: 10,
    alignItems: 'center',
  },
  actionText: { color: colors.onPrimary, fontFamily: fonts.families.jakartaBold, fontSize: fonts.sizes.sm },
  /** صف محتوى الزر: أيقونة + نص */
  btnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  /** حاوية أيقونة معاملة VIP (👑 بيضل إيموجي حسب قواعد الأيقونات) */
  txIconWrap: {
    width: 30,
    height: 30,
    borderRadius: radius.sm,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: {
    color: colors.text,
    fontSize: fonts.sizes.lg,
    fontFamily: fonts.families.jakartaBold,
    marginBottom: spacing.sm,
  },
  promoRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.lg,
  },
  promoInput: {
    flex: 1,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontFamily: fonts.families.jakarta,
  },
  promoBtn: {
    backgroundColor: colors.surfaceLight,
    borderWidth: 1,
    borderColor: colors.stroke,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: {
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.lg,
    fontFamily: fonts.families.jakarta,
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.stroke,
  },
});
