// DARKLINK — Metro: inlineRequires بيأجّل تقييم أي موديول لحد
// أول استخدام فعلي، ففتح التطبيق ما يدفعش تكلفة شاشات ومكتبات
// لسه ما اتفتحتش. قابل للتراجع بحذف الملف ده.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.transformer.inlineRequires = true;

module.exports = config;
