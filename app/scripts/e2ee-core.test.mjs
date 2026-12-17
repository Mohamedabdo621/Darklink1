// اختبارات دورة حياة مفاتيح E2EE — تشغيل:
//   npx tsc --ignoreConfig src/lib/e2eeCore.ts --module commonjs --target es2022 --moduleResolution node10 --ignoreDeprecations 6.0 --outDir .e2ee-test-tmp
//   node scripts/e2ee-core.test.mjs
import assert from 'node:assert';
import nacl from 'tweetnacl';
import util from 'tweetnacl-util';
const { encodeBase64, decodeBase64 } = util;
import { createRequire } from 'node:module';
const {
  decryptBackup, decryptTextV1, decryptTextV2, deriveLegacySecret,
  deviceSetFingerprint, encryptBackup, encryptTextV1, encryptTextV2,
  generateRecoveryCode,
} = createRequire(import.meta.url)('../.e2ee-test-tmp/e2eeCore.js');

const dev = (id) => { const kp = nacl.box.keyPair(); return { deviceId: id, secret: kp.secretKey, publicKey: encodeBase64(kp.publicKey) }; };
const recip = (d) => ({ deviceId: d.deviceId, publicKey: d.publicKey });
const keysOf = (...ds) => new Map(ds.map((d) => [d.deviceId, d.secret]));

// ١) إرسال عادي: المستلم والمرسل (جهازه التاني) يفكوا، الغريب لأ
const alicePhone = dev('alice-phone'), aliceTablet = dev('alice-tablet');
const bobPhone = dev('bob-phone'), stranger = dev('stranger');
let body = encryptTextV2(alicePhone.secret, alicePhone.publicKey,
  [recip(bobPhone), recip(alicePhone), recip(aliceTablet)], 'سلام يا بوب');
assert.equal(decryptTextV2(keysOf(bobPhone), body), 'سلام يا بوب');
assert.equal(decryptTextV2(keysOf(aliceTablet), body), 'سلام يا بوب');
assert.equal(decryptTextV2(keysOf(stranger), body), null);

// ٢) إعادة تثبيت بوب: جهاز جديد، الرسايل الجديدة تتفك عنده،
//    والقديمة (ملفوفة للجهاز القديم بس) ما تتفكش من غير نسخة احتياطية
const bobNew = dev('bob-new');
body = encryptTextV2(alicePhone.secret, alicePhone.publicKey,
  [recip(bobNew), recip(alicePhone)], 'بعد إعادة التثبيت');
assert.equal(decryptTextV2(keysOf(bobNew), body), 'بعد إعادة التثبيت');
const oldBody = encryptTextV2(alicePhone.secret, alicePhone.publicKey,
  [recip(bobPhone)], 'قبل إعادة التثبيت');
assert.equal(decryptTextV2(keysOf(bobNew), oldBody), null);

// ٣) كشف تغيّر مجموعة الأجهزة
assert.notEqual(deviceSetFingerprint([recip(bobPhone)]), deviceSetFingerprint([recip(bobNew)]));
assert.equal(deviceSetFingerprint([recip(bobPhone), recip(alicePhone)]),
             deviceSetFingerprint([recip(alicePhone), recip(bobPhone)]));

// ٤) جهاز ملغي: ما يبقاش مستلم، فما يقدرش يفك الجديد
body = encryptTextV2(alicePhone.secret, alicePhone.publicKey,
  [recip(bobNew)], 'بعد الإلغاء');
assert.equal(decryptTextV2(keysOf(bobPhone), body), null);

// ٥) مفيش مستلمين = رمي صريح (مش نص عادي)
assert.throws(() => encryptTextV2(alicePhone.secret, alicePhone.publicKey, [], 'x'),
  /e2ee_no_recipients/);

// ٦) توافق v1 القديم
const legacySecret = deriveLegacySecret(bobPhone.publicKey, alicePhone.secret);
const legacySecretBob = deriveLegacySecret(alicePhone.publicKey, bobPhone.secret);
assert.deepEqual(legacySecret, legacySecretBob);
assert.equal(decryptTextV1(legacySecretBob, encryptTextV1(legacySecret, 'قديمة')), 'قديمة');

// ٧) النسخة الاحتياطية: عبارة صح تفك وترجع مفاتيح الأجهزة، غلط = null
const payload = { v: 1, identitySecret: encodeBase64(alicePhone.secret),
  devices: [{ deviceId: bobPhone.deviceId, secret: encodeBase64(bobPhone.secret) }] };
const blob = encryptBackup('عبارة مرور طويلة جدًا للاختبار', payload, 5000);
const restored = decryptBackup('عبارة مرور طويلة جدًا للاختبار', blob);
assert.equal(restored.devices[0].deviceId, 'bob-phone');
assert.equal(decryptBackup('غلط', blob), null);
// والمفتاح المسترد يفك الرسالة القديمة فعلًا
assert.equal(decryptTextV2(new Map([[restored.devices[0].deviceId, decodeBase64(restored.devices[0].secret)]]), oldBody),
  'قبل إعادة التثبيت');

// ٨) كود الاسترداد طويل ومجمّع
const code = generateRecoveryCode();
assert.match(code, /^[A-Z2-9]{4}(-[A-Z2-9]{4}){7}$/);

