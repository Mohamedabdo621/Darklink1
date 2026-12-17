// DARKLINK — معرّفات فريدة لمسارات التخزين والعناصر المحلية.
// المشكلة القديمة: مسارات زي `${uid}/${Date.now()}.jpg` بتتصادم لو
// رفعين حصلوا في نفس المللي ثانية (قصّ/ستوري/منشور متعدد الصور أو
// إعادة محاولة سريعة) فملف بيكتب فوق التاني بصمت. هنا كل معرّف فيه
// وقت + عدّاد جلسة متزايد + عشوائية، فالتصادم عمليًا مستحيل حتى لو
// الساعة وقفت. مش لأسرار/توكنات — للتمييز بس.
let counter = 0;

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.getRandomValues) {
    c.getRandomValues(buf);
  } else {
    for (let i = 0; i < bytes; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** رمز فريد آمن للمسارات: وقت-عدّاد-عشوائي (حروف/أرقام/شرطات بس). */
export function uniqueToken(): string {
  counter = (counter + 1) % 0xffffff;
  return `${Date.now().toString(36)}-${counter.toString(36)}-${randomHex(8)}`;
}

/** اسم ملف تخزين فريد بامتداد مُنقّى (من غير نقاط/مسارات من المدخل). */
export function uniqueFileName(ext: string): string {
  const clean = ext.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'bin';
  return `${uniqueToken()}.${clean}`;
}
