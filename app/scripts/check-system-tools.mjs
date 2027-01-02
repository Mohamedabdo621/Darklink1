// أدوات ترتيب النظام: Knip + dependency-cruiser + jscpd + pgTAP.
// خط أساس موثق: الفشل عند الزيادة عن الأساس بس، عشان ما نرجعش ورا.
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

const BASELINE = { unusedFiles: 3, unusedDeps: 3, unusedExports: 130, orphans: 11 };
let failed = 0;
const run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', shell: false });

// 1) Knip — كود ومكتبات غير مستخدمة
const knip = run('npx', ['knip', '--no-progress', '--reporter', 'json']);
try {
  const r = JSON.parse(knip.stdout);
  const sum = (key) => (r.issues ?? []).reduce((n, i) => n + (i[key]?.length ?? 0), 0);
  const files = sum('files');
  const deps = sum('dependencies') + sum('devDependencies');
  const exportsCount = sum('exports');
  console.log(`Knip: ملفات غير مستخدمة ${files}، مكتبات ${deps}، صادرات ${exportsCount} (أساس ${BASELINE.unusedFiles}/${BASELINE.unusedDeps}/${BASELINE.unusedExports})`);
  if (files > BASELINE.unusedFiles || deps > BASELINE.unusedDeps || exportsCount > BASELINE.unusedExports) {
    console.error('Knip: زيادة عن خط الأساس — نظّف قبل البناء.');
    failed++;
  }
} catch {
  console.error('Knip: ما قدرتش أقرأ النتيجة.');
  failed++;
}

// 2) dependency-cruiser — حدود الأنظمة ومنع الدوائر
const dep = run('npx', ['depcruise', 'src', '--config', '.dependency-cruiser.cjs']);
const depOut = `${dep.stdout ?? ''}${dep.stderr ?? ''}`;
const orphans = (depOut.match(/warn no-orphans/g) ?? []).length;
console.log(`dependency-cruiser: أخطاء حدود ${dep.status === 0 ? 0 : 'موجودة'}، ملفات يتيمة ${orphans} (أساس ${BASELINE.orphans})`);
if (dep.status !== 0 || orphans > BASELINE.orphans) {
  console.error(depOut.split('\n').filter((l) => l.includes('error')).join('\n'));
  failed++;
}

// 3) jscpd — كود مكرر (الحد في .jscpd.json)
const dup = run('npx', ['jscpd', 'src', '--silent']);
console.log(`jscpd: ${dup.status === 0 ? 'التكرار تحت الحد' : 'التكرار فوق الحد'}`);
if (dup.status !== 0) failed++;

// 4) pgTAP — تحقق ثابت من ملفات الاختبار (التشغيل يحتاج Supabase محلي)
const dir = '../supabase/tests/database';
let assertions = 0;
for (const f of readdirSync(dir).filter((x) => x.endsWith('.test.sql'))) {
  const sql = readFileSync(`${dir}/${f}`, 'utf8');
  const plan = Number(sql.match(/plan\((\d+)\)/)?.[1] ?? -1);
  const count = (sql.match(/SELECT (is|ok|has_table|has_column)\(/g) ?? []).length;
  assertions += count;
  if (plan !== count || !sql.includes('ROLLBACK')) {
    console.error(`pgTAP: ${f} خطة ${plan} مقابل ${count} تأكيد أو من غير ROLLBACK.`);
    failed++;
  }
}
console.log(`pgTAP: ${assertions} تأكيد في ملفات الاختبار (التشغيل على Supabase محلي قبل النشر)`);

if (failed) {
  console.error(`أدوات النظام: ${failed} فحص واقع.`);
  process.exit(1);
}
console.log('أدوات النظام: كلها عدّت.');
