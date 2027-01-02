// تحديث المكتبات بأمان: تقرير بس — عمره ما يحدّث لوحده.
// التحديث الفعلي واحدة واحدة مع فحص بعد كل واحدة وبموافقة Alex.
import { execFileSync } from 'node:child_process';

let raw = '{}';
try {
  raw = execFileSync('npm', ['outdated', '--json'], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
} catch (e) {
  raw = e.stdout?.toString() || '{}';
}
const outdated = JSON.parse(raw || '{}');
const rows = Object.entries(outdated);
if (!rows.length) {
  console.log('المكتبات محدثة، مفيش تحديثات متاحة.');
  process.exit(0);
}
const major = rows.filter(([, i]) => i.current?.split('.')[0] !== i.latest?.split('.')[0]);
console.log(`تحديثات متاحة: ${rows.length} (منها ${major.length} تحديث كبير يحتاج حذر).`);
rows.slice(0, 20).forEach(([name, i]) => console.log(` - ${name}: ${i.current} ← ${i.latest}`));
console.log('مفيش حاجة اتحدثت — التحديث يدوي واحدة واحدة مع فحص.');
