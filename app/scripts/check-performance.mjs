// حارس أداء DARKLINK — ميزانيات ثابتة تمنع الرجوع بصمت:
// أصول صغيرة، أيقونات مباشرة (خط واحد مش كل الخطوط)، تحميل كسول،
// ودمج طلبات متكررة. تقرير + فشل عند كسر ميزانية، من غير بناء.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const failures = [];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const assetsMb =
  walk(join(root, 'assets')).reduce((a, f) => a + statSync(f).size, 0) /
  1024 /
  1024;
if (assetsMb > 5) failures.push(`الأصول ${assetsMb.toFixed(1)}MB فوق ميزانية 5MB`);

const srcFiles = walk(join(root, 'src')).filter((f) => /\.(ts|tsx)$/.test(f));
const allSrc = srcFiles.map((f) => readFileSync(f, 'utf8')).join('\n');
if (/from '@expo\/vector-icons'/.test(allSrc)) {
  failures.push('استيراد أيقونات من الجذر رجع — بيحزم كل خطوط الأيقونات');
}
const metro = readFileSync(join(root, 'metro.config.js'), 'utf8');
if (!metro.includes('inlineRequires = true')) {
  failures.push('inlineRequires مقفول — التحميل الكسول للشاشات وقف');
}
if (!allSrc.includes('dedupeRequest')) {
  failures.push('دمج الطلبات المتكررة مش موصّل');
}
const downscaling = (allSrc.match(/allowDownscaling/g) ?? []).length;
if (downscaling < 10) {
  failures.push(`allowDownscaling في ${downscaling} مكان بس (الحد 10)`);
}
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const deps = Object.keys(pkg.dependencies ?? {}).length;
if (deps > 80) failures.push(`المكتبات ${deps} فوق ميزانية 80`);

console.log(
  `أداء: أصول ${assetsMb.toFixed(1)}MB/5، مكتبات ${deps}/80، ` +
    `فك صور على المقاس في ${downscaling} مكان.`,
);
if (failures.length) {
  failures.forEach((f) => console.error(`✗ ${f}`));
  process.exit(1);
}
console.log('حارس الأداء: كل الميزانيات سليمة.');
