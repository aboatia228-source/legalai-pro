import type { CapacitorConfig } from '@capacitor/cli';

/**
 * غلاف أندرويد لنسخة المكتب: نفس الحزمة اللي المكتب بيخدمها (webDir: dist).
 * الموبايل مابيشغّلش سيرفر مكتب: كل نداء /api بيروح لجهاز المكتب على الشبكة
 * الخاصة، والجهاز بياخد دوره وصلاحياته من المكتب عند الربط.
 */
const config: CapacitorConfig = {
  appId: 'com.legalai.lawyerpro.main',
  appName: 'Legal AI Pro',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#030712',
    // لوج الكونسول بيوصل logcat في نسخة release كمان — من غيره أي تشخيص
    // على جهاز حقيقي بيبقى تخمين.
    loggingBehavior: 'debug',
  },
  plugins: {
    CapacitorHttp: { enabled: true },
  },
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
};

export default config;
