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
      permissions: [
        'android.permission.RECORD_AUDIO',
        'android.permission.CAMERA',
        'android.permission.READ_MEDIA_IMAGES',
        'android.permission.READ_MEDIA_VIDEO',
        'android.permission.POST_NOTIFICATIONS',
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
            './assets/sounds/sound-1-calm.wav',
            './assets/sounds/sound-2-pop.wav',
            './assets/sounds/sound-3-rising.wav',
            './assets/sounds/sound-4-wa-classic.wav',
            './assets/sounds/sound-5-wa-pop.wav',
            './assets/sounds/sound-6-wa-trio.wav',
            './assets/sounds/sound-7-bird.wav',
            './assets/sounds/sound-8-bell.wav',
            './assets/sounds/sound-9-knock.wav',
            './assets/sounds/sound-10-sparkle.wav',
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
          backgroundColor: '#07010d',
          image: './assets/splash-icon.png',
          imageWidth: 200,
          resizeMode: 'contain',
        },
      ],
    ],
    scheme: 'darklink',
    slug: 'darklink',
    splash: {
      backgroundColor: '#07010d',
      image: './assets/splash-icon.png',
      resizeMode: 'contain',
    },
    userInterfaceStyle: 'dark',
    version: '1.0.0',
    web: {
      favicon: './assets/favicon.png',
    },
    owner: 'mohamed12112',
  },
};
