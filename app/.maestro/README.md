# اختبارات Maestro — DARKLINK

تدفقات واجهة حقيقية (فتح، دخول، تنقّل) من غير أي بيانات حقيقية
داخل الملفات: بيانات الدخول بتيجي من متغيرات بيئة وقت التشغيل بس.

## التشغيل (على جهاز/محاكي مثبّت عليه التطبيق)
```bash
# فتح التطبيق وشاشة الدخول بس — من غير حساب
maestro test .maestro/01-launch.yaml

# دخول + تنقّل بين التبويبات الأربعة (حساب اختبار مخصص)
MAESTRO_EMAIL=... MAESTRO_PASSWORD=... maestro test .maestro/02-login-tabs.yaml
```

المعرّفات الثابتة: `login-email`، `login-password`،
`login-submit`، `tab-home`، `tab-chats`، `tab-discover`،
`tab-profile`. ما تغيّرش المعرّفات دي من غير ما تحدّث التدفقات.
