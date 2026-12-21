/**
 * نسخة التطبيق المعروضة على شاشات الربط/الدخول.
 *
 * القيم بتيجي وقت البناء من package.json ورقم البناء اللي بيتمرر للـworkflow
 * (versionCode في أندرويد، رقم تشغيل البناء في الديسكتوب) — مش مكتوبة بخط اليد،
 * عشان الشاشة ما تقولش رقم قديم والتطبيق يبقى حاجة تانية.
 */
declare const __APP_VERSION__: string | undefined;
declare const __APP_DISPLAY_VERSION__: string | undefined;
declare const __APP_BUILD__: string | number | undefined;

const FALLBACK_VERSION = '1.1.4';
const FALLBACK_DISPLAY = 'M-1.1.4';

// الرقم الرقمي (1.1.4) للفحص والمقارنة، والمعروض (M-1.1.4) للشاشات.
export const APP_VERSION_NUMERIC =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? String(__APP_VERSION__) : FALLBACK_VERSION;

export const APP_VERSION =
  typeof __APP_DISPLAY_VERSION__ !== 'undefined' && __APP_DISPLAY_VERSION__
    ? String(__APP_DISPLAY_VERSION__)
    : FALLBACK_DISPLAY;

export const APP_VERSION_CODE = (() => {
  if (typeof __APP_BUILD__ === 'undefined' || __APP_BUILD__ === null || __APP_BUILD__ === '') return 0;
  const n = Number(__APP_BUILD__);
  return Number.isFinite(n) ? n : 0;
})();
