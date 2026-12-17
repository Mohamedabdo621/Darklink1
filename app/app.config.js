/* global __dirname */
const fs = require('fs');
const path = require('path');

// مصدر إعداد واحد: app.json هو الأساس الوحيد لكل إعدادات Expo
// (الاسم، النسخة، versionCode، الأيقونات، الـ plugins...).
// الملف ده طبقة ديناميكية رفيعة فوقه لحاجة واحدة بس: مسار
// google-services.json، لأنه بيختلف حسب بيئة البناء:
// - على EAS بيتحقن كـ secret file env var (قيمته المسار المطلق وقت البناء)
// - محليًا موجود في جذر المشروع
// - لو مش موجود يبقى undefined عشان الـ prebuild ما يقعش وهو بينسخ ملف غايب
// أي تعديل إعدادات يتعمل في app.json بس — ما تكررش قيم هنا.
const base = require('./app.json');

const googleServicesFile =
  process.env.GOOGLE_SERVICES_JSON ||
  (fs.existsSync(path.join(__dirname, 'google-services.json'))
    ? path.join(__dirname, 'google-services.json')
    : undefined);

module.exports = {
  expo: {
    ...base.expo,
    android: {
      ...base.expo.android,
      googleServicesFile,
    },
  },
};
