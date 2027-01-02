// اختبارات جولة الأداء: دمج طلبات + حراس حجم/صور/كسول.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  dedupeInFlightCount,
  dedupeRequest,
} from '../src/lib/system/requestDedupe.ts';

const root = new URL('..', import.meta.url).pathname;

test('دمج الطلبات: المتزامن لنفس المفتاح = تنفيذ واحد', async () => {
  let runs = 0;
  const run = async () => {
    const id = ++runs;
    await new Promise((r) => setTimeout(r, 10));
    return id;
  };
  const [a, b, c] = await Promise.all([
    dedupeRequest('k1', run),
    dedupeRequest('k1', run),
    dedupeRequest('k2', run),
  ]);
  assert.equal(runs, 2);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(dedupeInFlightCount(), 0);
});

test('دمج الطلبات: بعد النجاح أو الفشل الطلب الجاي جديد', async () => {
  let runs = 0;
  const ok = async () => ++runs;
  assert.equal(await dedupeRequest('k3', ok), 1);
  assert.equal(await dedupeRequest('k3', ok), 2);
  let fails = 0;
  const bad = async () => {
    fails += 1;
    throw new Error('net');
  };
  await assert.rejects(dedupeRequest('k4', bad));
  await assert.rejects(dedupeRequest('k4', bad));
  assert.equal(fails, 2);
  assert.equal(dedupeInFlightCount(), 0);
});

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

test('حارس الحجم: مفيش استيراد أيقونات من الجذر', () => {
  const src = walk(join(root, 'src'))
    .filter((f) => /\.(ts|tsx)$/.test(f))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  assert.ok(!/from '@expo\/vector-icons'/.test(src));
  assert.ok(src.includes("from '@expo/vector-icons/Ionicons'"));
});

test('حارس الأداء: كسول + فك صور على المقاس + خطة موبايل ضعيف', () => {
  const metro = readFileSync(join(root, 'metro.config.js'), 'utf8');
  assert.ok(metro.includes('inlineRequires = true'));
  const layout = readFileSync(join(root, 'src/app/_layout.tsx'), 'utf8');
  assert.ok(layout.includes('React.lazy'));
  const plan = readFileSync(
    join(root, 'docs/performance-weak-phone.md'),
    'utf8',
  );
  assert.ok(plan.includes('gfxinfo'));
  assert.ok(plan.includes('فتح بارد'));
});
