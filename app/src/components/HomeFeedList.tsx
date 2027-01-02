// DARKLINK — قائمة الرئيسية الافتراضية (Virtualized) + Seen بالظهور.
//
// على الموبايل FlatList (مدمجة في React Native، بلا مكتبة جديدة):
// اللي بره الشاشة مبيترسمش، وonEndReached بيجيب الصفحة اللي بعدها
// من لقطة الجلسة، وviewability (≥50% ظاهر لمدة ≥ثانية) بيعلّم
// البوست Seen عند الخادم (كولداون 24 ساعة هناك).
//
// موضع التمرير: القائمة بتفضل مركّبة طول ما الـ pager مركّب
// (إصلاح رجوع التعليقات في _layout) ومفيش key بيتغيّر ولا إعادة
// تحميل عند التركيز — فالرجوع من التعليقات بيلاقي نفس الموضع.
// maintainVisibleContentPosition بيحافظ على الموضع لو بوستي
// المنشور تواً اتزق في الأول وأنا متمرّر لتحت.
//
// الويب: الصفحة نفسها بتسكرول (هيدر لاصق على الديسكتوب) فبنفضل على
// العرض العادي في تدفق المستند — والـ Seen على الويب مش متتبع هنا
// (الموبايل هو المرجع).
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  FlatList,
  Platform,
  View,
  type ListRenderItemInfo,
  type RefreshControlProps,
} from 'react-native';
import PostCard from './PostCard';
import { SkeletonPost } from './Skeleton';
import { RetryState } from './ui';
import i18n from '../i18n';
import {
  fetchPostMediaBatch,
  flushPostsSeen,
  queuePostsSeen,
  type PostMediaItem,
} from '../services/feed';
import type { Post } from '../lib/types';

/** ثابت على مستوى الوحدة: FlatList بيمنع تغيير viewabilityConfig
 *  بعد التركيب، فمينفعش يتعاد إنشاؤه مع كل رسم. */
const VIEWABILITY_CONFIG = {
  itemVisiblePercentThreshold: 50,
  minimumViewTime: 1000,
};

export interface HomeFeedListProps {
  /** الهيدر + شريط الستوري (بيترسموا فوق القائمة زي قبل كده) */
  header: React.ReactNode;
  posts: Post[];
  feedLoaded: boolean;
  feedBusy: boolean;
  /** آخر محاولة تحميل فشلت ومفيش بوستات معروضة — حالة خطأ
   *  صادقة بدل هياكل للأبد أو فراغ كاذب */
  feedError?: boolean;
  /** نص الفراغ المؤكد (اختياري — افتراضيًا نص التايم لاين العام) */
  emptyText?: string;
  /** إعادة محاولة من حالة الفراغ/الخطأ (تحديث الرئيسية كله) */
  onRetry?: () => void;
  currentUserId: string;
  isAdmin: boolean;
  onChanged: (p: Post) => void;
  onDeleted: (id: string) => void;
  onOpenComments: (p: Post) => void;
  onEndReached: () => void;
  onScrollY: (y: number) => void;
  refreshControl?: React.ReactElement<RefreshControlProps>;
  /**
   * حفظ موضع المرئي عند إزاحة بوست في الأول. بيتلغي مؤقتًا
   * أثناء تحديث دوسة الرئيسية: الاستبدال الكامل وانت طالع
   * فوق كان هيتثبّت على البوست المرئي القديم ويقاتل الطلوع.
   */
  maintainVisiblePosition?: boolean;
}

export interface HomeFeedListHandle {
  /** طلوع ناعم لقمة القائمة (دوسة أيقونة الرئيسية). */
  scrollToTop: () => void;
}

