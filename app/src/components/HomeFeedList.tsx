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
import React, { useCallback, useEffect } from 'react';
import {
  FlatList,
  Platform,
  View,
  type ListRenderItemInfo,
  type RefreshControlProps,
} from 'react-native';
import PostCard from './PostCard';
import { SkeletonPost } from './Skeleton';
import { flushPostsSeen, queuePostsSeen } from '../services/feed';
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
  currentUserId: string;
  isAdmin: boolean;
  onChanged: (p: Post) => void;
  onDeleted: (id: string) => void;
  onOpenComments: (p: Post) => void;
  onEndReached: () => void;
  onScrollY: (y: number) => void;
  refreshControl?: React.ReactElement<RefreshControlProps>;
}

export default function HomeFeedList(props: HomeFeedListProps) {
  const {
    header,
    posts,
    feedLoaded,
    feedBusy,
    currentUserId,
    isAdmin,
    onChanged,
    onDeleted,
    onOpenComments,
    onEndReached,
    onScrollY,
    refreshControl,
  } = props;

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

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<Post>) => (
      <PostCard
        post={item}
        currentUserId={currentUserId}
        isAdmin={isAdmin}
        onChanged={onChanged}
        onDeleted={onDeleted}
        onOpenComments={onOpenComments}
      />
    ),
    [currentUserId, isAdmin, onChanged, onDeleted, onOpenComments],
  );
  const keyExtractor = useCallback((p: Post) => p.id, []);

  const footer = (
    <>
      {feedBusy && feedLoaded ? <SkeletonPost /> : null}
      {/* مساحة سفلية: الشريط عايم فوق المحتوى */}
      <View style={{ height: 96 }} />
    </>
  );

  if (Platform.OS === 'web') {
    return (
      <View>
        {header}
        {!feedLoaded ? (
          <>
            <SkeletonPost />
            <SkeletonPost />
          </>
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
            />
          ))
        )}
        {footer}
      </View>
    );
  }

  return (
    <FlatList
      data={feedLoaded ? posts : []}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      ListHeaderComponent={<>{header}</>}
      ListEmptyComponent={
        !feedLoaded ? (
          <>
            <SkeletonPost />
            <SkeletonPost />
          </>
        ) : undefined
      }
      ListFooterComponent={footer}
      refreshControl={refreshControl}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.5}
      viewabilityConfig={viewabilityConfig}
      onViewableItemsChanged={onViewableItemsChanged}
      // إزاحة بوست في الأول (المنشور تواً) ما تزحزحش موضعي
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
      // افتراضية آمنة: نافذة رسم صغيرة حوالين الشاشة، وبلا
      // removeClippedSubviews (بيعمل مشاكل مع الفيديو على أندرويد)
      initialNumToRender={6}
      maxToRenderPerBatch={6}
      windowSize={7}
      removeClippedSubviews={false}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      scrollEventThrottle={16}
      onScroll={(e) => onScrollY(e.nativeEvent.contentOffset.y)}
    />
  );
}
