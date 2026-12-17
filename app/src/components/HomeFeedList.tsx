// DARKLINK — قائمة الرئيسية الافتراضية (Virtualized).
//
// قبل كده: ScrollView بيرسم كل المنشورات بـ map مرة واحدة — الذاكرة
// والمعالج بيزيدوا مع كل صفحة والتمرير بيهنّج. دلوقتي على الموبايل
// FlatList (مدمجة في React Native، بلا مكتبة جديدة): اللي بره الشاشة
// مبيترسمش، وonEndReached بيجيب الصفحة اللي بعدها من التايم لاين.
//
// الويب: الصفحة نفسها بتسكرول (هيدر لاصق على الديسكتوب) فبنفضل على
// العرض العادي في تدفق المستند زي قبل كده بالظبط.
//
// ملحوظة تنسيق: الشاشة الرئيسية ممكن يلمسها فريق الفيديو — القائمة
// معزولة هنا عشان تعارض الدمج يبقى في ملف واحد صغير، والهيدر/الستوري
// بيوصلوا كـ header من home.tsx من غير ما يتغيّر شكلهم.
import React, { useCallback } from 'react';
import {
  FlatList,
  Platform,
  View,
  type ListRenderItemInfo,
  type RefreshControlProps,
} from 'react-native';
import PostCard from './PostCard';
import { SkeletonPost } from './Skeleton';
import { LoadError } from './LoadError';
import type { Post } from '../lib/types';

export interface HomeFeedListProps {
  /** الهيدر + شريط الستوري (بيترسموا فوق القائمة زي قبل كده) */
  header: React.ReactNode;
  posts: Post[];
  feedLoaded: boolean;
  feedBusy: boolean;
  /** فشل جلب الفيد (مش فراغ) — خطأ + إعادة محاولة بدل هيكل/فراغ */
  feedError?: boolean;
  onRetryFeed?: () => void;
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
    feedError,
    onRetryFeed,
    currentUserId,
    isAdmin,
    onChanged,
    onDeleted,
    onOpenComments,
    onEndReached,
    onScrollY,
    refreshControl,
  } = props;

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
        {feedError && posts.length === 0 ? (
          <LoadError compact onRetry={() => onRetryFeed?.()} />
        ) : !feedLoaded ? (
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
        feedError ? (
          <LoadError compact onRetry={() => onRetryFeed?.()} />
        ) : !feedLoaded ? (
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
