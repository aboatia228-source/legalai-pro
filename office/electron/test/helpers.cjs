'use strict';
/**
 * أدوات الاختبار المشتركة: مكان واحد لدالة الفحص اللي كل اختبار بيستخدمها،
 * عشان النتيجة تتطبع بنفس الشكل في كل الملفات.
 */
function makeCheck() {
  let failures = 0;
  const check = (name, ok, detail) => {
    if (!ok) failures += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : '  -> ' + JSON.stringify(detail)}`);
  };
  return { check, failures: () => failures };
}

module.exports = { makeCheck };