const HomeFeedList = forwardRef<HomeFeedListHandle, HomeFeedListProps>(
  function HomeFeedList(props, ref) {
    const {
      header,
      posts,
      feedLoaded,
      feedError = false,
      emptyText,
      onRetry,
      currentUserId,
      isAdmin,
      onChanged,
      onDeleted,
      onOpenComments,
      onEndReached,
      onScrollY,
      refreshControl,
      maintainVisiblePosition = true,
    } = props;

    const listRef = useRef<FlatList<Post>>(null);
    useImperativeHandle(
      ref,
      () => ({
        scrollToTop: () => {
          if (Platform.OS === 'web') {
            // الويب: الصفحة نفسها هي اللي بتسكرول
            if (typeof window !== 'undefined') {
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
            return;
          }
          listRef.current?.scrollToOffset({ offset: 0, animated: true });
        },
      }),
      [],
    );

  // Seen: ≥50% من البوست ظاهر لمدة ثانية كاملة على الأقل — التمرير
  // السريع مبيعلّمش، والمؤقت بيتلغي لو البوست خرج قبل الثانية
  // (سلوك minimumViewTime في FlatList نفسه). بوستاتي ما بتتعلّمش.
  const viewabilityConfig = VIEWABILITY_CONFIG;
  const onViewableItemsChanged = useCallback(
    ({
      viewableItems,
    }: {
      viewableItems: { isViewable: boolean; item: Post }[];
    }) => {
      const ids = viewableItems
        .filter((v) => v.isViewable && v.item && !v.item.is_mine)
        .map((v) => v.item.id);
      if (ids.length) queuePostsSeen(ids);
    },
    [],
  );
  // مغادرة الشاشة: ابعت أي Seen معلّق بدل ما يستنى المؤقت
  useEffect(() => () => void flushPostsSeen(), []);

  // وسائط متعددة بجلب مجمّع واحد لكل دفعة بوستات جديدة بدل
  // استعلام لكل بطاقة (N+1). الشغل مؤجل لما بعد التفاعلات
  // (سحبة تبويب/تمرير) والبطاقة بتعرض media_path المفرد لحد
  // ما الدفعة توصل، وبنفس إطار 4:5 فمفيش قفزة. الفشل بيتعاد
  // بعد مهلة قصيرة (بحد أقصى محاولتين لكل دفعة) بدل حلقة.
  const [mediaByPost, setMediaByPost] = useState<
    Map<string, PostMediaItem[]>
  >(() => new Map());
  const mediaRequestedRef = useRef<Set<string>>(new Set());
  const mediaFailuresRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    const missing = posts
      .map((p) => p.id)
      .filter((id) => !mediaRequestedRef.current.has(id));
    if (missing.length === 0) return;
    for (const id of missing) mediaRequestedRef.current.add(id);
    // بلا إلغاء عند تغيّر posts: الدفعة الجارية بتكمّل وتتطبق،
    // وإلا معرّفاتها تفضل «مطلوبة» والكاروسيل ما يوصلش أبدًا.
    // التأجيل القصير بعد استقرار الحركة (نفس فكرة deferFocusWork)
    setTimeout(() => {
      void fetchPostMediaBatch(missing)
        .then((batch) => {
          if (!mountedRef.current) return;
          mediaFailuresRef.current = 0;
          setMediaByPost((prev) => {
            const next = new Map(prev);
            for (const [id, list] of batch) next.set(id, list);
            return next;
          });
        })
        .catch(() => {
          if (!mountedRef.current) return;
          // فشل: الوسائط المعروضة تفضل، حرّر المعرّفات وأعد
          // المحاولة بعد مهلة (مرتين)
          for (const id of missing) mediaRequestedRef.current.delete(id);
          if (mediaFailuresRef.current < 2) {
            mediaFailuresRef.current += 1;
            setTimeout(() => {
              if (mountedRef.current) {
                setMediaByPost((prev) => new Map(prev));
              }
            }, 5000);
          }
        });
    }, 350);
  }, [posts, mediaByPost]);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<Post>) => (
      <PostCard
        post={item}
        currentUserId={currentUserId}
        isAdmin={isAdmin}
        onChanged={onChanged}
        onDeleted={onDeleted}
        onOpenComments={onOpenComments}
        initialMediaList={mediaByPost.get(item.id) ?? null}
      />
    ),
    [currentUserId, isAdmin, onChanged, onDeleted, onOpenComments, mediaByPost],
  );
  const keyExtractor = useCallback((p: Post) => p.id, []);

  // بلا هيكل في الذيل أثناء جلب الصفحة التالية: ظهوره واختفاؤه
  // كان بيغيّر ارتفاع المحتوى ويلمع تحت آخر بوست. الجلب بيحصل
  // بدري (onEndReachedThreshold) والصفحة بتلزق في مكانها بصمت.
  const footer = <View style={{ height: 96 }} />;

  // بلا بوستات معروضة: فشل = خطأ صادق + إعادة محاولة، فراغ
  // مؤكد بعد نجاح = نص الفراغ + إعادة محاولة، ولسه بيحمّل =
  // هياكل. بوستات معروضة (كاش/سابق) ما بتتغطاش بأي حالة.
  const emptyState =
    posts.length > 0 ? undefined : feedError ? (
      <RetryState
        icon="cloud-offline-outline"
        text={i18n.t('common.loadFailed')}
        onRetry={() => onRetry?.()}
      />
    ) : feedLoaded ? (
      <RetryState
        icon="newspaper-outline"
        text={emptyText ?? i18n.t('timeline.noPosts')}
        onRetry={() => onRetry?.()}
      />
    ) : (
      <>
        <SkeletonPost />
        <SkeletonPost />
      </>
    );

  if (Platform.OS === 'web') {
    return (
      <View>
        {header}
        {posts.length === 0 ? (
          emptyState
        ) : (
          posts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              currentUserId={currentUserId}
              isAdmin={isAdmin}
              onChanged={onChanged}
              onDeleted={onDeleted}
              onOpenComments={onOpenComments}
              initialMediaList={mediaByPost.get(post.id) ?? null}
            />
          ))
        )}
        {footer}
      </View>
    );
  }

  return (
    <FlatList
      ref={listRef}
      data={posts}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      ListHeaderComponent={<>{header}</>}
      ListEmptyComponent={emptyState}
      ListFooterComponent={footer}
      refreshControl={refreshControl}
      onEndReached={onEndReached}
      onEndReachedThreshold={1.2}
      viewabilityConfig={viewabilityConfig}
      onViewableItemsChanged={onViewableItemsChanged}
      // إزاحة بوست في الأول (المنشور تواً) ما تزحزحش موضعي —
      // إلا أثناء تحديث دوسة الرئيسية (الطلوع فوق مقصود)
      maintainVisibleContentPosition={
        maintainVisiblePosition
          ? { minIndexForVisible: 0 }
          : undefined
      }
      // دفعات رسم صغيرة: بوست بصورة 4:5 طويل، فـ4 أوليًا و3 كل
      // دفعة بيملوا الشاشة وزيادة من غير ما فريم واحد يرسم
      // ست بطاقات تقيلة. نافذة 5 (شاشتين حوالين المرئي) وبلا
      // removeClippedSubviews (بيعمل مشاكل مع الفيديو على أندرويد)
      initialNumToRender={4}
      maxToRenderPerBatch={4}
      updateCellsBatchingPeriod={16}
      windowSize={7}
      removeClippedSubviews={false}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      // فيزياء النظام الناتيف زي ما هي: بلا decelerationRate
      // مخصص — أي تباطؤ مفروض كان بيغيّر إحساس النزول/الصعود
      // عن باقي التطبيق ويبان كقفزة عند رفع الصباع.
      // throttle 16 = كل فريم، لازم لسلاسة إخفاء الشريط
      // وNova، والمعالج خفيف (refs وعتبات بس).
      scrollEventThrottle={16}
      onScroll={(e) => onScrollY(e.nativeEvent.contentOffset.y)}
    />
  );
  },
);

export default HomeFeedList;
