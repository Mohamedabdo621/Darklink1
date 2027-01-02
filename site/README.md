# DARKLINK — Official Website (static)

الموقع الرسمي لـ DARKLINK — ملفات ثابتة (HTML + CSS + JS)، من غير أي باك إند.

## النشر (Vercel — مجاني)

- اربط ريبو جيت هاب في Vercel، وخلّي **Root Directory = `site/`**.
- الدومين الرسمي: **`darklinkeg.vercel.app`** (مضاف كـ domain على مشروع Vercel
  `darklink` — الدومين القديم `darklink-kappa.vercel.app` شغال برضه كـ alias).
- الـ rewrites في `vercel.json` بتحوّل `/u/<code>` و `/r/<code>` و `/post/<id>` ← `index.html`
  (تطبيق React الـ SPA هو اللي بيعرض صفحات المشاركة والدعوة والبوست).
  ملفات `u.html` / `r.html` / `post.html` الثابتة موجودة كـ fallback بس لو الـ SPA مشتغلش.
- نسخة Netlify (`darklinkeg.netlify.app`) موجودة كـ backup بس — `*.netlify.app`
  محظور في مصر على مستوى شركات النت، فمش هو الدومين الرسمي.

## الصفحات

| الملف | الوصف |
|---|---|
| `index.html` | الرئيسية (الـ SPA المبني من `web-redesign-v2/`): هيرو + تحميل + مميزات |
| `download.html` | صفحة النسخ الرسمية (v1.0.0) |
| `privacy.html` | سياسة الخصوصية — نفس نص التطبيق الحالي |
| `terms.html` | شروط الاستخدام — نفس نص التطبيق الحالي |
| `u.html` / `r.html` | صفحات مشاركة (بروفايل / دعوة) |
| `style.css` / `app.js` | الستايل والجافاسكربت المشترك |
| `assets/logo.png` | شعار DARKLINK |

## حالة روابط التحميل (محدّثة 2026-12-10)

- رابط الـ APK في كل مكان (الـ SPA + `u.html` / `r.html` / `post.html` / `download.html`)
  هو رابط الـ Expo artifact بتاع بناء v1.0.0 الحالي (versionCode 8، بناء EAS `080e80b8`).
- `download.html` فيها الحجم الدقيق (~140MB) وبصمة SHA-256 الحقيقية.
- **ممنوع تغيير رابط التحميل لبناء جديد قبل ما Alex يقول «ارفع».**

## ملاحظات

- سياسة الخصوصية والشروط هنا هي **نفس النص القصير الحالي** في التطبيق
  (`app/src/app/legal.tsx`) — من غير أي إضافات. أي تحديث قانوني جديد يتعمل
  في التطبيق والموقع مع بعض.
- الديب لينك `darklink://` بيفتح التطبيق المثبت؛ لو مش مثبت، الزرار مش هيعمل
  حاجة — عشان كده الصفحة بتوضّح تحميل التطبيق الأول.
