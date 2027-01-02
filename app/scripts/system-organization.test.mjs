// اختبارات ترتيب النظام: رموز تصميم، أخطاء، إعدادات، مفاتيح ميزات.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fontSize, radius, spacing, touchTarget } from '../src/lib/designTokens.ts';
import { classifyError } from '../src/lib/errors.ts';
import { isValidOptionalDsn, validateAppConfig } from '../src/lib/envCore.ts';
import { isFeatureEnabled, resolveFeatureFlags } from '../src/lib/featureFlags.ts';

test('رموز التصميم: قيم معتمدة', () => {
  assert.equal(spacing.postGap, 30);
  assert.equal(radius.photo, 0);
  assert.ok(touchTarget >= 44);
  assert.ok(fontSize.body < fontSize.title);
});

test('الأخطاء: تصنيف ورسائل هادية وإعادة محاولة', () => {
  assert.equal(classifyError(new Error('Network request failed')).kind, 'network');
  assert.equal(classifyError({ status: 429 }).kind, 'rate_limit');
  assert.equal(classifyError({ status: 403 }).retryable, false);
  assert.equal(classifyError({ status: 503 }).kind, 'server');
  assert.ok(classifyError(new Error('x')).messageAr.length > 0);
});

test('الإعدادات: الأساسي يوقف، الاختياري يحذر بس', () => {
  const good = { supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'k'.repeat(40) };
  assert.equal(validateAppConfig(good).ok, true);
  assert.equal(validateAppConfig({}).ok, false);
  const captcha = validateAppConfig({ ...good, captchaProvider: 'turnstile' });
  assert.equal(captcha.ok, true);
  assert.deepEqual(captcha.warnings, ['captchaSiteKey']);
  assert.equal(isValidOptionalDsn(''), true);
  assert.equal(isValidOptionalDsn('not-a-url'), false);
});

test('مفاتيح الميزات: افتراضي آمن وتجاوز boolean بس', () => {
  assert.equal(isFeatureEnabled('nova'), true);
  assert.equal(isFeatureEnabled('captcha'), false);
  assert.equal(isFeatureEnabled('nova', { nova: false }), false);
  assert.equal(isFeatureEnabled('nova', { nova: 'no' }), true);
  assert.equal(resolveFeatureFlags(null).stories, true);
});

test('سجل القرارات والتغييرات موجودين', () => {
  const root = new URL('../', import.meta.url);
  assert.ok(existsSync(new URL('docs/adr/README.md', root)));
  assert.ok(readFileSync(new URL('CHANGELOG.md', root), 'utf8').includes('1.2.0'));
});
