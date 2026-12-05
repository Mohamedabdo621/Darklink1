// تبويب "إنشاء" (+) في الشريط السفلي — نفس نموذج إنشاء المنشور
// (نص + صورة بس، من غير لايف ومن غير نشر فيديو). بعد النشر الناجح
// بيرجع للرئيسية عشان يشوف منشوره في الفيد.
import React from 'react';
import { router } from 'expo-router';
import { TabSwipe } from '../../components/TabSwipe';
import CreatePostForm from '../../components/CreatePostForm';

export default function CreateTab() {
  return (
    <TabSwipe current="create">
      <CreatePostForm
        hideBack
        onDone={() => router.push('/(tabs)/home')}
        onBack={() => router.push('/(tabs)/home')}
      />
    </TabSwipe>
  );
}
