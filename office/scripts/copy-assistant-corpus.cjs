/**
 * ينسخ ملف الموسوعة (19.4 ميجا) لمجلد dist/data عشان نسخة الديسكتوب تلاقيه وقت التشغيل.
 * الملف مش كود ومش بيتحزم في server.cjs — بيتقرأ من القرص أول بحث.
 */
const fs = require('node:fs');
const path = require('node:path');

const source = path.join(__dirname, '..', 'src', 'lib', 'judicial', 'data', 'assistant-corpus.json.gz');
const targetDir = path.join(__dirname, '..', 'dist', 'data');
const target = path.join(targetDir, 'assistant-corpus.json.gz');

if (!fs.existsSync(source)) {
  console.error('ملف الموسوعة مش موجود:', source);
  process.exit(1);
}
fs.mkdirSync(targetDir, { recursive: true });
fs.copyFileSync(source, target);
console.log('assistant corpus ->', target, fs.statSync(target).size, 'bytes');
