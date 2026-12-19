'use strict';
/**
 * الأساس المشترك لمنفّذي النسخة الاحتياطية (إلكترون وTauri): الكتابة على
 * stdout والقراءة من stdin. مكان واحد، عشان المنفّذين ما يختلفوش في السلوك.
 */
const say = (value) => { process.stdout.write(JSON.stringify(value) + '\n'); };

function readJob(fallback = {}) {
  return new Promise((resolve, reject) => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { raw += chunk; });
    process.stdin.on('end', () => {
      try { resolve(raw.trim() ? JSON.parse(raw) : fallback); } catch (e) { reject(e); }
    });
    process.stdin.on('error', reject);
  });
}

module.exports = { say, readJob };
