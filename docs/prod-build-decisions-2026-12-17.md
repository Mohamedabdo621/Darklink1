# قرارات البناء/الإصدار الإنتاجية — 2026-12-17

اتعمل محليًا بس (لا بناء، لا رفع، لا نشر). النسخة الاحتياطية قبل أي تعديل:
`~/workspace/darklink-backup-calm-2026-12-15/pre-prod-audit-fix-build/`

## اللي اتصلّح محليًا

1. **Workflow موحّد آمن** (`.github/workflows/build-test-apk.yml`):
   - الـ trigger اليدوي `workflow_dispatch` زي ما هو، وpush على ملف الـ workflow نفسه.
   - بوابة جودة قبل البناء: `tsc` + `lint` + `test` — أي فشل يوقف البناء.
   - النسخة و`versionCode` بيتقروا من `app/app.json` وبيتتحقق منهم في الـ APK
     نفسه بـ aapt2 (مش أرقام ثابتة قديمة 11/1.1.1).
   - وسم فريد لكل تشغيل: `test-apk-<version>-vc<code>-run<n>-<sha7>` —
     مفيش كتابة فوق release قديم، واسم الـ APK فيه النسخة والـ SHA،
     وجسم الـ release فيه الحجم وSHA-256 والـ commit.
   - فحص مبكر إن سر `GOOGLE_SERVICES_JSON` موجود وJSON سليم،
     و`concurrency` بيمنع بناءين متزامنين، ومهلة 60 دقيقة.
2. **مصدر إعداد واحد**: `app/app.json` هو الأساس الوحيد؛
   `app/app.config.js` بقى طبقة رفيعة فوقه لحقن مسار `google-services.json` بس.
   الإعداد المحسوب مطابق للي قبل الإصلاح حرفيًا ما عدا `versionCode`.
3. **`versionCode: 15` صريح** في `app.json` (النسخة 1.0.0).
   15 = اللي بعد آخر versionCode معروف (vc14) — **لازم تأكيد قبل أي إصدار**
   إنه أكبر من أي رقم على EAS remote أو Play (انظر القرارات تحت).
4. **Scripts**: `npm run typecheck`، `npm test` (اختبار E2EE core مع تنظيف
   المجلد المؤقت)، `npm run check` (التلاتة مع بعض).
5. **يتامى اتشالت** (كلها منسوخة احتياطيًا، حذف قابل للاسترجاع):
   - `app/src/services/economy.ts` — مكررة `levels.ts` وصفر استيراد.
   - `app/assets/splash-icon.png` + مدخلها في `scripts/restore-icon-assets.mjs`
     (الـ splash خلفية سادة من 2026-12-17، فالملف كان بلا مرجع وpostinstall
     كان هيرجّعه؛ اتتحقق إن تشغيل السكربت ما بيرجّعهاش والأيقونات ثابتة).
   - أصوات WhatsApp الثلاثة المحلية (`sound_4_wa_classic`، `sound_5_wa_pop`،
     `sound_6_wa_trio`) — صفر مرجع، وقرار Alex «لا مترجعهم»؛ واتضافت لـ
     `.gitignore` عشان أي دفع شامل ما يرجّعهاش بالغلط. الباقي 7 أصوات.
   - `app/vercel.json` — ميت (الويب اتلغى، والموقع من `site/`).
6. **`eas.json`**: اتنسّق، واتصلّح مكان `autoIncrement` في `production-apk`
   (كان جوه `android` وهو إعداد على مستوى الـ profile).

## حالة البوابة وقت الإصلاح (مش من التعديلات دي)

- `tsc`: كان ناجح في بداية الشغل، وبعدين فرق تانية عدّلت `src` بالتوازي
  فبقى فيه أخطاء حالية في `discover.tsx`/`support.tsx`/`outbox.ts` —
  البوابة هتوقف البناء لحد ما تتظبط (ده شغلها الصح).
- `lint`: خطأين قدام في `src` (`Avatar.tsx:68` refs أثناء render،
  `AuthContext.tsx:196` setState في effect) + تحذيرات — لازم يتصلّحوا
  في `src` قبل ما أي بناء يعدّي البوابة.
- `npm test` (E2EE): ناجح.

## محتاج قرار Alex (ما اتلمسش)

1. **توقيع الإنتاج**: البناء الحالي debug-signed (أسرار keystore على GitHub
   غلط من run #29). الإنتاج محتاج: إصلاح أسرار EAS keystore على GitHub
   أو الاعتماد على EAS build بالتوقيع المُدار + نسخة احتياطية من الـ keystore.
   لحد ما ده يحصل، كل trial لازم uninstall قبل التثبيت.
2. **EAS / versionCode**: `eas.json` فيه `appVersionSource: remote` +
   `autoIncrement` — يعني EAS بيتحكم في الرقم من عنده وبيتجاهل المحلي
   في بناءات EAS، بينما GitHub workflow بيستخدم المحلي (15).
   قرار: مصدر واحد للرقم (remote أو local) وتأكيد إن 15 أكبر من أي رقم مستخدم.
3. **Play**: `submit.production` فاضي — محتاج حساب مطوّر Play ($25، بطاقة شغالة)
   وservice account قبل أي submit.
4. **`site/` منحرف جذريًا عن الحي، و`.well-known` محلي فقط وغير حي**
   — ما اتلمسش عمدًا، ومفيش مزامنة عمياء. ملحوظات للقرار:
   - `apple-app-site-association` فيه placeholder `REPLACE-ME-WITH-APPLE-TEAM-ID`.
   - `assetlinks.json` فيه بصمة SHA-256 لازم تتحقق إنها بصمة keystore الإنتاج
     (مش debug) قبل النشر، وإلا App Links مش هتشتغل.
   - قرار منفصل: أي نسخة من `site/` هي الصح، ومتى تتنشر `.well-known`.
5. **على GitHub لسه**: `AppLoading.tsx` يتيم (محذوف محليًا، موجود على GitHub)
   — يتشال من GitHub في نفس دفعة الرفع الجاية. أيقونات GitHub قديمة ومغطاة
   بـ postinstall، وملفا `android-icon-*` ناقصين من الشجرة وبيتولّدوا من
   سكربت الاستعادة — عند الرفع: يا تترفع الـ PNGs نفسها يا يفضل السكربت.
6. **الرفع نفسه**: مفيش git محلي، و6 ملفات إصلاح محلية غير مدفوعة من قبل
   + تعديلات الملف ده — الرفع يكون دفعة واحدة مدروسة بعد مراجعة،
   مش دفع شامل أعمى (خطر رجوع أصوات WhatsApp اتقفل بـ `.gitignore`،
   بس باقي الانحرافات لسه محتاجة مراجعة ملف ملف).
