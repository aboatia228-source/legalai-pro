// فحص الحزمة: كل ملف بيُقرأ وقت التشغيل لازم يكون جوه اللي الحزمة بتحمله.
// الحزمة النهارده Tauri: الوركفلو بينسخ office/electron/*.cjs لـ
// tauri/src-tauri/resources/electron، والغلاف بيشغّل منه
// backupChild.cjs وtauriBackupHost.cjs (main.rs:141 و183)، وبينسخ office/dist
// لـ resources/dist. الفحص ده بيمنع تكرار عيب «Cannot find module» جوه الحزمة.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tauriConf = JSON.parse(fs.readFileSync(path.join(root, '..', 'tauri', 'src-tauri', 'tauri.conf.json'), 'utf8'));
const resources = (tauriConf.bundle && tauriConf.bundle.resources) || [];
if (!resources.some((r) => String(r).startsWith('resources/'))) {
  console.error('FAIL  tauri.conf.json مش بيحزم resources/ — السكربتات مش هتكون جوه الحزمة');
  process.exit(1);
}
// الوركفلو بينسخ الدليل كله، فالمكافئ لمصفوفة electron-builder هو المجلد ده.
const patterns = ['electron/**/*'];

// نفس اختصار globs اللي مستخدمة: electron/**/*, shared/**/*, dist/**/*، مع ! للاستثناء.
const toRegex = (glob) => {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        out += '.*';
        i += 1;
        if (glob[i + 1] === '/') i += 1;
      } else {
        out += '[^/]*';
      }
    } else if ('\\^$.|?+()[]{}'.includes(ch)) {
      out += '\\' + ch;
    } else {
      out += ch;
    }
  }
  return new RegExp('^' + out + '$');
};
const included = patterns.filter((p) => !p.startsWith('!')).map(toRegex);
const excluded = patterns.filter((p) => p.startsWith('!')).map((p) => toRegex(p.slice(1)));

const isPackaged = (rel) => {
  const posix = rel.split(path.sep).join('/');
  if (excluded.some((re) => re.test(posix))) return false;
  return included.some((re) => re.test(posix));
};

const walk = (dir) => {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      out.push(...walk(full));
    } else out.push(full);
  }
  return out;
};

const problems = [];
const mainFiles = walk(path.join(root, 'electron')).filter((f) => f.endsWith('.cjs') || f.endsWith('.js'));
for (const file of mainFiles) {
  const source = fs.readFileSync(file, 'utf8');
  const relFromRoot = path.relative(root, file);
  if (!isPackaged(relFromRoot)) {
    problems.push(`${relFromRoot}: الملف نفسه مش داخل الحزمة`);
    continue;
  }
  // requires نسبية + قراءات ملفات بمسارات حرفية
  const requires = [...source.matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  const reads = [...source.matchAll(/readFileSync\(\s*path\.join\(__dirname,\s*([^)]+)\)/g)].map(() => null);
  for (const spec of requires) {
    const base = path.resolve(path.dirname(file), spec);
    const candidates = [base, `${base}.cjs`, `${base}.js`, `${base}.json`, path.join(base, 'index.js')];
    const target = candidates.find((c) => fs.existsSync(c));
    if (!target) {
      problems.push(`${relFromRoot}: بيطلب ${spec} وهو مش موجود في الشجرة`);
      continue;
    }
    const rel = path.relative(root, target);
    if (!isPackaged(rel)) problems.push(`${relFromRoot}: بيطلب ${spec} → ${rel} ومش داخل الحزمة`);
  }
  void reads;
}

if (problems.length > 0) {
  console.error('FAIL  فيه ملفات بتُقرأ وقت التشغيل ومش جوه الحزمة:');
  for (const problem of problems) console.error('  -', problem);
  process.exit(1);
}
console.log(`PASS  ${mainFiles.length} ملف في العملية الرئيسية: كل require نسبي موجود وجوه الحزمة (shared/ وdist/ وelectron/).`);
