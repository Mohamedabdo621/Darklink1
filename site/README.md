# DARKLINK — Official Website (static)

الموقع الرسمي لـ DARKLINK — ملفات ثابتة (HTML + CSS + JS)، من غير أي باك إند.

## النشر (Vercel — مجاني)

- اربط ريبو جيت هاب في Vercel، وخلّي **Root Directory = `site/`**.
- الدومين الرسمي: **`darklinkeg.vercel.app`** (مضاف كـ domain على مشروع Vercel
  `darklink` — الدومين القديم `darklink-kappa.vercel.app` شغال برضه كـ alias).
- الـ rewrites في `vercel.json` بتحوّل:
  - `/u/<code>` ← `u.html` (صفحة مشاركة بروفايل)
  - `/r/<code>` ← `r.html` (صفحة دعوة)
  - `/post/<id>` ← `post.html` (صفحة مشاركة بوست)
- نسخة Netlify (`darklinkeg.netlify.app`) موجودة كـ backup بس — `*.netlify.app`
  محظور في مصر على مستوى شركات النت، فمش هو الدومين الرسمي.

## الصفحات

| الملف | الوصف |
|---|---|
| `index.html` | الرئيسية: هيرو + تحميل + مميزات + أكواد الهدايا |
| `download.html` | صفحة النسخ الرسمية (v1.0.0) |
| `privacy.html` | سياسة الخصوصية — نفس نص التطبيق الحالي |
| `terms.html` | شروط الاستخدام — نفس نص التطبيق الحالي |
| `u.html` / `r.html` | صفحات مشاركة (بروفايل / دعوة) |
| `style.css` / `app.js` | الستايل والجافاسكربت المشترك |
| `assets/logo.png` | شعار DARKLINK |

## TODO — بعد بناء الإطلاق (1 ديسمبر)

1. **رابط الـ APK:** غيّر الـ href في `index.html` و `u.html` و `r.html` من
   `https://github.com/Mohamedabdo621/Darklink1/releases/tag/test-apk-20261128-release`
   إلى رابط إصدار v1.0.0 الرسمي (متعلّم بـ `TODO` في الكود).
2. **صفحة النسخ:** املأ في `download.html` رابط التحميل المباشر + الحجم الدقيق +
   بصمة SHA-256 بتاعة ملف `DARKLINK-1.0.0.apk` (متعلّم بـ `TODO` في الكود).

## ملاحظات

- سياسة الخصوصية والشروط هنا هي **نفس النص القصير الحالي** في التطبيق
  (`app/src/app/legal.tsx`) — من غير أي إضافات. أي تحديث قانوني جديد يتعمل
  في التطبيق والموقع مع بعض.
- الديب لينك `darklink://` بيفتح التطبيق المثبت؛ لو مش مثبت، الزرار مش هيعمل
  حاجة — عشان كده الصفحة بتوضّح تحميل التطبيق الأول.
