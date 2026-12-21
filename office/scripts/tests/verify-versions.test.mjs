#!/usr/bin/env node
/**
 * اختبار فحص النسخة: المصدر واحد، والانحراف الحقيقي يفشل برسالته.
 *
 * كل حالة بتشتغل على نسخة كاملة من الملفات اللي السكربت بيقراها، في مجلد مؤقت،
 * فمفيش أي ملف في المستودع بيتعدل. الفشل لازم يكون بسبب الاختلاف نفسه،
 * مش ENOENT أو ملف غايب.
 *
 * التشغيل من office/:  node scripts/tests/verify-versions.test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const OFFICE = process.cwd();
const SCRIPT = path.join(OFFICE, 'scripts', 'verify-versions.mjs');
const COPIED = [
  ['package.json', 'office/package.json'],
  ['android/app/build.gradle', 'office/android/app/build.gradle'],
  ['src/lib/appVersion.ts', 'office/src/lib/appVersion.ts'],
  ['../tauri/src-tauri/tauri.conf.json', 'tauri/src-tauri/tauri.conf.json'],
];

let checks = 0;
let failures = 0;
const check = (name, ok, detail = '') => {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};

const stage = (name) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `verify-versions-${name}-`));
  fs.mkdirSync(path.join(dir, 'office', 'scripts'), { recursive: true });
  fs.copyFileSync(SCRIPT, path.join(dir, 'office', 'scripts', 'verify-versions.mjs'));
  for (const [from, to] of COPIED) {
    fs.mkdirSync(path.dirname(path.join(dir, to)), { recursive: true });
    fs.copyFileSync(path.join(OFFICE, from), path.join(dir, to));
  }
  return dir;
};
const edit = (dir, file, fn) => {
  const p = path.join(dir, file);
  fs.writeFileSync(p, fn(fs.readFileSync(p, 'utf8')), 'utf8');
};
const run = (dir, args) => {
  try {
    const out = execFileSync(process.execPath, [path.join(dir, 'office', 'scripts', 'verify-versions.mjs'), ...args], { encoding: 'utf8' });
    return { code: 0, out };
  } catch (err) {
    return { code: err.status === undefined ? -1 : err.status, out: String(err.stdout || '') + String(err.stderr || '') };
  }
};
const ARGS = ['--expected-version', '1.1.4', '--expected-code', '160'];
const oneLine = (out, needle) => out.split('\n').find((l) => l.includes(needle)) || '';

// ١) الشجرة الحالية: فحص tauri.conf بيعدّي، ومفيش ENOENT خالص (مفيش اعتماد على electron-builder.json).
const base = stage('base');
const baseRun = run(base, ARGS);
check('١ الشجرة الحالية: بوابة النسخة كلها PASS (exit=0) وفيها فحص tauri.conf.json',
  baseRun.code === 0 && baseRun.out.includes('PASS  tauri.conf.json بياخد النسخة من package.json: ../../office/package.json'),
  `exit=${baseRun.code} | ${oneLine(baseRun.out, 'tauri.conf.json')}`);
check('٢ مفيش ENOENT: مفيش اعتماد على electron-builder.json',
  !baseRun.out.includes('ENOENT') && !baseRun.out.includes('electron-builder.json'),
  `exit=${baseRun.code}`);

// ٣) نسخة ثابتة مكتوبة جوه tauri.conf.json
const literal = stage('literal');
edit(literal, 'tauri/src-tauri/tauri.conf.json', (s) => s.replace('"version": "../../office/package.json"', '"version": "1.1.4"'));
const literalRun = run(literal, ARGS);
check('٣ نسخة ثابتة جوه tauri.conf.json → FAIL بسبب النسخة المكتوبة',
  literalRun.code === 1 && literalRun.out.includes('النسخة مكتوبة ثابتة: 1.1.4'),
  oneLine(literalRun.out, 'النسخة مكتوبة ثابتة') || `exit=${literalRun.code}`);

// ٤) مسار package.json غلط جوه tauri.conf.json
const wrongPath = stage('wrongpath');
edit(wrongPath, 'tauri/src-tauri/tauri.conf.json', (s) => s.replace('../../office/package.json', '../../other/package.json'));
const wrongPathRun = run(wrongPath, ARGS);
check('٤ مسار package.json غلط → FAIL بسبب المسار',
  wrongPathRun.code === 1 && wrongPathRun.out.includes('المسار بيشاور على'),
  oneLine(wrongPathRun.out, 'المسار بيشاور على') || `exit=${wrongPathRun.code}`);

// ٥) رقم نسخة مختلف بين package.json واللي اتبعت للبناء
const different = stage('different');
edit(different, 'office/package.json', (s) => s.replace('"version": "1.1.4"', '"version": "1.1.5"'));
edit(different, 'office/src/lib/appVersion.ts', (s) => s.replace("FALLBACK_VERSION = '1.1.4'", "FALLBACK_VERSION = '1.1.5'").replace("FALLBACK_VERSION = '1.1.0'", "FALLBACK_VERSION = '1.1.5'"));
const differentRun = run(different, ARGS);
check('٥ رقم نسخة مختلف → FAIL بسبب اختلاف الرقم',
  differentRun.code === 1 && differentRun.out.includes('مطلوب 1.1.4 والمستودع 1.1.5'),
  oneLine(differentRun.out, 'مطلوب 1.1.4 والمستودع') || `exit=${differentRun.code}`);

// ٦) الـfallback نفسه: لما الـdefine مش موجود، التصديرات بترجع رقم package.json.
// بنشيل سطور `declare` (TypeScript) ونشغّل نفس الكود في صندوق معزول.
const appVersionSrc = fs.readFileSync(path.join(OFFICE, 'src', 'lib', 'appVersion.ts'), 'utf8');
const appVersionJs = `${appVersionSrc.replace(/^\s*declare const[^\n]*\n/gm, '').replace(/export const /g, 'const ')}
module.exports = { APP_VERSION, APP_VERSION_NUMERIC, APP_VERSION_CODE };`;
const appVersionSandbox = { module: { exports: {} }, exports: {} };
vm.runInNewContext(appVersionJs, appVersionSandbox);
const appVersionMod = appVersionSandbox.module.exports;
check('٦ الـfallback: APP_VERSION_NUMERIC = 1.1.4 من غير define',
  appVersionMod.APP_VERSION_NUMERIC === '1.1.4', String(appVersionMod.APP_VERSION_NUMERIC));
check('٧ الـfallback: APP_VERSION = M-1.1.4 من غير define',
  appVersionMod.APP_VERSION === 'M-1.1.4', String(appVersionMod.APP_VERSION));

// ٨) vite.config.ts بيعرّف الثلاثة، فالحزمة المبنية بتاخد الرقم من البناء مش من الـfallback.
const viteSrc = fs.readFileSync(path.join(OFFICE, 'vite.config.ts'), 'utf8');
const viteBindings = [
  ['releaseVersion بياخد APP_VERSION_NAME أو package.json',
    /const releaseVersion = String\(process\.env\.APP_VERSION_NAME \|\| ''\)\.trim\(\) \|\| pkgVersion;/],
  ['__APP_VERSION__ مربوط بـ releaseVersion',
    /__APP_VERSION__:\s*JSON\.stringify\(releaseVersion\)/],
  ['__APP_DISPLAY_VERSION__ مربوط بـ pkgDisplay أو M-releaseVersion',
    /__APP_DISPLAY_VERSION__:\s*JSON\.stringify\(pkgDisplay \|\| `M-\$\{releaseVersion\}`\)/],
  ['buildNumber بياخد APP_BUILD_NUMBER أو GITHUB_RUN_NUMBER',
    /const buildNumber = String\(process\.env\.APP_BUILD_NUMBER \|\| process\.env\.GITHUB_RUN_NUMBER \|\| '0'\);/],
  ['__APP_BUILD__ مربوط بـ buildNumber',
    /__APP_BUILD__:\s*JSON\.stringify\(buildNumber\)/],
];
for (const [name, pattern] of viteBindings) {
  check(`٨ ${name}`, pattern.test(viteSrc), name);
}

// ٩) الحزمة المبنية: فيها M-1.1.4، ومفيش M-1.1.0 ولا 1.1.0. (البناء بيحصل في CI قبل الفحص ده.)
const distAssets = path.join(OFFICE, 'dist', 'assets');
if (!fs.existsSync(distAssets)) {
  console.log('SKIP ٩ الحزمة المبنية مش موجودة (dist/assets) — الفحص بيتشغّل بعد خطوة البناء في الـCI');
} else {
  const bundle = fs.readdirSync(distAssets).filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join(distAssets, f), 'utf8')).join('\n');
  const count = (needle) => bundle.split(needle).length - 1;
  check('٩ الحزمة المبنية فيها M-1.1.4 ومفيش M-1.1.0 ولا 1.1.0',
    count('M-1.1.4') > 0 && count('M-1.1.0') === 0 && count('1.1.0') === 0,
    `M-1.1.4=${count('M-1.1.4')} M-1.1.0=${count('M-1.1.0')} 1.1.0=${count('1.1.0')}`);
}

// ١٠–١٣) build.gradle: المصدر واحد، وأي انحراف بيتمسك برسالة الفحص نفسها.
const gradleCase = (tag, mutate) => {
  const dir = stage(tag);
  edit(dir, 'office/android/app/build.gradle', mutate);
  const r = run(dir, ARGS);
  return { dir, code: r.code, out: r.out };
};
const gradleLiteral = gradleCase('gradle-literal', (src) => `def pkgVersion = "1.2.55"\n${src}`);
check('١٠ build.gradle بقيمة احتياطية مكتوبة → FAIL بسبب القيمة',
  gradleLiteral.code === 1 && gradleLiteral.out.includes('قيمة احتياطية pkgVersion مكتوبة'),
  oneLine(gradleLiteral.out, 'قيمة احتياطية pkgVersion') || `exit=${gradleLiteral.code}`);
const gradlePath = gradleCase('gradle-path', (src) => src.replace("'../../package.json'", "'../package.json'"));
check('١١ مسار ../package.json الغلط → FAIL بسبب المسار',
  gradlePath.code === 1 && gradlePath.out.includes('مسار غلط ../package.json'),
  oneLine(gradlePath.out, 'مسار غلط') || `exit=${gradlePath.code}`);
const gradleCatch = gradleCase('gradle-catch', (src) => src.replace('throw new GradleException("مش قادر أقرا ${pkgFile} كـJSON: ${err.message}")', ''));
check('١٢ catch فاضي بيبلع الخطأ → FAIL بسبب البلع',
  gradleCatch.code === 1 && gradleCatch.out.includes('catch فاضي بيبلع الخطأ'),
  oneLine(gradleCatch.out, 'catch فاضي') || `exit=${gradleCatch.code}`);
const gradleProp = gradleCase('gradle-prop', (src) => `${src}\nif (project.hasProperty('appVersionCode')) pkgVersionCode = 1\n`);
check('١٣ قراءة من -P → FAIL لأن package.json هو المصدر',
  gradleProp.code === 1 && gradleProp.out.includes('قراءة من -P'),
  oneLine(gradleProp.out, 'قراءة من -P') || `exit=${gradleProp.code}`);
for (const d of [base, literal, wrongPath, different, gradleLiteral.dir, gradlePath.dir, gradleCatch.dir, gradleProp.dir]) {
  try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
}
console.log(`\nعدد الفحوص: ${checks} | ناجح: ${checks - failures} | فاشل: ${failures}`);
console.log(failures === 0 ? 'VERIFY_VERSIONS_OK' : `VERIFY_VERSIONS_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
