// فحص شامل واحد قبل أي بناء: أنواع + lint + اختبارات + صحة + أدوات نظام.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

const tests = readdirSync('scripts').filter((f) => f.endsWith('.test.mjs')).map((f) => `scripts/${f}`);

const steps = [
  ['الأنواع', 'npx', ['tsc', '--noEmit']],
  ['lint', 'npx', ['expo', 'lint']],
  ['الاختبارات', 'node', ['--test', ...tests]],
  ['اختبارات الشاشات', 'npx', ['jest', '--runInBand']],
  ['الصحة', 'node', ['scripts/health-check.mjs']],
  ['أدوات النظام', 'node', ['scripts/check-system-tools.mjs']],
];
for (const [name, cmd, args] of steps) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  if (r.status !== 0) {
    console.error(`✗ ${name} وقع:`);
    console.error(`${r.stdout ?? ''}${r.stderr ?? ''}`.split('\n').slice(-30).join('\n'));
    process.exit(1);
  }
  console.log(`✓ ${name}`);
}
console.log('validate: كل الفحوصات عدّت — جاهز للبناء عند طلب أليكس.');
