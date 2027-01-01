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
      versionCode: 20,
      permissions: [
        'android.permission.RECORD_AUDIO',
        'android.permission.CAMERA',
        'android.permission.READ_MEDIA_IMAGES',
        'android.permission.POST_NOTIFICATIONS',
      ],
      predictiveBackGestureEnabled: false,
      // الكيبورد بيغيّر مقاس النافذة (مش pan) — مع automaticOffset
      // الدفع بيتحسب من ارتفاع الكيبورد الفعلي على كل جهاز
      softwareKeyboardLayoutMode: 'resize',
      googleServicesFile,
    },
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
          cameraPermission: 'DARKLINK needs camera access so you can take photos to share in chats.',
          microphonePermission: 'DARKLINK needs microphone access only while you record a voice note.',
        },
      ],
      [
        'expo-image-picker',
        {
          cameraPermission: 'DARKLINK needs camera access so you can take photos and videos to share.',
          photosPermission: 'DARKLINK needs access to your photos so you can send them in chats and set a profile picture.',
        },
      ],
      [
        'expo-audio',
        {
          microphonePermission: 'DARKLINK needs microphone access only while you record a voice note.',
        },
      ],
      'expo-status-bar',
      'expo-localization',
      'expo-video',
      [
        'expo-media-library',
        {
          photosPermission: 'DARKLINK needs access to your photos and videos so you can post reels and stories.',
          savePhotosPermission: 'DARKLINK needs permission to save media to your gallery.',
        },
      ],
      [
        'expo-notifications',
        {
          color: '#a855f7',
          icon: './assets/notification-icon.png',
          largeIcon: './assets/icon.png',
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
