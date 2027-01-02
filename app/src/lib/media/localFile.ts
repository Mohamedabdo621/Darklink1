import { File } from 'expo-file-system';

/**
 * قراءة ملف محلي (file:// أو content://) كبايتات حقيقية.
 *
 * بديل fetch(uri).then((r) => r.blob()) — في React Native الـ fetch
 * بيرجع الملفات المحلية كنص (text/plain)، فالرفع كان بيحفظ نص بدل
 * صورة JPEG والصور بتطلع مربع أسود في الفيد.
 */
export async function readLocalFileBytes(uri: string): Promise<Uint8Array> {
  const file = new File(uri);
  return file.bytes();
}
