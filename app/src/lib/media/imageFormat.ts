// صيغة الصورة من الـ URI — مصدر واحد للامتداد ونوع المحتوى
// عشان الرفع ما يحفظش WebP باسم JPEG أو العكس.

export function imageExtensionFromUri(uri: string): string {
  const clean = uri.split('?')[0].split('#')[0];
  const ext = clean.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'webp' || ext === 'png' || ext === 'gif') return ext;
  return 'jpg';
}

export function imageContentTypeFromUri(uri: string): string {
  switch (imageExtensionFromUri(uri)) {
    case 'webp':
      return 'image/webp';
    case 'png':
      return 'image/png';
    case 'gif':
      return 'image/gif';
    default:
      return 'image/jpeg';
  }
}
