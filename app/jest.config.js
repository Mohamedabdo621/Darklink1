// DARKLINK — اختبارات شاشات للمطور فقط (React Native Testing Library).
// لا تدخل في حزمة التطبيق ولا تغيّر أي سلوك للمستخدم.
module.exports = {
  preset: 'jest-expo',
  testMatch: ['**/src/__tests__/**/*.test.tsx'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
};
