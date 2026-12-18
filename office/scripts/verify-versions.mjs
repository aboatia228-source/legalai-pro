#!/usr/bin/env node
/**
 * رقم الإصدار مصدره واحد: package.json (version + androidVersionCode).
 * الفحص ده بيمنع أي رقم تاني إنه يتسلل: لا في electron-builder، لا في gradle،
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

// 1) electron-builder: مفيش رقم مكتوب، والاسم بياخده من ${version}
const eb = JSON.parse(read('electron-builder.json'));
if (Object.prototype.hasOwnProperty.call(eb, 'version')) fail('electron-builder.json مافيهوش رقم إصدار مكتوب', String(eb.version));
else pass('electron-builder.json مافيهوش رقم مكتوب (بياخده من package.json)');
const artifact = String(eb?.nsis?.artifactName || '');
if (!artifact.includes('${version}')) fail('اسم ملف المثبّت فيه ${version}', artifact || '(فاضي)');
else pass(`اسم المثبّت بياخد النسخة من البناء: ${artifact}`);

// 2) gradle: مفيش رقم مكتوب، وبس بيقرا package.json
const gradle = read('android/app/build.gradle');
const literalCode = gradle.match(/versionCode\s+(\d+)/);
const literalName = gradle.match(/versionName\s+"([^"]*)"/);
if (literalCode) fail('build.gradle مافيهوش versionCode مكتوب', literalCode[1]);
else if (literalName) fail('build.gradle مافيهوش versionName مكتوب', literalName[1]);
else pass('build.gradle بياخد versionCode/versionName من package.json');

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