console.log('e2ee-core: all tests passed');

// ٨) الجهاز الحالي دائمًا مستلم حتى لو قائمة الخادم رجعت من غيره
const { withCurrentDevice } = createRequire(import.meta.url)('../.e2ee-test-tmp/e2eeCore.js');
const serverList = [recip(bobNew)]; // أجهزتي من الخادم: فاضية/ناقصة
const recipients = withCurrentDevice(serverList, recip(alicePhone));
body = encryptTextV2(alicePhone.secret, alicePhone.publicKey, recipients, 'أنا شايف كلامي');
assert.equal(decryptTextV2(keysOf(alicePhone), body), 'أنا شايف كلامي');
assert.equal(decryptTextV2(keysOf(bobNew), body), 'أنا شايف كلامي');
// تكرار نفس الجهاز بمفتاح أقدم من الخادم: نسخة الجهاز الحالي تكسب
const stale = { deviceId: alicePhone.deviceId, publicKey: stranger.publicKey };
const deduped = withCurrentDevice([recip(bobPhone), stale], recip(alicePhone));
assert.equal(deduped.filter((r) => r.deviceId === alicePhone.deviceId).length, 1);
body = encryptTextV2(alicePhone.secret, alicePhone.publicKey, deduped, 'بلا تكرار');
assert.equal(decryptTextV2(keysOf(alicePhone), body), 'بلا تكرار');

// ٩) توافق النسخة القديمة: طرف بلا أجهزة (مفتاح هوية بس) بياخد ظرف
// v1 يفكه بمفتاحه القديم، والمرسل يفكه بنفس الاشتقاق من الناحيتين
const aliceIdentity = dev('alice-identity'), bobIdentity = dev('bob-identity');
const v1Body = encryptTextV1(
  deriveLegacySecret(bobIdentity.publicKey, aliceIdentity.secret),
  'كلام لنسخة قديمة',
);
assert.equal(
  decryptTextV1(deriveLegacySecret(aliceIdentity.publicKey, bobIdentity.secret), v1Body),
  'كلام لنسخة قديمة',
);
assert.equal(
  decryptTextV1(deriveLegacySecret(bobIdentity.publicKey, aliceIdentity.secret), v1Body),
  'كلام لنسخة قديمة',
);
console.log('e2ee-core: كل الاختبارات عدّت');

// ٩) ربط الظرف بالمحادثة/المرسل: النقل لمحادثة تانية يترفض،
//    والظرف القديم بلا ربط لسه يتفك (توافق خلفي)
const ctxA = { conversationId: 'conv-a', senderId: 'alice' };
const bound = encryptTextV2(alicePhone.secret, alicePhone.publicKey,
  [recip(bobPhone), recip(alicePhone)], 'مربوطة', ctxA);
assert.equal(decryptTextV2(keysOf(bobPhone), bound, ctxA), 'مربوطة');
assert.equal(
  decryptTextV2(keysOf(bobPhone), bound, { conversationId: 'conv-b', senderId: 'alice' }),
  null,
);
assert.equal(
  decryptTextV2(keysOf(bobPhone), bound, { conversationId: 'conv-a', senderId: 'mallory' }),
  null,
);
// تعديل الوسم/السياق يترفض
const tampered = JSON.parse(bound);
tampered.ctx = { conversationId: 'conv-b', senderId: 'alice' };
assert.equal(decryptTextV2(keysOf(bobPhone), JSON.stringify(tampered), ctxA), null);
// ظرف قديم بلا ربط (قبل الإصلاح) لسه يتفك عند النسخة الجديدة
const legacyBoundless = encryptTextV2(alicePhone.secret, alicePhone.publicKey,
  [recip(bobPhone)], 'قديمة بلا ربط');
assert.equal(decryptTextV2(keysOf(bobPhone), legacyBoundless, ctxA), 'قديمة بلا ربط');
// v1 مربوط: بادئة 1.0.0 محفوظة، والنقل يترفض، والقديم يتفك
const v1Bound = encryptTextV1(legacySecret, 'v1 مربوطة', ctxA);
assert.ok(v1Bound.startsWith('{"v":1,"n":"'));
assert.equal(decryptTextV1(legacySecretBob, v1Bound, ctxA), 'v1 مربوطة');
assert.equal(
  decryptTextV1(legacySecretBob, v1Bound, { conversationId: 'conv-b', senderId: 'alice' }),
  null,
);
assert.equal(decryptTextV1(legacySecretBob, encryptTextV1(legacySecret, 'v1 قديمة'), ctxA), 'v1 قديمة');

// ١٠) سقف مستلمي الظرف
const many = Array.from({ length: 33 }, (_, i) => recip(dev(`d-${i}`)));
assert.throws(
  () => encryptTextV2(alicePhone.secret, alicePhone.publicKey, many, 'x'),
  /e2ee_too_many_recipients/,
);

// ١١) نسخة احتياطية فاضية تترفض قبل ما تكتب فوق سليمة
assert.throws(
  () => encryptBackup('عبارة مرور طويلة جدًا للاختبار', { v: 1, identitySecret: null, devices: [] }, 100),
  /e2ee_backup_empty/,
);

console.log('e2ee-core: context-binding + caps + backup-guard tests passed');
