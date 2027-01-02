// اختبارات الستة المعتمدين: BlurHash، WebP، CAPTCHA، طابور
// البلاغات، SecureStore/PIN، وفحص إعدادات المشروع.
// تشغيل: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  blurhashStorageKey,
  isValidBlurhash,
} from '../src/lib/media/blurhashCore.ts';
import {
  imageContentTypeFromUri,
  imageExtensionFromUri,
} from '../src/lib/media/imageFormat.ts';
import { parseCaptchaConfig } from '../src/lib/captchaCore.ts';
import { sortReportQueue } from '../src/lib/reportQueue.ts';
import {
  hashPin,
  isHashedPin,
  verifyPinHash,
} from '../src/lib/account/pinHash.ts';

test('BlurHash: تحقق ومفتاح ثابت من مسار الوسائط', () => {
  assert.equal(isValidBlurhash('LEHV6nWB2yk8pyo0adR*.7kCMdnj'), true);
  assert.equal(isValidBlurhash(''), false);
  assert.equal(isValidBlurhash('has space in it!!'), false);
  assert.equal(isValidBlurhash(null), false);
  assert.equal(
    blurhashStorageKey('b2/user/123.webp'),
    blurhashStorageKey('b2/user/123.webp'),
  );
  assert.notEqual(
    blurhashStorageKey('b2/user/123.webp'),
    blurhashStorageKey('b2/user/124.webp'),
  );
});

test('WebP: الامتداد ونوع المحتوى من الـ URI', () => {
  assert.equal(imageExtensionFromUri('file:///x/photo.webp'), 'webp');
  assert.equal(imageContentTypeFromUri('file:///x/photo.webp'), 'image/webp');
  assert.equal(imageContentTypeFromUri('file:///x/photo.JPG?y=1'), 'image/jpeg');
  assert.equal(imageExtensionFromUri('file:///x/photo.png'), 'png');
  assert.equal(imageExtensionFromUri('file:///x/noext'), 'jpg');
});

test('CAPTCHA: مقفول من غير مفتاح، ويرفض مفتاح فيه حقن', () => {
  assert.equal(parseCaptchaConfig({}), null);
  assert.equal(parseCaptchaConfig({ captchaSiteKey: '' }), null);
  assert.equal(
    parseCaptchaConfig({ captchaSiteKey: 'x"><script>alert(1)</script>' }),
    null,
  );
  assert.deepEqual(
    parseCaptchaConfig({ captchaSiteKey: '0x4AAAAAAA', captchaProvider: 'hcaptcha' }),
    { provider: 'hcaptcha', siteKey: '0x4AAAAAAA' },
  );
  assert.equal(
    parseCaptchaConfig({ captchaSiteKey: 'abc' })?.provider,
    'turnstile',
  );
});

test('طابور البلاغات: أولوية ثم تكرار ثم الأقدم', () => {
  const rows = [
    { id: 'old-normal', priority: 'normal', open_against_user: 1, created_at: '2027-01-01T00:00:00Z' },
    { id: 'high-new', priority: 'high', open_against_user: 1, created_at: '2027-01-02T00:00:00Z' },
    { id: 'repeat', priority: 'normal', open_against_user: 9, created_at: '2027-01-02T00:00:00Z' },
    { id: 'low', priority: 'low', open_against_user: 1, created_at: '2026-12-31T00:00:00Z' },
  ];
  assert.deepEqual(
    sortReportQueue(rows).map((r) => r.id),
    ['high-new', 'repeat', 'old-normal', 'low'],
  );
});

test('PIN: مهشّش بملح، الصح يعدي والغلط لا، ومفيش نص صريح', () => {
  const stored = hashPin('1234', new Uint8Array(16).fill(7));
  assert.equal(isHashedPin(stored), true);
  assert.equal(stored.includes('1234'), false);
  assert.equal(verifyPinHash('1234', stored), true);
  assert.equal(verifyPinHash('9999', stored), false);
  assert.equal(verifyPinHash('1234', 'v1:zz:yy'), false);
  assert.notEqual(hashPin('1234'), hashPin('1234'));
});

test('إعدادات المشروع: app.json وapp.config.js متسقين في CAPTCHA', () => {
  const appJson = JSON.parse(
    readFileSync(new URL('../app.json', import.meta.url), 'utf8'),
  );
  const extra = appJson.expo.extra;
  assert.equal(typeof extra.captchaSiteKey, 'string');
  assert.equal(extra.captchaProvider, 'turnstile');
  const config = readFileSync(
    new URL('../app.config.js', import.meta.url),
    'utf8',
  );
  assert.match(config, /captchaSiteKey:/);
  assert.match(config, /captchaProvider:/);
});
