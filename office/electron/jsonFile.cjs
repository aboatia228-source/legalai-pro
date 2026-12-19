'use strict';
/**
 * قراءة JSON من ملف — المكان الوحيد للدالة دي في شجرة المكتب.
 * لو الملف مش موجود: بترجع القيمة البديلة لو اتبعتت، وغير كده بترمي الخطأ
 * (الفشل لازم يبان باسمه، مش يتغطى بصمت).
 */
const fs = require('node:fs');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (arguments.length > 1) return fallback;
    throw error;
  }
}

module.exports = { readJson };
