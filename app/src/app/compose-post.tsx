// مسار إنشاء المنشور القديم — بقى غلاف رفيع فوق النموذج المشترك
// (نفس النموذج اللي بيستخدمه تبويب "إنشاء" في الشريط السفلي).
import React from 'react';
import { router } from 'expo-router';
import CreatePostForm from '../components/CreatePostForm';

export default function ComposePost() {
  return (
    <CreatePostForm
      onDone={() => router.back()}
      onBack={() => router.back()}
    />
  );
}
