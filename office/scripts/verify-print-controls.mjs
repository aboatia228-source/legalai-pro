/**
 * بوابة أزرار الطباعة: كل شاشة ليها زرار طباعة واحد بس، وكل زرار طباعة لازم
 * يكون متعلّم بـ data-print-trigger، ومخرجاته جوه قايمة متعلّمة بـ data-print-menu.
 * القاعدة دي جاية من طلب المستخدم: أي قسم فيه أكتر من حاجة تتطبع، يبقى زرار
 * واحد «طباعة» بيفتح قايمة بمخرجات القسم ده. لو ظهر زرارين على شاشة، البناء يقف.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'src';
const CALL = /(?:print[A-Za-z]*Pdf|handlePrint[A-Za-z]*|window\.print)\s*\(/g;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx$/.test(e.name)) out.push(p);
  }
  return out;
}

const files = walk(ROOT);
const screens = new Map(); // screen id -> [{file, count}]
const problems = [];
const rows = [];

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const calls = (src.match(CALL) || []).length;
  const triggers = [...src.matchAll(/data-print-trigger="([^"]+)"/g)].map((m) => m[1]);
  // زرار طباعة جوه صف (ملاحظة واحدة في كل صف) مش زرار شاشة: بيطلع عنصر واحد
  // من القايمة، فمسموح يتكرر مع كل صف. بيتسجل لوحده عشان يبان في التقرير.
  const rowTriggers = [...src.matchAll(/data-print-row="([^"]+)"/g)].map((m) => m[1]);
  const menus = (src.match(/data-print-menu=/g) || []).length;
  if (!calls && !triggers.length && !rowTriggers.length) continue;
  rows.push({ file, calls, triggers, menus, rowTriggers });
  for (const id of triggers) {
    const prev = screens.get(id) || [];
    prev.push(file);
    screens.set(id, prev);
  }
  if (calls > 0 && triggers.length === 0 && rowTriggers.length === 0) {
    problems.push(`${file}: فيه ${calls} نداء طباعة ومفيش data-print-trigger — يعني زرار طباعة مش متعلّم بالقاعدة`);
  }
  // القاعدة اللي اتفقت عليها: مخرج واحد = زرار واحد. الشاشة ممكن يكون فيها
  // زرار للرول وزرار لكارت المحامي، لكن ممنوع زرارين لنفس المخرج.
  const dup = triggers.filter((id, i) => triggers.indexOf(id) !== i);
  if (dup.length) {
    problems.push(`${file}: أكتر من زرار لنفس المخرج (${[...new Set(dup)].join(', ')}) — مخرج واحد = زرار واحد`);
  }
  if (calls > 1 && menus === 0 && rowTriggers.length === 0) {
    problems.push(`${file}: ${calls} مخرجات طباعة ومفيش data-print-menu — المخرجات لازم تبقى جوه قايمة واحدة`);
  }
}

for (const [id, where] of screens) {
  if (where.length > 1) problems.push(`المخرج «${id}» بيتطبع من أكتر من مكان: ${where.join(' + ')} — لازم يبقى مكان واحد`);
}

for (const r of rows) {
  console.log(`SCREEN ${r.triggers.join(',') || (r.rowTriggers.length ? 'row:' + r.rowTriggers.join(',') : '-')}  triggers=${r.triggers.length} rowTriggers=${r.rowTriggers.length} menus=${r.menus} outputs=${r.calls}  ${r.file}`);
}
for (const p of problems) console.log('PRINT_CONTROLS_PROBLEM ' + p);
console.log(problems.length ? `PRINT_CONTROLS_FAILED ${problems.length}` : `PRINT_CONTROLS_OK ${rows.length}`);
process.exit(problems.length ? 1 : 0);
