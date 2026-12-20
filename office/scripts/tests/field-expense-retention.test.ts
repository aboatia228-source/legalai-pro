/**
 * المسحة الأسبوعية للمصروفات الميدانية على التليفون:
 * الصف اللي المكتب أكّده بيتشال من الجهاز، واللي ما اتأكدش بيفضل،
 * ومالية المكتب ما بتتلمسش (مفيش أي حذف بيتبعت).
 */
import fs from 'node:fs';
import path from 'node:path';
import { runFieldExpenseSweep, dropLocallyPurged, readPurgedFieldIds, FIELD_PURGE_INTERVAL_MS } from '../../src/lib/fieldExpenseRetention';

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  get length() { return mem.size; },
};

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown) => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + JSON.stringify(detail) : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${JSON.stringify(detail)}`); }
};

const confirmed = { id: 'f_ok', scope: 'field', type: 'expense', amount: 150, approval_status: 'approved', version: 2 };
const unconfirmed = { id: 'f_pending', scope: 'field', type: 'expense', amount: 200, version: 1 };
const officeIncome = { id: 't_income', scope: 'office', type: 'income', amount: 9000, approval_status: 'approved' };
const rows: any[] = [confirmed, unconfirmed, officeIncome];

const day = 24 * 60 * 60 * 1000;
const t0 = Date.now();

// أول تشغيل: بيسجّل البداية بس
const first = runFieldExpenseSweep(rows, t0);
check('أول تشغيل ما بيمسحش حاجة', first.ran === false && first.rows.length === 3, { ran: first.ran, count: first.rows.length });

// قبل الأسبوع: مفيش مسح
const early = runFieldExpenseSweep(rows, t0 + 3 * day);
check('قبل ما يكمل أسبوع: مفيش مسح', early.ran === false && early.rows.length === 3, { ran: early.ran });

// بعد الأسبوع: الصف المؤكد بيتشال، وغير المؤكد بيفضل، ومالية المكتب زي ما هي
const sweep = runFieldExpenseSweep(rows, t0 + FIELD_PURGE_INTERVAL_MS + 1000);
const ids = sweep.rows.map((r: any) => r.id);
check('بعد أسبوع: المسحة اشتغلت', sweep.ran === true, { ran: sweep.ran });
check('بعد أسبوع: الصف المؤكد اتشال من الجهاز', !ids.includes('f_ok'), ids);
check('بعد أسبوع: الصف اللي ما اتأكدش فضل', ids.includes('f_pending'), ids);
check('بعد أسبوع: مالية المكتب ما اتلمستش', ids.includes('t_income'), ids);
check('الصفوف الممسوحة اتسجلت عشان ما ترجعش', readPurgedFieldIds().has('f_ok'), Array.from(readPurgedFieldIds()));

// السحب بيرجّع نفس الصف من المكتب: لازم ما يرجعش للجهاز
const incoming = [confirmed, unconfirmed, officeIncome];
const filtered = dropLocallyPurged(incoming);
check('السحب ما بيرجّعش الصف الممسوح', !filtered.some((r: any) => r.id === 'f_ok'), filtered.map((r: any) => r.id));
check('السحب بيرجّع غير المؤكد والمكتبي', filtered.some((r: any) => r.id === 'f_pending') && filtered.some((r: any) => r.id === 't_income'), filtered.map((r: any) => r.id));

// مفيش أي تعليم حذف بيتبعت للمكتب من ملف المسحة
const source = fs
  .readFileSync(path.join(process.cwd(), 'src/lib/fieldExpenseRetention.ts'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check('ملف المسحة ما بيسجّلش حذف ولا بينادي المكتب', !/recordLocalDeletion|deletedIds|tombstone|fetch\(|\/api\//i.test(source), 'نظيف');

console.log('');
if (failures > 0) { console.log(`${failures} فشل`); process.exitCode = 1; }
else console.log('FIELD_RETENTION_OK — المؤكد بيتشال من التليفون، وغير المؤكد بيفضل، والمكتب زي ما هو');
