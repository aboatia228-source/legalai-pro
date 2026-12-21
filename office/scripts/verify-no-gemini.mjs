/**
 * مفيش Gemini في النسخة اللي بتوصل للمستخدم.
 *
 * القاعدة على الملفات المبنية نفسها مش على المصدر: الـhub المبني
 * (dist/server.cjs) والواجهة المبنية (dist/assets). لو الاسم رجع في أي
 * واحد فيهم، القاعدة بتفشل — يعني الاسم مش هيقدر يظهر في أي رد.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const officeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PATTERN = /gemini|generativelanguage|GEMINI_API_KEY/gi;

function readIfExists(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

const targets = [];
const serverBundle = path.join(officeRoot, 'dist', 'server.cjs');
if (fs.existsSync(serverBundle)) targets.push(serverBundle);
const assetsDir = path.join(officeRoot, 'dist', 'assets');
if (fs.existsSync(assetsDir)) {
  for (const name of fs.readdirSync(assetsDir)) {
    if (name.endsWith('.js')) targets.push(path.join(assetsDir, name));
  }
}
const swFile = path.join(officeRoot, 'dist', 'sw.js');
if (fs.existsSync(swFile)) targets.push(swFile);

if (targets.length === 0) {
  console.log('FAIL  مفيش ملفات مبنية أفحصها — شغّل npm run build الأول');
  console.log('NO_GEMINI_FAILED 0 bundles checked');
  process.exit(1);
}

let failures = 0;
for (const file of targets) {
  const text = readIfExists(file);
  const hits = text.match(PATTERN) || [];
  if (hits.length > 0) {
    failures += 1;
    console.log(`FAIL  ${path.relative(officeRoot, file)} — ${hits.length} ذكر`);
  }
}

if (failures > 0) {
  console.log(`NO_GEMINI_FAILED bundles=${targets.length} with_hits=${failures}`);
  process.exit(1);
}
console.log(`PASS  مفيش Gemini في أي ملف مبني — ${targets.length} ملف`);
console.log(`NO_GEMINI_OK bundles=${targets.length} hits=0`);
