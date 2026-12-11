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
        backgroundColor: '#07010d',
        foregroundImage: './assets/android-icon-foreground.png',
      },
      package: 'com.alex.darklink',
      // Explicit 12 for the GitHub Actions Gradle build (last EAS build was vc10;
      // eas.json remote autoIncrement only applies to EAS cloud builds, which are
      // forbidden for this round — the GH build reads versionCode from here).
      // NOTE: app.config.js overrides app.json — bump the version HERE (and in
      // app.json) for every trial, or the built APK keeps the old versionCode.
      versionCode: 12,
      permissions: [
        'android.permission.RECORD_AUDIO',
        'android.permission.CAMERA',
        'android.permission.READ_MEDIA_IMAGES',
        'android.permission.READ_MEDIA_VIDEO',
        'android.permission.POST_NOTIFICATIONS',
        'android.permission.REQUEST_INSTALL_PACKAGES',
      ],
      intentFilters: [
        {
          action: 'VIEW',
          autoVerify: true,
          data: [
            {
              scheme: 'https',
              host: 'darklinkeg.vercel.app',
              pathPrefix: '/post/',
            },
            {
              scheme: 'https',
              host: 'darklinkeg.vercel.app',
              pathPrefix: '/r/',
            },
          ],
          category: ['BROWSABLE', 'DEFAULT'],
        },
      ],
      predictiveBackGestureEnabled: false,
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
      associatedDomains: ['applinks:darklinkeg.vercel.app'],
      bundleIdentifier: 'com.alex.darklink',
      supportsTablet: true,
    },
    name: 'DARKLINK',
    orientation: 'portrait',
    plugins: [
      'expo-router',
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
      'expo-font',
      'expo-asset',
      'expo-image',
      [
        'expo-splash-screen',
        {
          backgroundColor: '#080711',
          image: './assets/splash.jpg',
          resizeMode: 'cover',
        },
      ],
    ],
    scheme: 'darklink',
    slug: 'darklink',
    splash: {
      backgroundColor: '#080711',
      image: './assets/splash.jpg',
      resizeMode: 'cover',
    },
    userInterfaceStyle: 'dark',
    version: '1.1.2',
    web: {
      favicon: './assets/favicon.png',
    },
    owner: 'mohamed12112',
  },
};
