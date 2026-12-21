#!/usr/bin/env node
/**
 * رقم الإصدار مصدره واحد: package.json (version + androidVersionCode).
 * الفحص ده بيمنع أي رقم تاني إنه يتسلل: لا في tauri.conf، لا في gradle،
 * لا في نص احتياطي جوه الشاشة، ولا بين اللي اتبعت للبناء واللي في المستودع.
 *
 * الاستخدام:
 *   node scripts/verify-versions.mjs
 *   node scripts/verify-versions.mjs --expected-version 1.2.26 --expected-code 129
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const args = process.argv.slice(2);
const argOf = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? String(args[i + 1] || '').trim() : '';
};

const failures = [];
const pass = (label) => console.log(`PASS  ${label}`);
const fail = (label, detail) => {
  failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
  console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
};

const pkg = JSON.parse(read('package.json'));
const version = String(pkg.version || '').trim();
const code = Number(pkg.androidVersionCode || 0);

if (!/^\d+\.\d+\.\d+$/.test(version)) fail('package.json فيه رقم إصدار صحيح', version || '(فاضي)');
else pass(`package.json هو المصدر: version=${version}, androidVersionCode=${code}`);

// 1) tauri.conf.json: النسخة بتتقرا من package.json نفسه، مش مكتوبة ثابتة.
const TAURI_CONF = path.join(root, '..', 'tauri', 'src-tauri', 'tauri.conf.json');
const PACKAGE_JSON = path.join(root, 'package.json');
let conf = null;
try {
  conf = JSON.parse(fs.readFileSync(TAURI_CONF, 'utf8'));
} catch (err) {
  fail('tauri.conf.json موجود ومقروء', String((err && err.message) || err));
}
if (conf) {
  const confVersion = conf.version;
  if (typeof confVersion !== 'string' || !confVersion.trim()) {
    fail('tauri.conf.json بياخد النسخة من package.json', '(مفيش version)');
  } else if (/^\d+\.\d+\.\d+$/.test(confVersion.trim())) {
    fail('tauri.conf.json بياخد النسخة من package.json', `النسخة مكتوبة ثابتة: ${confVersion}`);
  } else {
    const resolved = path.resolve(path.dirname(TAURI_CONF), confVersion.trim());
    if (resolved !== PACKAGE_JSON) {
      fail('tauri.conf.json بياخد النسخة من package.json', `المسار بيشاور على ${resolved}`);
    } else {
      pass(`tauri.conf.json بياخد النسخة من package.json: ${confVersion}`);
    }
  }
}

// 2) gradle: بيقرا office/package.json بس — مسار صح، مفيش بلع للأخطاء، ومفيش رقم مكتوب بإيد.
const gradle = read('android/app/build.gradle');
const gradleMust = [
  ['بيقرا ../../package.json من office/android/app', /file\(\s*'\.\.\/\.\.\/package\.json'\s*\)/],
  ['البناء بيفشل بصوت عالي لو الملف غايب أو بايظ', /throw new GradleException/],
];
const gradleMustNot = [
  ['مسار غلط ../package.json', /file\(\s*'\.\.\/package\.json'\s*\)/],
  ['catch فاضي بيبلع الخطأ', /catch\s*\([^)]*\)\s*\{\s*\}/],
  ['قيمة احتياطية pkgVersion مكتوبة', /\bpkgVersion\s*=\s*['"]/],
  ['قيمة احتياطية pkgVersionCode مكتوبة', /\bpkgVersionCode\s*=\s*\d+/],
  ['versionCode/versionName بأرقام مكتوبة', /\bversionCode\s+\d+|\bversionName\s+"/],
  ['قراءة من -P (package.json هو المصدر)', /hasProperty\(\s*'appVersion(Code|Name)'\s*\)/],
];
for (const [name, pattern] of gradleMust) {
  if (pattern.test(gradle)) pass(`build.gradle: ${name}`);
  else fail(`build.gradle: ${name}`);
}
for (const [name, pattern] of gradleMustNot) {
  if (pattern.test(gradle)) fail(`build.gradle مافيهوش ${name}`, name);
  else pass(`build.gradle مافيهوش ${name}`);
}

// 3) النص الاحتياطي جوه الشاشة = نفس الرقم
const appVersion = read('src/lib/appVersion.ts');
const fallback = appVersion.match(/FALLBACK_VERSION\s*=\s*'([^']+)'/);
if (!fallback || fallback[1] !== version) fail('FALLBACK_VERSION جوه appVersion.ts مطابق', fallback?.[1] || '(مش موجود)');
else pass(`FALLBACK_VERSION مطابق للنسخة: ${fallback[1]}`);

// 4) اللي اتبعت للبناء = اللي في المستودع
const expectedVersion = argOf('expected-version');
const expectedCode = argOf('expected-code');
if (expectedVersion && expectedVersion !== version) fail('النسخة المطلوبة للبناء مطابقة لـpackage.json', `مطلوب ${expectedVersion} والمستودع ${version}`);
else if (expectedVersion) pass(`النسخة المطلوبة للبناء مطابقة: ${expectedVersion}`);
if (expectedCode && Number(expectedCode) !== code) fail('versionCode المطلوب للبناء مطابق لـpackage.json', `مطلوب ${expectedCode} والمستودع ${code}`);
else if (expectedCode) pass(`versionCode المطلوب للبناء مطابق: ${expectedCode}`);

if (failures.length) {
  console.error(`\n${failures.length} فشل في فحص الإصدار:`);
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
console.log(`\nALL PASS  نسخة واحدة: ${version} (androidVersionCode ${code})`);
