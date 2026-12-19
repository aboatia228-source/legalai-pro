/**
 * الدرس ٥: مفيش اختبار بيدوّر على الحاجة الغلط، ومفيش قاعدة بتعدّي من غير دليل.
 *
 * فحصين:
 * ١) كل سكربت في مصفوفة القواعد بيطبع سطر ختامي *_OK — يعني القاعدة بتقول
 *    إنها عدّت بنفسها، مش السكربت خرج بصفر وخلاص.
 * ٢) مفيش سكربت واجهة بيدوّر بنص جزئي (hasText) من غير exact — ده اللي خلّى
 *    اختبار يختار ٦ عناصر غلط ويقول إن الشاشة بايظة.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const officeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let failures = 0;
const check = (label, ok, detail = '') => {
  if (ok) console.log(`PASS  ${label}`);
  else { failures += 1; console.log(`FAIL  ${label} — ${String(detail).slice(0, 240)}`); }
};

const matrix = fs.readFileSync(path.join(officeRoot, 'scripts/verify-rules.mjs'), 'utf8');
const entries = [...matrix.matchAll(/\['([^']+)',\s*'([^']+)'\]/g)].map((m) => ({ name: m[1], script: m[2].split(/\s+/)[0] }));

const missing = entries.filter((e) => !fs.existsSync(path.join(officeRoot, e.script)));
check('١ كل قاعدة في المصفوفة ليها سكربت موجود', missing.length === 0, missing.map((m) => m.script).join(', '));

const noSentinel = [];
for (const entry of entries) {
  const file = path.join(officeRoot, entry.script);
  if (!fs.existsSync(file)) continue;
  const body = fs.readFileSync(file, 'utf8');
  if (!/_[A-Z]{2,}_OK|_OK\b|OK`/.test(body)) noSentinel.push(entry.script);
}
check('٢ كل سكربت قاعدة بيطبع سطر ختامي *_OK (دليل إنه عدّى بنفسه)', noSentinel.length === 0, noSentinel.join(', '));

const uiTests = fs.readdirSync(path.join(officeRoot, 'scripts/uitest')).filter((f) => f.endsWith('.mjs'));
const loose = [];
for (const name of uiTests) {
  const body = fs.readFileSync(path.join(officeRoot, 'scripts/uitest', name), 'utf8');
  // كل hasText لازم يبقى جنبه exact (true أو false) — الاختيار بالنص الجزئي
  // من غير ما حد يقصده هو اللي اختار ٦ عناصر غلط مرة وقال إن الشاشة بايظة.
  const calls = [...body.matchAll(/\{[^{}]*hasText:[^{}]*\}/g)].map((m) => m[0]);
  if (calls.some((call) => !/exact:\s*(true|false)/.test(call))) { loose.push(name); }
}
check('٣ مفيش سكربت واجهة بيدوّر بنص جزئي من غير exact', loose.length === 0, loose.join(', '));

console.log(failures === 0 ? 'RULES_PROVE_THEMSELVES_OK' : `RULES_PROVE_THEMSELVES_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
