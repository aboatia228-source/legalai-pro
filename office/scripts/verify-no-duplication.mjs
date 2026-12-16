// فحص التكرار: كل حاجة ليها مكان واحد معتمد.
// بيقارن الشاشات والدوال والمسارات والإعدادات واللوحات والنصوص، وبيقف البناء
// لو حاجة منها اتكررت في مكانين. التشغيل: node scripts/verify-no-duplication.mjs
// زوّد --report لو عايز تقرير من غير فشل (مرحلة الجرد بس).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT_ONLY = process.argv.includes('--report');
const DIRS = ['src', 'electron', 'server'];
const EXTS = new Set(['.ts', '.tsx', '.cjs', '.mjs', '.js']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'release', '.git']);
// ملفات مولّدة من مصدر واحد: مش نسخة تانية من الكود.
const GENERATED = new Set(['electron/p2p/normalizer.cjs']);
const ALLOWLIST_PATH = path.join(ROOT, 'scripts', 'duplication-allowlist.json');

const allow = fs.existsSync(ALLOWLIST_PATH)
  ? JSON.parse(fs.readFileSync(ALLOWLIST_PATH, 'utf8'))
  : {};
const allowed = (kind, name) => (allow[kind] || []).includes(name);

const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXTS.has(path.extname(entry.name))) out.push(full);
  }
  return out;
};

const files = DIRS.flatMap((d) => (fs.existsSync(path.join(ROOT, d)) ? walk(path.join(ROOT, d)) : []))
  .filter((f) => !GENERATED.has(path.relative(ROOT, f).split(path.sep).join('/')));
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');
const lineOf = (text, index) => text.slice(0, index).split('\n').length;
const source = new Map(files.map((f) => [f, fs.readFileSync(f, 'utf8')]));
const hard = [];
const soft = [];

// ١) الدوال: تعريف على مستوى الملف بالاسم ده في أكتر من ملف.
const FN_PATTERNS = [
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm,
  /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/gm,
  /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?function/gm,
];
const fnHomes = new Map();
for (const [file, text] of source) {
  const seen = new Set();
  for (const pattern of FN_PATTERNS) {
    for (const m of text.matchAll(pattern)) seen.add(m[1] + ':' + lineOf(text, m.index));
  }
  for (const entry of seen) {
    const [name, line] = entry.split(':');
    if (!fnHomes.has(name)) fnHomes.set(name, []);
    fnHomes.get(name).push(`${rel(file)}:${line}`);
  }
}
for (const [name, homes] of fnHomes) {
  if (homes.length > 1 && !allowed('functions', name)) {
    hard.push({ kind: 'دالة', name, homes: homes.sort() });
  }
}

// ٢) الشاشات واللوحات: مكوّن بيتعرض من أكتر من ملف.
const rendered = new Map(); // component -> Set(files)
for (const [file, text] of source) {
  for (const m of text.matchAll(/<([A-Z][\w]*)[\s/>]/g)) {
    if (!rendered.has(m[1])) rendered.set(m[1], new Set());
    rendered.get(m[1]).add(`${rel(file)}:${lineOf(text, m.index)}`);
  }
}
for (const [name, homes] of rendered) {
  const list = [...homes].sort();
  // المكوّن اللي بيتكرر جوّه نفس الملف (زي سكشن بيتعرض كذا مرة) مش تكرار مكان.
  if (new Set(list.map((h) => h.split(':')[0])).size < 2) continue;
  const kind = /(Tab|Screen)$/.test(name) ? 'شاشة' : /(Panel|Section)$/.test(name) ? 'لوحة' : null;
  if (!kind || allowed('components', name)) continue;
  const entry = { kind, name, homes: list };
  if (kind === 'شاشة') hard.push(entry);
  else soft.push(entry);
}

// ٣) المسارات: نفس مسار السيرفر متعرّف مرتين.
const routeHomes = new Map();
for (const [file, text] of source) {
  for (const m of text.matchAll(/app\.(get|post|put|patch|delete|all)\(\s*['"]([^'"]+)['"]/g)) {
    const key = m[1].toUpperCase() + ' ' + m[2];
    if (!routeHomes.has(key)) routeHomes.set(key, []);
    routeHomes.get(key).push(`${rel(file)}:${lineOf(text, m.index)}`);
  }
}
for (const [route, homes] of routeHomes) {
  if (homes.length > 1 && !allowed('routes', route)) hard.push({ kind: 'مسار', name: route, homes: homes.sort() });
}

// ٤) الإعدادات: نفس المفتاح بيتلمس في أكتر من ملف.
const keyHomes = new Map();
for (const [file, text] of source) {
  for (const m of text.matchAll(/['"](legalai[_.][A-Za-z0-9_.:-]+)['"]/g)) {
    if (!keyHomes.has(m[1])) keyHomes.set(m[1], []);
    if (!keyHomes.get(m[1]).includes(rel(file))) keyHomes.get(m[1]).push(rel(file));
  }
}
for (const [key, homes] of keyHomes) {
  if (homes.length > 1 && !allowed('settings', key)) soft.push({ kind: 'إعداد', name: key, homes: homes.sort() });
}

// ٥) النصوص: نفس نص الواجهة حرفيًا في أكتر من ملف.
const textHomes = new Map();
for (const [file, text] of source) {
  for (const m of text.matchAll(/['"]([\u0600-\u06FF][^'"\n]{19,})['"]/g)) {
    const value = m[1].trim();
    if (!textHomes.has(value)) textHomes.set(value, new Set());
    textHomes.get(value).add(rel(file));
  }
}
for (const [value, homes] of textHomes) {
  if (homes.size > 1 && !allowed('text', value)) {
    soft.push({ kind: 'نص', name: value, homes: [...homes].sort() });
  }
}

const print = (title, list) => {
  if (!list.length) return;
  console.log(`\n${title} (${list.length}):`);
  for (const item of list.sort((a, b) => a.name.localeCompare(b.name))) {
    console.log(`  - ${item.kind} «${item.name}» في ${item.homes.length}: ${item.homes.join(' | ')}`);
  }
};

print('تكرار بيمنع البناء', hard);
print('تكرار مطلوب توحيده', soft);
console.log(`\n${files.length} ملف مفحوص. تكرار مانع: ${hard.length}. تكرار للتوحيد: ${soft.length}.`);
if (hard.length && !REPORT_ONLY) {
  console.log('FAIL  فيه تكرار في أكتر من مكان. راجع القائمة فوق.');
  process.exit(1);
}
if (hard.length) console.log('REPORT  فيه تكرار، والفحص في وضع التقرير بس (مش بيفشل).');
else console.log('PASS  كل حاجة في مكان واحد.');
