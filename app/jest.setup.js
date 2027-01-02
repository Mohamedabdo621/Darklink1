// محاكاة تخزين الجهاز في الاختبارات فقط.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
