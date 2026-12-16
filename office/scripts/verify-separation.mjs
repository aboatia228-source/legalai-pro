// فحص الفصل: شجرة المكتب ما بتستوردش أي حاجة من برّاها، وما فيها أي شاشة من
// نسخة المساعد. بيفشل البناء لو اتكسر أي شرط.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// fileURLToPath بدل pathname: على ويندوز pathname بيرجّع /D:/a/... فيبقى المسار
// D:\D:\a\... والفحص كان بيفشل قبل ما يبدأ.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIRS = ['src', 'electron', 'server'];
const EXTS = ['.ts', '.tsx', '.cjs', '.mjs', '.js'];
const FORBIDDEN_NAMES = ['DesktopPairingForm', 'PairingScanner', 'PairingSettingsSection'];

const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXTS.includes(path.extname(entry.name))) out.push(full);
  }
  return out;
};

const files = SRC_DIRS.flatMap((dir) => (fs.existsSync(path.join(ROOT, dir)) ? walk(path.join(ROOT, dir)) : []));
files.push(...walk(path.join(ROOT, 'scripts')));
const problems = [];

for (const file of files) {
  const rel = path.relative(ROOT, file);
  for (const name of FORBIDDEN_NAMES) {
    if (rel.includes(name)) problems.push(`ملف من نسخة المساعد داخل الشجرة: ${rel}`);
  }
  const text = fs.readFileSync(file, 'utf8');
  for (const match of text.matchAll(/(?:import[^'"]*from\s*|require\(\s*)['"](\.[^'"]+)['"]/g)) {
    const target = path.resolve(path.dirname(file), match[1]);
    const inside = !path.relative(ROOT, target).startsWith('..');
    if (!inside) problems.push(`import بيطلع برّه الشجرة: ${rel} -> ${match[1]}`);
  }
  if (/\bVITE_APP_EDITION\b/.test(text) || /\bLEGALAI_EDITION\b/.test(text)) {
    problems.push(`مفتاح نسخة جوّه الشجرة: ${rel}`);
  }
}

if (problems.length) {
  console.log('FAIL  فصل الشجرة مكسور:');
  for (const problem of problems) console.log('   ' + problem);
  process.exit(1);
}
console.log(`PASS  ${files.length} ملف في شجرة المكتب، مفيش import برّه الشجرة، ومفيش شاشة من نسخة المساعد.`);
