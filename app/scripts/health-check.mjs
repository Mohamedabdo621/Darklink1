// لوحة صحة النظام: كل الفحوصات في أمر واحد قبل أي بناء.
// أي فحص يقع يوقف الباقي ويقول اسمه. الفحص المتخطى بصراحة
// (زي OSV من غير نت) بيظهر سبب التخطي، مش علامة نجاح فاضية.
import { spawnSync } from 'node:child_process';

const checks = [
  ['الأسرار', 'scripts/check-secrets.mjs'],
  ['الثغرات (OSV)', 'scripts/check-vulns.mjs'],
  ['الترجمة', 'scripts/check-i18n.mjs'],
  ['إمكانية الوصول', 'scripts/check-a11y.mjs'],
  ['حجم التطبيق', 'scripts/check-size.mjs'],
  ['الإعدادات', 'scripts/validate-env.mjs'],
];
let failed = 0;
for (const [name, file] of checks) {
  const r = spawnSync('node', [file], { encoding: 'utf8' });
  const out = (r.stdout ?? '').trim();
  const err = (r.stderr ?? '')
    .split('\n')
    .filter((line) => line && !line.startsWith('(node:') && !line.startsWith('Reparsing'))
    .join('\n')
    .trim();
  if (r.status === 0) {
    console.log(`✓ ${name}: ${(out || err).split('\n')[0]}`);
  } else {
    failed++;
    console.error(`✗ ${name}:`);
    console.error([out, err].filter(Boolean).join('\n'));
  }
}
if (failed) {
  console.error(`الصحة: ${failed} فحص واقع — صلّح قبل البناء.`);
  process.exit(1);
}
console.log('الصحة: كل الفحوصات عدّت.');
