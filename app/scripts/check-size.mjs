// مراقبة حجم التطبيق قبل كل نسخة: أصول + عدد مكتبات + أكبر ملفات.
// يفشل لو الأصول عدّت الحد، عشان الحجم ما يكبرش بصمت.
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readFileSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const ASSETS_LIMIT_MB = Number(process.env.ASSETS_LIMIT_MB ?? 30);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push({ p, size: statSync(p).size });
  }
  return out;
}
const assets = walk(join(root, 'assets'));
const totalMb = assets.reduce((a, f) => a + f.size, 0) / 1024 / 1024;
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const deps = Object.keys(pkg.dependencies ?? {}).length;

console.log(`حجم الأصول: ${totalMb.toFixed(1)}MB (الحد ${ASSETS_LIMIT_MB}MB)، المكتبات: ${deps}.`);
assets
  .sort((a, b) => b.size - a.size)
  .slice(0, 5)
  .forEach((f) => console.log(` - ${relative(root, f.p)}: ${(f.size / 1024 / 1024).toFixed(2)}MB`));
if (totalMb > ASSETS_LIMIT_MB) {
  console.error('الأصول عدّت الحد — صغّر الصور/الخطوط قبل البناء.');
  process.exit(1);
}

// تدقيق مكتبات: أي مكتبة مش مستوردة في الكود ولا الإعدادات
// بتتبلّغ (تقرير بس، ما بنحذفش لوحدنا). القائمة البيضاء متطلبات
// ضمنية لمكتبات تانية (navigation/screens/worklets/nitro/web).
const PEER_ALLOWLIST = new Set([
  '@react-navigation/bottom-tabs',
  '@react-navigation/material-top-tabs',
  'react-dom',
  'react-native-nitro-modules',
  'react-native-screens',
  'react-native-worklets',
]);
import { readFileSync as readSrc } from 'node:fs';
function collectSrc(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) collectSrc(p, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(readSrc(p, 'utf8'));
  }
  return out;
}
const allSrc =
  collectSrc(join(root, 'src')).join('\n') +
  readSrc(join(root, 'app.config.js'), 'utf8');
const unused = Object.keys(pkg.dependencies ?? {}).filter(
  (d) => !PEER_ALLOWLIST.has(d) && !allSrc.includes(d),
);
if (unused.length) {
  console.log(`مكتبات مش باين استخدامها (راجع قبل الحذف): ${unused.join('، ')}`);
} else {
  console.log('كل المكتبات مستخدمة أو متطلبات ضمنية معروفة.');
}
