export interface ImageEditorSource {
  uri: string;
  width: number;
  height: number;
}

export type EditedImage = ImageEditorSource;

export type CropRatioId = 'free' | '1:1' | '4:5' | '9:16';

/**
 * حالة إعادة التحرير: المحرر الأصلي ما بيعيدش تشغيل خطواته، فبنحتفظ
 * بالنتيجة الأخيرة ونفتح عليها لو المستخدم رجع يعدّل تاني — كده
 * الفلاتر ما بتتكدسش فوق بعضها من الصفر ولا بتضيع.
 */
export interface ImageEditorState {
  ratio: CropRatioId;
  resultUri?: string;
  resultWidth?: number;
  resultHeight?: number;
}
