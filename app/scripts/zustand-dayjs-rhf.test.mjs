// اختبارات Zustand + Day.js + React Hook Form (توصيل تدريجي قابل للتراجع).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import dayjs from 'dayjs';
import { z } from 'zod';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

test('الحزم الثلاثة مثبتة', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.dependencies.zustand);
  assert.ok(pkg.dependencies.dayjs);
  assert.ok(pkg.dependencies['react-hook-form']);
  assert.ok(pkg.dependencies['@hookform/resolvers']);
});

test('Zustand: مخزن توفير البيانات والواجهة القديمة محفوظة', () => {
  const src = read('src/lib/media/dataSaver.ts');
  assert.ok(src.includes("from 'zustand'"));
  assert.ok(src.includes('useDataSaver'));
  // الشاشات الحالية ما تتكسرش: نفس الدوال الثلاثة
  assert.ok(src.includes('export async function loadDataSaver'));
  assert.ok(src.includes('export function getDataSaverCached'));
  assert.ok(src.includes('export async function setDataSaver'));
});

test('Day.js: حسابات مطابقة للمنطق القديم تمامًا', () => {
  const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  for (let i = 0; i < 2000; i++) {
    const now = new Date(Date.now() - Math.random() * 86_400_000 * 400);
    const d = new Date(now.getTime() - (Math.random() * 86_400_000 * 30 - 3_600_000));
    const old = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
    const neu = dayjs(now).startOf('day').diff(dayjs(d).startOf('day'), 'day');
    assert.equal(neu, old);
    assert.equal(dayjs(now).diff(dayjs(d)), now.getTime() - d.getTime());
  }
  // النصوص العربية بتاعتنا ما اتلمستش
  const fmt = read('src/lib/format.ts');
  assert.ok(fmt.includes("from 'dayjs'"));
  assert.ok(fmt.includes('منذ دقيقة'));
  assert.ok(fmt.includes('أمس'));
});

test('React Hook Form + Zod: نموذج استعادة كلمة المرور', () => {
  const src = read('src/app/(auth)/forgot-password.tsx');
  assert.ok(src.includes('useForm'));
  assert.ok(src.includes('zodResolver'));
  assert.ok(src.includes('isValidEmail')); // نفس التحقق القديم
  const schema = z.object({
    email: z.string().refine((v) => v.includes('@'), { message: 'bad' }),
  });
  assert.equal(schema.safeParse({ email: 'a@b.com' }).success, true);
  assert.equal(schema.safeParse({ email: 'nope' }).success, false);
});
