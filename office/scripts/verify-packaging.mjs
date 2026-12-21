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
const edges = [];
const mainFiles = walk(path.join(root, 'electron')).filter((f) => f.endsWith('.cjs') || f.endsWith('.js'));
for (const file of mainFiles) {
  const source = fs.readFileSync(file, 'utf8');
  const relFromRoot = path.relative(root, file);
  if (!isPackaged(relFromRoot)) {
    problems.push(`${relFromRoot}: الملف نفسه مش داخل الحزمة`);
    continue;
  }
  // requires نسبية: نص حرفي، أو path.join(__dirname, ...) زي النواة المشتركة.
  const literal = [...source.matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)]
    .map((m) => ({ spec: m[1], label: `require('${m[1]}')` }));
  const joined = [...source.matchAll(/require\(\s*path\.join\(\s*__dirname\s*,([^)]*)\)\s*\)/g)]
    .map((m) => ({
      spec: m[1].split(',').map((part) => part.trim().replace(/^['"]|['"]$/g, '')).join('/'),
      label: `require(path.join(__dirname,${m[1]}))`,
    }));
  for (const { spec, label } of [...literal, ...joined]) {
    const base = path.resolve(path.dirname(file), spec);
    const candidates = [base, `${base}.cjs`, `${base}.js`, `${base}.json`, path.join(base, 'index.js')];
    const target = candidates.find((c) => fs.existsSync(c));
    if (!target) {
      problems.push(`${relFromRoot}: بيطلب ${label} وهو مش موجود في الشجرة`);
      continue;
    }
    const rel = path.relative(root, target);
    edges.push({ from: relFromRoot, to: rel });
    if (!isPackaged(rel)) problems.push(`${relFromRoot}: بيطلب ${label} → ${rel} ومش داخل الحزمة`);
  }
}

// النواة المشتركة: الملف نفسه لازم يكون في التوزيع، والمضيف والـCLI لازم يستدعوها فعلاً.
const coreRel = path.join('electron', 'aiRuntimeCore.cjs');
if (!fs.existsSync(path.join(root, coreRel))) {
  problems.push(`${coreRel}: النواة المشتركة مش موجودة في الشجرة`);
} else {
  if (!isPackaged(coreRel)) problems.push(`${coreRel}: النواة مش داخل ملفات التوزيع`);
  for (const caller of ['electron/aiRuntime.cjs', 'electron/aiRuntimeCli.cjs']) {
    if (!fs.existsSync(path.join(root, caller))) {
      problems.push(`${caller}: مش موجود في الشجرة`);
      continue;
    }
    const usesCore = edges.some(
      (edge) => edge.from.split(path.sep).join('/') === caller && edge.to.split(path.sep).join('/') === 'electron/aiRuntimeCore.cjs',
    );
    if (!usesCore) problems.push(`${caller}: مش بيستدعي النواة electron/aiRuntimeCore.cjs`);
  }
}

if (problems.length > 0) {
  console.error('FAIL  فيه ملفات بتُقرأ وقت التشغيل ومش جوه الحزمة:');
  for (const problem of problems) console.error('  -', problem);
  process.exit(1);
}
console.log(`PASS  ${mainFiles.length} ملف في العملية الرئيسية: كل require نسبي موجود وجوه الحزمة (shared/ وdist/ وelectron/).`);
console.log(`PASS  النواة ${coreRel} جوه ملفات التوزيع ومستدعاة من aiRuntime.cjs وaiRuntimeCli.cjs.`);
