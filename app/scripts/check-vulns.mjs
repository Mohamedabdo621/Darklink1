// فحص ثغرات المكتبات عبر OSV — تقرير بس، عمره ما يحدّث لوحده.
// يفشل فقط لو فيه ثغرة حرجة/عالية، والباقي تحذير. لو OSV مش
// متاح (نت مقفول) بيقول كده بصراحة وبيتخطى — مش معناه صفر ثغرات.
import { readFileSync } from 'node:fs';
import { packagesFromLock, scanPackages } from './osv-vulns.mjs';

const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const packages = packagesFromLock(lock);

try {
  const { counts, bad } = await scanPackages(packages);
  console.log(
    `فحص الثغرات (OSV) على ${packages.length} حزمة: حرجة ${counts.critical}، عالية ${counts.high}، متوسطة ${counts.moderate}، منخفضة ${counts.low} (الإجمالي ${counts.total}).`,
  );
  if (bad.length) {
    console.error('ثغرات لازم تتصلح قبل النشر:', bad.join('، '));
    process.exit(1);
  }
  console.log('مفيش ثغرات حرجة أو عالية.');
} catch {
  console.error('فحص الثغرات: خدمة OSV مش متاحة هنا دلوقتي — اتخطى بصراحة، مش معناه صفر ثغرات.');
  process.exit(0);
}
