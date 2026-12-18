'use strict';
/**
 * هوية النسخة: مكتب رئيسي ولا مساعد.
 *
 * قبل كده كانت بتتقرا من package.json جوّه الحزمة، وبعدين من متغير بيئة،
 * وبعدين افتراضي 'main'. بناء المكتب الرئيسي طلع من غير حقل edition، فكان
 * بيشتغل بالافتراضي — وأي متغير بيئة قديم على الجهاز كان بيقلبه مساعد.
 *
 * الترتيب بقى: علامة مكتوبة في الحزمة (resources/edition.json) → package.json
 * → اسم الملف التنفيذي → المتغير → الافتراضي. العلامة أولاً، فمافيش قيمة
 * قديمة على الجهاز تقدر تقلب نسخة مكتب مثبتة صح.
 */
function decideEdition({ marker, editionText, pkg, execPath, env } = {}) {
  const normalize = (value) => String(value ?? '').trim().toLowerCase();
  // ملف نصي مقروء جنب البرنامج: أول كلمة فيه بتقول النسخة، بالعربي أو بالإنجليزي.
  const fromText = (() => {
    const text = normalize(editionText);
    if (!text) return '';
    if (text.startsWith('assistant') || text.includes('المساعد') || text.includes('مساعد')) return 'assistant';
    if (text.startsWith('main') || text.includes('الرئيسي') || text.includes('الرئيسية')) return 'main';
    return '';
  })();
  if (fromText) return fromText;
  const fromMarker = normalize(marker?.edition);
  if (fromMarker === 'assistant' || fromMarker === 'main') return fromMarker;
  const fromPkg = normalize(pkg?.edition);
  if (fromPkg === 'assistant' || fromPkg === 'main') return fromPkg;
  const exe = normalize(require('node:path').basename(String(execPath || '')));
  if (exe.includes('assistant')) return 'assistant';
  if (exe.includes('legal ai pro')) return 'main';
  const fromEnv = normalize(env);
  if (fromEnv === 'assistant' || fromEnv === 'main') return fromEnv;
  return 'main';
}

module.exports = { decideEdition };
