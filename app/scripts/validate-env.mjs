// فحص إعدادات app.json قبل أي بناء — أسماء المشاكل بس، من غير قيم.
import { readFileSync } from 'node:fs';
import { validateAppConfig } from '../src/lib/envCore.ts';
const appJson = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
const result = validateAppConfig(appJson.expo?.extra ?? {});
if (!result.ok) {
  console.error('إعدادات ناقصة/غلط:', result.problems.join(', '));
  process.exit(1);
}
if (result.warnings.length) console.log('تنبيه اختياري (الميزة مقفولة):', result.warnings.join(', '));
console.log('الإعدادات الأساسية سليمة');
