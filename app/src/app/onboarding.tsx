import React, { useCallback, useRef, useState, useMemo } from 'react';
import {
  Dimensions,
  FlatList,
  I18nManager,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Logo, NeonButton, Screen } from '../components/ui';
import { setLanguage } from '../i18n';
import type { Language } from '../lib/types';
import { useIsDesktopWeb } from '../lib/useWebLayout';
import { fonts, radius, spacing } from '../theme';
import { ONBOARDING_KEY } from './index';

import { useTheme } from '../contexts/ThemeContext';
import type { ThemeColors } from '../theme';
const { width } = Dimensions.get('window');

/** الشريحة تتعتبر ظاهرة لما نصها على الأقل يبان */
const VIEWABILITY_CONFIG = { viewAreaCoveragePercentThreshold: 50 };

export default function Onboarding() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { t, i18n } = useTranslation();
  // بيتنده دايمًا (مش جوه شرط) — على الموبايل بيرجع false.
  const isDesktopWeb = useIsDesktopWeb();
  const [page, setPage] = useState(0);
  const listRef = useRef<FlatList>(null);
  // مرجع فوري للشريحة الظاهرة — next() بيقراه بدل state (الـ state
  // ممكن يبقى قديم لما المستخدم يدوس بسرعة أو السكرول ميلحقش).
  const pageRef = useRef(0);
  // تتبّع الشريحة الظاهرة فعليًا (مش حساب من contentOffset):
  // onMomentumScrollEnd كان بيحسب الصفحة من contentOffset.x / width
  // بينما الشرائح كانت width-32، فالصفحة كانت بتتزامن غلط والزرار
  // كان بيعيد استهداف نفس الشريحة — والضغط على "متابعة" بيلف ويرجع.
  // useCallback (مش ref) عشان FlatList بياخدها كـ prop من غير ما
  // نقرا ref أثناء الـ render.
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: { index?: number | null }[] }) => {
      const idx = viewableItems[0]?.index;
      if (idx != null) {
        pageRef.current = idx;
        setPage(idx);
      }
    },
    [],
  );

  const slides: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; body: string }[] = [
    { icon: 'moon-outline', title: t('onboarding.slide1Title'), body: t('onboarding.slide1Body') },
    { icon: 'chatbubbles-outline', title: t('onboarding.slide3Title'), body: t('onboarding.slide3Body') },
    { icon: 'people-outline', title: t('onboarding.slide4Title'), body: t('onboarding.slide4Body') },
    { icon: 'shield-checkmark-outline', title: t('onboarding.slide5Title'), body: t('onboarding.slide5Body') },
  ];

  const pickLanguage = async (lang: Language) => {
    await setLanguage(lang);
  };

  const finish = async () => {
    await AsyncStorage.setItem(ONBOARDING_KEY, '1');
    router.replace('/(auth)/login');
  };

  const next = () => {
    // حارس الشريحة الأخيرة: مهما كانت حالة الصفحة، الزرار على آخر
    // شريحة لازم يخلّص على تسجيل الدخول — مش يلف ويرجع للأولى.
    if (pageRef.current >= slides.length - 1) {
      void finish();
      return;
    }
    // On web, programmatic scrolling does not reliably fire
    // onMomentumScrollEnd, so update the page state directly —
    // otherwise the button appears dead and every tap re-targets
    // the same slide.
    const nextPage = pageRef.current + 1;
    pageRef.current = nextPage;
    setPage(nextPage);
    try {
      listRef.current?.scrollToIndex({ index: nextPage, animated: true });
    } catch {
      // احتياطي لو التخطيط لسه متقاسش — نفس الهدف بالإزاحة المباشرة
      listRef.current?.scrollToOffset({ offset: nextPage * width, animated: true });
    }
  };

  // على الويب: هيرو بعرض كامل — على الديسكتوب عمودين (نص + زر + لغة
  // في ناحية، لوحة عرض بصرية في الناحية التانية)، كروت المميزات في
  // صف مفرود على عرض الصفحة، وبانر البرومو بعرض كامل؛ وعلى موبايل
  // الويب بيفضل التدفق المكدّس بعمود واحد. نفس finish() ونفس اللغة.
  if (Platform.OS === 'web') {
    const features: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; body: string }[] = [
      { icon: 'chatbubbles-outline', title: t('onboarding.slide3Title'), body: t('onboarding.slide3Body') },
    ];
    return (
      <ScrollView style={styles.webHero} contentContainerStyle={styles.webHeroContent}>
        <View style={[styles.webContainer, isDesktopWeb && styles.webContainerDesktop]}>
          <View style={[styles.webHeroGrid, !isDesktopWeb && styles.webHeroGridStacked]}>
            <View style={[styles.webHeroText, !isDesktopWeb && styles.webHeroTextCentered]}>
              <Logo size={isDesktopWeb ? 46 : 40} />
              <Text style={[styles.webHeroTitle, isDesktopWeb && styles.webHeroTitleDesktop]}>
                {t('web.heroTitle')}
              </Text>
              <Text style={[styles.webHeroSubtitle, isDesktopWeb && styles.webHeroSubtitleDesktop]}>
                {t('web.heroSubtitle')}
              </Text>
              <View style={[styles.langRow, { width: '100%', maxWidth: 420 }]}>
                <Text style={{ color: colors.muted }}>{t('onboarding.chooseLanguage')}</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {(['ar', 'en'] as Language[]).map((l) => (
                    <TouchableOpacity
                      key={l}
                      onPress={() => pickLanguage(l)}
                      style={[
                        styles.langChip,
                        i18n.language === l && { borderColor: colors.accent, backgroundColor: colors.card },
                      ]}>
                      <Text style={{ color: colors.text, fontWeight: '700' }}>
                        {l === 'ar' ? 'العربية' : 'English'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View style={styles.webCta}>
                <NeonButton title={t('onboarding.getStarted')} onPress={finish} />
                {/* البند 90: تخطي على الويب برضه — رابط نصي تحت الزر */}
                <TouchableOpacity
                  onPress={() => void finish()}
                  hitSlop={8}
                  style={styles.skipBtn}>
                  <Text style={styles.skipText}>{t('onboarding.skip')}</Text>
                </TouchableOpacity>
              </View>
            </View>
            {isDesktopWeb ? (
              <View style={styles.webHeroVisual}>
                <Logo size={64} />
                <Text style={styles.webHeroVisualTag}>{t('common.tagline')}</Text>
                <View style={styles.webHeroChips}>
                  <View style={styles.webHeroChip}>
                    <Ionicons name="chatbubbles-outline" size={16} color={colors.primaryBright} />
                    <Text style={styles.webHeroChipText}>{t('tabs.chats')}</Text>
                  </View>
                </View>
              </View>
            ) : null}
          </View>
          <View style={styles.webFeatures}>
            {features.map((f) => (
              <View
                key={f.title}
                style={[styles.webFeatureCard, isDesktopWeb && styles.webFeatureCardDesktop]}>
                <Ionicons name={f.icon} size={28} color={colors.primaryBright} />
                <Text style={styles.webFeatureTitle}>{f.title}</Text>
                <Text style={styles.webFeatureBody}>{f.body}</Text>
              </View>
            ))}
          </View>
          <View style={[styles.webFooter, !isDesktopWeb && styles.webFooterStacked]}>
            <Text style={styles.webFooterText}>© 2026 DARKLINK</Text>
            <View style={styles.webFooterLinks}>
              <TouchableOpacity onPress={() => router.push('/legal')}>
                <Text style={styles.webFooterLink}>{t('web.privacy')}</Text>
              </TouchableOpacity>
              <Text style={{ color: colors.faint }}>·</Text>
              <TouchableOpacity onPress={() => router.push('/legal')}>
                <Text style={styles.webFooterLink}>{t('web.terms')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </ScrollView>
    );
  }

  return (
    <Screen>
      {/* البند 90: زر «تخطي» في الزاوية العلوية — الشرائح الأربع
          مش مفروضة؛ الدوسة بتستدعي finish() الموجودة أصلاً */}
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
        <TouchableOpacity
          onPress={() => void finish()}
          hitSlop={8}
          style={styles.skipBtn}>
          <Text style={styles.skipText}>{t('onboarding.skip')}</Text>
        </TouchableOpacity>
      </View>
      <View style={{ alignItems: 'center', marginTop: spacing.xl }}>
        <Logo size={34} />
        <Text style={styles.tagline}>{t('common.tagline')}</Text>
      </View>

      <View style={styles.langRow}>
        <Text style={{ color: colors.muted }}>{t('onboarding.chooseLanguage')}</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['ar', 'en'] as Language[]).map((l) => (
            <TouchableOpacity
              key={l}
              onPress={() => pickLanguage(l)}
              style={[
                styles.langChip,
                i18n.language === l && { borderColor: colors.accent, backgroundColor: colors.card },
              ]}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>
                {l === 'ar' ? 'العربية' : 'English'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <FlatList
        ref={listRef}
        data={slides}
        horizontal
        pagingEnabled
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        // بعرض الشاشة الكامل: Screen بتحط paddingHorizontal (16)
        // على الحاوية، فمن غير الهامش السالب ده كان عرض القايمة
        // windowWidth - 32 بينما الشرائح بعرض windowWidth —
        // pagingEnabled بيثبّت على عرض القايمة، فكل صفحة كانت
        // بتنزلق 32px والشرائح المجاورة بتظهر/تتداخل في نص السحبة.
        // الهامش السالب بيلغي الـ padding فعرض القايمة = عرض
        // الشريحة = عرض النافذة بالظبط.
        style={{ marginHorizontal: -spacing.lg }}
        keyExtractor={(_, i) => String(i)}
        // الشرائح بعرض الشاشة الكامل (مش width-32): pagingEnabled
        // بيثبّت على عرض الحاوية، فشرائح أضيق كانت بتنزلق 32px مع
        // كل صفحة وتتداخل — وده سبب عدم المحاذاة/التداخل.
        getItemLayout={(_, index) => ({
          length: width,
          offset: width * index,
          index,
        })}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={VIEWABILITY_CONFIG}
        renderItem={({ item }) => (
          <View style={[styles.slide, { width }]}>
            <View style={styles.slideIconWrap}>
              <Ionicons name={item.icon} size={64} color={colors.primaryBright} />
            </View>
            <Text style={styles.slideTitle}>{item.title}</Text>
            <Text style={styles.slideBody}>{item.body}</Text>
          </View>
        )}
      />

      <View style={styles.dots}>
        {slides.map((_, i) => (
          <View
            key={i}
            style={[styles.dot, i === page && { backgroundColor: colors.accent, width: 22 }]}
          />
        ))}
      </View>

      <View style={{ marginBottom: spacing.xl }}>
        <NeonButton
          title={page === slides.length - 1 ? t('onboarding.getStarted') : t('common.continue')}
          onPress={next}
        />
      </View>
    </Screen>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  tagline: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    marginTop: spacing.sm,
    textAlign: 'center',
  },
  langRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xl,
  },
  langChip: {
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
    /* البند 89: حد 1px عشان اللغة المختارة تبان فعلاً — من غيره
       borderColor المحدد عند الاختيار مكانش بيعمل حاجة */
    borderWidth: 1,
    borderColor: 'transparent',
  },
  /** البند 90: زر تخطي نصي بهدف لمس كامل */
  skipBtn: {
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipText: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
  },
  slide: { alignItems: 'center', justifyContent: 'center', gap: spacing.md, paddingHorizontal: spacing.lg },
  /** دايرة زجاجية كبيرة لأيقونة الشريحة */
  slideIconWrap: {
    width: 124,
    height: 124,
    borderRadius: 62,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  slideTitle: {
    color: colors.text,
    fontSize: fonts.sizes.xxl,
    fontWeight: fonts.weights.black,
    textAlign: 'center',
  },
  slideBody: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    textAlign: 'center',
    lineHeight: 24,
  },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginBottom: spacing.lg },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.stroke },
  /** نسخة الويب: هيرو بعرض كامل (بدل الكاروسيل وبدل العمود المتمركز) */
  webHero: { flex: 1, backgroundColor: colors.bg },
  webHeroContent: {
    flexGrow: 1,
    justifyContent: 'flex-start',
  },
  /** حاوية الديسكتوب: عرض أقصى 1200px متمركزة — المحتوى مفرود عليها */
  webContainer: {
    width: '100%',
    maxWidth: 1200,
    alignSelf: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xxl,
    gap: spacing.xl,
  },
  webContainerDesktop: {
    paddingHorizontal: spacing.xxl,
    paddingVertical: 48,
    gap: spacing.xxl,
  },
  /** شبكة الهيرو: عمودين على الديسكتوب (نص + لوحة بصرية) */
  webHeroGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 56,
  },
  webHeroGridStacked: {
    flexDirection: 'column',
    alignItems: 'center',
    gap: spacing.lg,
  },
  webHeroText: {
    flex: 1,
    gap: spacing.lg,
    alignItems: 'flex-start',
  },
  webHeroTextCentered: { alignItems: 'center' },
  webHeroTitle: {
    color: colors.text,
    fontSize: 32,
    fontWeight: fonts.weights.black,
    textAlign: 'center',
    lineHeight: 40,
  },
  webHeroTitleDesktop: {
    fontSize: 44,
    lineHeight: 54,
    textAlign: I18nManager.isRTL ? 'right' : 'left',
  },
  webHeroSubtitle: {
    color: colors.muted,
    fontSize: fonts.sizes.lg,
    textAlign: 'center',
    lineHeight: 26,
    maxWidth: 560,
  },
  webHeroSubtitleDesktop: {
    fontSize: 18,
    lineHeight: 28,
    maxWidth: 520,
    textAlign: I18nManager.isRTL ? 'right' : 'left',
  },
  /** اللوحة البصرية في عمود الهيرو التاني (ديسكتوب بس) */
  webHeroVisual: {
    flex: 1,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.xxl,
  },
  webHeroVisualTag: {
    color: colors.muted,
    fontSize: fonts.sizes.md,
    textAlign: 'center',
    lineHeight: 22,
  },
  webHeroChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  webHeroChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  webHeroChipText: {
    color: colors.text,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
  },
  webFeatures: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: spacing.md,
    width: '100%',
  },
  webFeatureCard: {
    flexGrow: 1,
    flexBasis: 220,
    maxWidth: 260,
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  /** على الديسكتوب الكروت بتتفرد بالتساوي على عرض الصفحة كله */
  webFeatureCardDesktop: {
    flexBasis: 0,
    maxWidth: '100%',
  },
  webFeatureTitle: {
    color: colors.text,
    fontSize: fonts.sizes.md,
    fontWeight: fonts.weights.bold,
    textAlign: 'center',
  },
  webFeatureBody: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    textAlign: 'center',
    lineHeight: 21,
  },
  webCta: { width: '100%', maxWidth: 320 },
  /** تذييل صغير بيقفل الصفحة من تحت */
  webFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: colors.stroke,
    paddingTop: spacing.lg,
  },
  webFooterStacked: {
    flexDirection: 'column',
    gap: spacing.sm,
  },
  webFooterText: {
    color: colors.faint,
    fontSize: fonts.sizes.sm,
  },
  webFooterLinks: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  webFooterLink: {
    color: colors.muted,
    fontSize: fonts.sizes.sm,
    fontWeight: fonts.weights.bold,
  },
});
