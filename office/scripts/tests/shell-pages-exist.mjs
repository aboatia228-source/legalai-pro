/**
 * الدرس ٥ من ناحية الغلاف: كل صفحة بيفتحها الغلاف لازم تكون موجودة في الحزمة.
 * النافذة اللي بتطلب ملف مش موجود بتقع على index.html، وindex.html هو صفحة
 * «تعذّر فتح المكتب» — يعني المستخدم بيشوف خطأ من غير سبب حقيقي.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const mainRs = fs.readFileSync(path.join(root, '../tauri/src-tauri/src/main.rs'), 'utf8');
const pages = [...mainRs.matchAll(/WebviewUrl::App\("([^"]+)"\.into\(\)\)/g)].map((m) => m[1]);
const dir = path.join(root, '../tauri/ui-placeholder');

let failures = 0;
const check = (label, ok, detail = '') => {
  if (ok) console.log(`PASS  ${label}`);
  else { failures += 1; console.log(`FAIL  ${label} — ${detail}`); }
};

check('١ فيه صفحات بيفتحها الغلاف', pages.length > 0, String(pages.length));
const missing = pages.filter((p) => !fs.existsSync(path.join(dir, p)));
check('٢ كل صفحة بيفتحها الغلاف موجودة في ui-placeholder', missing.length === 0, missing.join(', '));

// index.html لازم يفضل صفحة المشكلة: أي صفحة تانية بتقع عليه.
const index = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
check('٣ index.html صفحة مشكلة (مش شاشة إعداد بالغلط)', /تعذّر فتح المكتب/.test(index), 'index.html مش صفحة مشكلة');

console.log(failures === 0 ? 'SHELL_PAGES_OK' : `SHELL_PAGES_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
