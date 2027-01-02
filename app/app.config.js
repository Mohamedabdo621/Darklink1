/* global __dirname */
const fs = require('fs');
const path = require('path');

// google-services.json (Firebase/FCM): on EAS it is injected as the
// GOOGLE_SERVICES_JSON secret file env var (its value is the absolute path
// of the file at build time); locally it lives at the project root.
// Left undefined when absent so prebuild doesn't crash copying a missing file.
const googleServicesFile =
  process.env.GOOGLE_SERVICES_JSON ||
  (fs.existsSync(path.join(__dirname, 'google-services.json'))
    ? path.join(__dirname, 'google-services.json')
    : undefined);

module.exports = {
  expo: {
    android: {
      adaptiveIcon: {
        backgroundColor: '#CCBAF7',
        backgroundImage: './assets/android-icon-background.png',
        foregroundImage: './assets/android-icon-foreground.png',
        monochromeImage: './assets/android-icon-monochrome.png',
      },
      package: 'com.alex.darklink',
      // versionCode محلي 24 (متسق مع app.json). eas.json فيه
      // appVersionSource=remote وautoIncrement للإنتاج، فبناء EAS
      // بياخد الرقم من الخادم (آخره 10) وبيزوّده — الرقم المحلي
      // ما بيتحكمش فيه. قبل بناء الإنتاج لازم الرقم البعيد يتظبط
      // على 20 على الأقل (eas build:version:set) عشان ما يطلعش 11
      // أقل من نسخ تجريبية اتثبتت فعلًا (لحد vc14) فالتثبيت فوقها يفشل.
      versionCode: 24,
      permissions: [
        'android.permission.RECORD_AUDIO',
        'android.permission.CAMERA',
        'android.permission.READ_MEDIA_IMAGES',
        'android.permission.POST_NOTIFICATIONS',
      ],
      predictiveBackGestureEnabled: false,
      // روابط الموقع تفتح التطبيق مباشرة (App Links) — التحقق من
      // /.well-known/assetlinks.json على نفس الدومين.
      intentFilters: [
        {
          action: 'VIEW',
          autoVerify: true,
          data: ['/post', '/u', '/r', '/story'].map((pathPrefix) => ({
            scheme: 'https',
            host: 'darklinkeg.vercel.app',
            pathPrefix,
          })),
          category: ['BROWSABLE', 'DEFAULT'],
        },
      ],
      // الكيبورد بيغيّر مقاس النافذة (مش pan) — مع automaticOffset
      // الدفع بيتحسب من ارتفاع الكيبورد الفعلي على كل جهاز
      softwareKeyboardLayoutMode: 'resize',
      googleServicesFile,
    },
    // تحديثات OTA (إصلاحات JS صغيرة من غير بناء كامل): القناة
    // بتتحدد من eas.json، وruntimeVersion بصمة الناتيف فتحديث
    // ما يوصلش غير لبناء متوافق معاه فعلًا. النشر نفسه بقرار Alex.
    updates: {
      url: 'https://u.expo.dev/7f71e285-fcbd-4d64-9117-4871ac944c71',
      checkAutomatically: 'ON_LOAD',
      fallbackToCacheTimeout: 0,
    },
    runtimeVersion: { policy: 'fingerprint' },
    experiments: {
      baseUrl: '',
      typedRoutes: true,
    },
    extra: {
      eas: {
        projectId: '7f71e285-fcbd-4d64-9117-4871ac944c71',
      },
      supabaseAnonKey: 'sb_publishable_xe_Az5y050MGKVJfjoS57A_yDo-cXY-',
      supabaseUrl: 'https://ofpunbdiqlzevxasfzcw.supabase.co',
      // CAPTCHA: المفتاح العام بس هنا، والسر في Supabase Auth.
      // فاضي = البوابة مقفولة والتطبيق شغال زي ما هو.
      captchaProvider: 'turnstile',
      captchaSiteKey: '',
    },
    icon: './assets/icon.png',
    ios: {
      bundleIdentifier: 'com.alex.darklink',
      supportsTablet: true,
    },
    name: 'DARKLINK',
    orientation: 'portrait',
    plugins: [
      'expo-router',
      [
        'expo-camera',
        {
          cameraPermission: 'يحتاج DARKLINK إلى الكاميرا عشان تصوّر صور تشاركها في المحادثات والقصص.',
          microphonePermission: 'يحتاج DARKLINK إلى الميكروفون بس وقت ما تسجّل رسالة صوتية.',
        },
      ],
      [
        'expo-image-picker',
        {
          cameraPermission: 'يحتاج DARKLINK إلى الكاميرا عشان تصوّر صور تشاركها في المحادثات والقصص.',
          photosPermission: 'يحتاج DARKLINK إلى صورك عشان تبعتها في المحادثات وتحط صورة بروفايل.',
        },
      ],
      [
        'expo-audio',
        {
          microphonePermission: 'يحتاج DARKLINK إلى الميكروفون بس وقت ما تسجّل رسالة صوتية.',
        },
      ],
      'expo-status-bar',
      'expo-speech-recognition',
      'expo-localization',
      [
        'expo-media-library',
        {
          photosPermission: 'يحتاج DARKLINK إلى صورك عشان تنشر قصص ومنشورات.',
          savePhotosPermission: 'يحتاج DARKLINK إذن يحفظ الصور في معرضك.',
        },
      ],
      [
        'expo-notifications',
        {
          color: '#a855f7',
          icon: './assets/notification-icon.png',
          sounds: [
            './assets/sounds/sound_1_calm.wav',
            './assets/sounds/sound_2_pop.wav',
            './assets/sounds/sound_3_rising.wav',
            './assets/sounds/sound_7_bird.wav',
            './assets/sounds/sound_8_bell.wav',
            './assets/sounds/sound_9_knock.wav',
            './assets/sounds/sound_10_sparkle.wav',
          ],
        },
      ],
      'expo-secure-store',
      'expo-sharing',
      ['expo-sqlite', { useSQLCipher: true }],
      'expo-font',
      'expo-asset',
      'expo-image',
      [
        'expo-splash-screen',
        {
          backgroundColor: '#FBFAFD',
          image: './assets/splash-icon.png',
          dark: {
            image: './assets/splash-icon.png',
            backgroundColor: '#0B0B12',
          },
          imageWidth: 200,
          resizeMode: 'contain',
        },
      ],
      './plugins/withPhotoEditorTheme.js',
      [
        'react-native-audio-api',
        { iosBackgroundMode: false, androidForegroundService: false, androidPermissions: [] },
      ],
    ],
    scheme: 'darklink',
    slug: 'darklink',
    splash: {
      backgroundColor: '#0B0B12',
      image: './assets/splash-icon.png',
      resizeMode: 'contain',
    },
    userInterfaceStyle: 'dark',
    version: '1.2.0',
    web: {
      favicon: './assets/favicon.png',
    },
    owner: 'mohamed12112',
  },
};
