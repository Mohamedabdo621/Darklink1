// فحص الترجمة: مفاتيح ناقصة/فاضية، ومتغيرات {{x}} مختلفة بين عربي وإنجليزي.
import { ar, en } from '../src/i18n/locales.ts';

function flatten(obj, prefix = '', out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, key, out);
    else out.set(key, String(v ?? ''));
  }
  return out;
}
const A = flatten(ar);
const E = flatten(en);
const problems = [];
for (const key of A.keys()) if (!E.has(key)) problems.push(`ناقص إنجليزي: ${key}`);
for (const key of E.keys()) if (!A.has(key)) problems.push(`ناقص عربي: ${key}`);
const vars = (s) => [...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort().join(',');
for (const [key, value] of A) {
  if (!value.trim()) problems.push(`عربي فاضي: ${key}`);
  const other = E.get(key);
  if (other !== undefined && !other.trim()) problems.push(`إنجليزي فاضي: ${key}`);
  if (other !== undefined && vars(value) !== vars(other))
    problems.push(`متغيرات مختلفة: ${key} (عربي: ${vars(value) || 'لا شيء'} / إنجليزي: ${vars(other) || 'لا شيء'})`);
}
console.log(`فحص الترجمة: ${A.size} مفتاح عربي، ${E.size} مفتاح إنجليزي.`);
if (problems.length) {
  problems.slice(0, 40).forEach((p) => console.error(' -', p));
  if (problems.length > 40) console.error(`… و${problems.length - 40} مشكلة تانية`);
  process.exit(1);
}
console.log('الترجمة كاملة ومتطابقة المتغيرات.');
