# تحديثات OTA — DARKLINK

إصلاحات JavaScript الصغيرة توصل من غير بناء كامل، بس النشر
قرار Alex دايمًا («ارفع») — مفيش نشر تلقائي.

- القنوات: `preview` للتجربة، `production` للناس.
- `runtimeVersion: fingerprint` — التحديث ما يوصلش غير لبناء
  الناتيف بتاعه متوافق فعلًا (مكتبة ناتيف جديدة = بناء جديد).
- الفحص عند الفتح ومن غير تأخير (`fallbackToCacheTimeout: 0`):
  التحديث بيتنزّل في الخلفية ويتفعّل الفتحة اللي بعدها.

## النشر (بعد موافقة Alex بس)
```bash
eas update --channel preview --message "وصف الإصلاح"
# بعد التجربة على الجهاز:
eas update --channel production --message "وصف الإصلاح"
```
