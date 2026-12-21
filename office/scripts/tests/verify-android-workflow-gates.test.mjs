#!/usr/bin/env node
/**
 * اختبارات بوابات مسار الـAPK الموقّع (android-apk-main.yml + build.gradle).
 *
 * كل اختبار هنا بيشتغل على الملف الحقيقي، ومش بيعتمد على أي مكتبة خارجية.
 * الاختبارات السلوكية بتشغّل نفس أوامر الخطوة اللي في الـworkflow في مجلد مؤقت
 * وبتحقن `node` مزيّف بيرجع كود فشل، عشان تثبت إن الفشل بيوصل للـworkflow.
 *
 * اختبار التوقيع بيحتاج Gradle/Groovy (متغير GROOVY_CP): من غيره بيتطبع SKIP
 * صريح، لأن ادعاء إنه اشتغل وهو ما اشتغلش أسوأ من إنه ما اشتغلش.
 *
 * الاستخدام: node scripts/tests/verify-android-workflow-gates.test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OFFICE = path.resolve(HERE, '..', '..');
const REPO = path.resolve(OFFICE, '..');
const WF_PATH = path.join(REPO, '.github', 'workflows', 'android-apk-main.yml');
const GRADLE_PATH = path.join(OFFICE, 'android', 'app', 'build.gradle');
const CERT_PIN = '592a8a3830c30d46c4fd27fcc52d8796cff89b68c98bfc7f214710dcb6fd6c87';

const wf = fs.readFileSync(WF_PATH, 'utf8');
const gradle = fs.readFileSync(GRADLE_PATH, 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(OFFICE, 'package.json'), 'utf8'));

let failed = 0;
const pass = (label) => console.log(`PASS  ${label}`);
const fail = (label, detail) => { failed += 1; console.log(`FAIL  ${label}${detail ? `\n      ${detail}` : ''}`); };
const skip = (label, why) => console.log(`SKIP  ${label} (${why})`);
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `gates-${name}-`));

/** سكربت خطوة بالاسم، من غير إزاحة YAML. */
const stepScript = (name) => {
  const lines = wf.split('\n');
  const start = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  if (start < 0) throw new Error(`الخطوة مش موجودة: ${name}`);
  let i = start + 1;
  let inline = null;
  while (i < lines.length) {
    if (/^\s+- name:/.test(lines[i])) throw new Error(`الخطوة ${name} مالهاش run`);
    const m = lines[i].match(/^\s+run:\s*(.*)$/);
    if (m) { inline = m[1].trim(); break; }
    i += 1;
  }
  if (i >= lines.length) throw new Error(`الخطوة ${name} مالهاش run`);
  if (inline && inline !== '|' && inline !== '>') return inline;
  const baseIndent = lines[i].match(/^\s*/)[0].length + 2;
  const out = [];
  for (let j = i + 1; j < lines.length; j += 1) {
    const line = lines[j];
    if (line.trim() === '') { out.push(''); continue; }
    if (line.match(/^\s*/)[0].length < baseIndent) break;
    out.push(line.slice(baseIndent));
  }
  return out.join('\n');
};

/** بلوك Groovy بالكامل من أول علامة لآخر قوس متوازن. */
const braceBlock = (text, marker) => {
  const start = text.indexOf(marker);
  if (start < 0) return '';
  let depth = 0;
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return '';
};

// ───────────────────────────────────────────────────────────────
// ١) فحص الأرقام: الفشل لازم يوقف الـworkflow
// ───────────────────────────────────────────────────────────────
console.log('\n== ١) بوابة فحص الأرقام ==');

if (/\|\|\s*true/.test(stepScript('فحص الأرقام على الشاشات المرسومة'))) {
  fail('خطوة فحص الأرقام فيها || true (الفشل بيتحوّل لتحذير)');
} else {
  pass('خطوة فحص الأرقام مفيهاش || true');
}

if (/continue-on-error\s*:\s*true/.test(wf)) fail('الـworkflow فيه continue-on-error: true');
else pass('مفيش continue-on-error في الـworkflow');

{
  const script = stepScript('فحص الأرقام على الشاشات المرسومة');
  const runWith = (nodeExit) => {
    const dir = tmp('digits');
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    // node مزيّف: بيرجع كود الفشل اللي بنحدده، وبيكتب نفس رسالة السكربت الحقيقي.
    fs.writeFileSync(path.join(bin, 'node'), `#!/bin/sh\necho "FAIL  فيه أرقام عربية-هندية: src/x.ts:1  رقم عربي-هندي في الكود"\nexit ${nodeExit}\n`, { mode: 0o755 });
    return spawnSync('bash', ['-c', script], {
      cwd: dir,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      encoding: 'utf8',
    });
  };

  const bad = runWith(1);
  if (bad.status !== 0) pass(`فحص الأرقام الفاشل بيفشّل الخطوة (exit=${bad.status})`);
  else fail('فحص الأرقام الفاشل عدّى بنجاح', `exit=${bad.status} stdout=${JSON.stringify(bad.stdout)}`);

  const good = runWith(0);
  if (good.status === 0) pass('فحص الأرقام الناجح بيعدّي (مفيش فشل وهمي)');
  else fail('فحص الأرقام الناجح فشل', `exit=${good.status} stderr=${JSON.stringify(good.stderr)}`);
}

// ───────────────────────────────────────────────────────────────
// ١.٥) حماية الفرع: main مستحيل يبني إصدار
// ───────────────────────────────────────────────────────────────
console.log('\n== ١.٥) حماية الفرع ==');
{
  let script = null;
  try {
    script = stepScript('حماية الفرع — ممنوع بناء إصدار من فرع مش معتمد');
  } catch (err) {
    fail('مفيش خطوة حماية فرع', String(err.message));
  }
  if (script) {
    const first = wf.split('\n').findIndex((l) => l.trim() === '- name: حماية الفرع — ممنوع بناء إصدار من فرع مش معتمد');
    const checkout = wf.split('\n').findIndex((l) => l.trim() === '- name: سحب الكود');
    if (first >= 0 && first < checkout) pass('حماية الفرع أول خطوة قبل سحب الكود');
    else fail('حماية الفرع مش أول خطوة');

    const runRef = (ref) => spawnSync('bash', ['-c', script], {
      env: { ...process.env, REF_NAME: ref },
      encoding: 'utf8',
    });
    const cases = [
      ['main', 1, 'main'],
      ['android-1.1.4', 0, null],
      ['android-1.2.60', 0, null],
      ['feature/x', 1, 'مش فرع إصدار معتمد'],
      ['review/signing-gates-8839000', 1, 'مش فرع إصدار معتمد'],
    ];
    for (const [ref, wantStatus, mustSay] of cases) {
      const r = runRef(ref);
      const said = `${r.stdout || ''}${r.stderr || ''}`;
      if (r.status === wantStatus && (!mustSay || said.includes(mustSay))) {
        pass(`فرع ${ref}: exit=${r.status}${mustSay ? ` والرسالة فيها «${mustSay}»` : ''}`);
      } else {
        fail(`فرع ${ref}: متوقع exit=${wantStatus} وطلع ${r.status}`, said.slice(0, 200));
      }
    }
  }
}

// ───────────────────────────────────────────────────────────────
// ٢) مصدر النسخة: مفيش تجاوز من الـdispatch
// ───────────────────────────────────────────────────────────────
console.log('\n== ٢) مصدر النسخة ==');

{
  const onBlock = wf.slice(wf.indexOf('\non:'), wf.indexOf('\njobs:'));
  if (/inputs\s*:/.test(onBlock)) fail('لسه فيه inputs في workflow_dispatch', onBlock);
  else pass('workflow_dispatch مفيهوش inputs');

  if (/github\.event\.inputs/.test(wf)) fail('لسه فيه قراءة من github.event.inputs');
  else pass('مفيش أي قراءة من github.event.inputs');

  if (/\bpush\s*:/.test(onBlock) || /\bschedule\s*:/.test(onBlock)) fail('فيه trigger تاني غير workflow_dispatch');
  else pass('التشغيل بـworkflow_dispatch بس');
}

{
  // الاختبار السلوكي: نشغّل خطوة النسخة في مجلد فيه package.json، وبنحقن
  // مدخلات dispatch في البيئة عشان نشوف هل بتأثر على الناتج.
  let script = null;
  try {
    script = stepScript('تحديد النسخة من package.json (المصدر الوحيد)');
  } catch (err) {
    fail('مفيش خطوة نسخة بتقرا من package.json بس', String(err.message));
  }
  if (script) {
  const runVersion = (extraEnv) => {
    const dir = tmp('ver');
    fs.mkdirSync(path.join(dir, 'office'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'office', 'package.json'), JSON.stringify({ version: pkg.version, androidVersionCode: pkg.androidVersionCode }));
    const outFile = path.join(dir, 'github_output');
    fs.writeFileSync(outFile, '');
    const res = spawnSync('bash', ['-c', script], {
      cwd: dir,
      env: { ...process.env, GITHUB_OUTPUT: outFile, ...extraEnv },
      encoding: 'utf8',
    });
    return { res, output: fs.readFileSync(outFile, 'utf8') };
  };

  const plain = runVersion({});
  const expected = `version_name=${pkg.version}`;
  const expectedCode = `version_code=${pkg.androidVersionCode}`;
  if (plain.res.status === 0 && plain.output.includes(expected) && plain.output.includes(expectedCode)) {
    pass(`النسخة بتتقرا من package.json: ${pkg.version} / vc${pkg.androidVersionCode}`);
  } else {
    fail('خطوة النسخة ما طلعتش قيم package.json', `exit=${plain.res.status} out=${JSON.stringify(plain.output)} err=${JSON.stringify(plain.res.stderr)}`);
  }

  const injected = runVersion({
    INPUT_VERSION_NAME: '9.9.9',
    INPUT_VERSION_CODE: '999',
    VERSION_NAME: '9.9.9',
    VERSION_CODE: '999',
    GITHUB_EVENT_PATH: '/dev/null',
  });
  if (injected.output.includes(expected) && injected.output.includes(expectedCode) && !injected.output.includes('9.9.9')) {
    pass('حقن مدخلات نسخة في البيئة مش بيغيّر الناتج');
  } else {
    fail('الناتج اتغيّر بحقن مدخلات نسخة', JSON.stringify(injected.output));
  }
  }
}

// ───────────────────────────────────────────────────────────────
// ٣) التوقيع: فشل مغلق، ومفيش release غير موقّع
// ───────────────────────────────────────────────────────────────
console.log('\n== ٣) توقيع الإصدار ==');

const must = [
  ['build.gradle بيرمي GradleException في إعدادات التوقيع', /signingConfigs\s*\{[\s\S]*?throw new GradleException[\s\S]*?buildTypes\s*\{/],
  ['build.gradle بيقرا الأربعة متغيرات', /ANDROID_KEYSTORE_PATH[\s\S]*ANDROID_KEYSTORE_PASSWORD[\s\S]*ANDROID_KEY_ALIAS[\s\S]*ANDROID_KEY_PASSWORD/],
  ['release بياخد signingConfigs.release من غير شرط', /release\s*\{[\s\S]*?signingConfig signingConfigs\.release[\s\S]*?minifyEnabled/],
];
const mustNot = [
  ['شرط if (ksPath) بيسمح بتوقيع ناقص', /if\s*\(\s*ksPath\s*\)/],
  ['تعليق «نرجع للتوقيع الافتراضي»', /التوقيع الافتراضي/],
  ['شرط حوالين signingConfig في release', /release\s*\{\s*\n\s*if\s*\(/],
];
for (const [label, re] of must) (re.test(gradle) ? pass(label) : fail(label));
for (const [label, re] of mustNot) (!re.test(gradle) ? pass(`مفيش: ${label}`) : fail(`لسه موجود: ${label}`));

{
  const buildTypes = braceBlock(gradle, 'buildTypes {');
  const debugBlock = braceBlock(buildTypes, 'debug {');
  const releaseBlock = braceBlock(buildTypes, 'release {');
  if (!debugBlock) fail('مفيش بلوك debug في buildTypes');
  else if (/signingConfig/.test(debugBlock)) fail('debug لسه بيربط توقيع', debugBlock);
  else pass('debug مستقل: مفيش أي signingConfig جواه');
  if (!releaseBlock) fail('مفيش بلوك release في buildTypes');
  else if (!/signingConfig signingConfigs\.release/.test(releaseBlock)) fail('release مش مربوط بالتوقيع', releaseBlock);
  else pass('release مربوط بـsigningConfigs.release');
}

{
  // تنفيذ حقيقي لبلوك التوقيع الموجود في الملف، عبر Gradle/Groovy لو متاح.
  const cp = process.env.GROOVY_CP;
  if (!cp) {
    skip('تنفيذ بلوك التوقيع بـGroovy', 'GROOVY_CP مش متعرّف');
  } else {
    // الهارنس ملف مستقل بيتقرا من نفس المجلد، عشان يتقري ويتعدّل لوحده.
    const harness = fs.readFileSync(path.join(HERE, 'signing-gate.harness.groovy'), 'utf8');
    const dir = tmp('sig');
    const harnessPath = path.join(dir, 'harness.groovy');
    fs.writeFileSync(harnessPath, harness);
    const runHarness = (tasks, env) => spawnSync('java', ['-Dfile.encoding=UTF-8', '-cp', cp, 'groovy.ui.GroovyMain', harnessPath, GRADLE_PATH, tasks], {
      env: { PATH: process.env.PATH, ...env },
      encoding: 'utf8',
    });
    const signingEnv = {
      ANDROID_KEYSTORE_PATH: '/tmp/legalai-release.jks',
      ANDROID_KEYSTORE_PASSWORD: 'x',
      ANDROID_KEY_ALIAS: 'legalai',
      ANDROID_KEY_PASSWORD: 'x',
    };
    const cases = [
      ['release من غير أي متغير توقيع بيفشل', 'assembleRelease', {}, 'THROW_SIGNING'],
      ['bundleRelease من غير متغيرات بيفشل', 'bundleRelease', {}, 'THROW_SIGNING'],
      ['assemble (كل الأنواع) من غير متغيرات بيفشل', 'assemble', {}, 'THROW_SIGNING'],
      ['release بمتغيرات ناقصة بيفشل', 'assembleRelease', { ANDROID_KEYSTORE_PATH: '/tmp/x.jks' }, 'THROW_SIGNING'],
      ['debug من غير أي متغير بيعدّي من غير file(null)', 'assembleDebug', {}, 'NO_THROW'],
      ['clean من غير متغيرات بيعدّي', 'clean', {}, 'NO_THROW'],
      ['release بمتغيرات كاملة بيعدّي', 'assembleRelease', signingEnv, 'NO_THROW'],
    ];
    for (const [label, tasks, env, want] of cases) {
      const r = runHarness(tasks, env);
      const got = (r.stdout || '').trim().split('\n').pop();
      if (got === want) pass(`${label} (${got})`);
      else fail(`${label}: متوقع ${want} وطلع ${got || r.stderr}`, r.stderr);
    }
  }
}

// ───────────────────────────────────────────────────────────────
// ٤) بصمة الشهادة المعتمدة ما اتغيّرتش
// ───────────────────────────────────────────────────────────────
console.log('\n== ٤) بصمة الشهادة ==');
{
  const hits = wf.split(CERT_PIN).length - 1;
  if (hits === 1) pass(`البصمة المعتمدة موجودة مرة واحدة بالظبط: ${CERT_PIN}`);
  else fail(`عدد مرات ظهور البصمة ${hits} بدل 1`);

  const other = [...wf.matchAll(/\b[0-9a-f]{64}\b/g)].map((m) => m[0]).filter((h) => h !== CERT_PIN);
  if (other.length === 0) pass('مفيش بصمة شهادة تانية في الـworkflow');
  else fail(`فيه بصمات تانية: ${other.join(', ')}`);

  const step = stepScript('فحص النسخة جوه الـAPK نفسه');
  if (/apksigner[\s\S]*--print-certs[\s\S]*SHA-256/.test(step) && new RegExp(CERT_PIN).test(step)) {
    pass('خطوة الفحص بتقارن بصمة الشهادة جوه الـAPK');
  } else {
    fail('خطوة الفحص مش بتقارن بصمة الشهادة');
  }
}

// ───────────────────────────────────────────────────────────────
// ٥) حذف الـkeystore مضمون حتى لو البناء فشل
// ───────────────────────────────────────────────────────────────
console.log('\n== ٥) حذف مفتاح التوقيع ==');
{
  const lines = wf.split('\n');
  const idx = lines.findIndex((l) => l.includes('مسح مفتاح التوقيع'));
  if (idx < 0) fail('مفيش خطوة مسح لمفتاح التوقيع');
  else {
    const block = lines.slice(idx - 1, idx + 30).join('\n');
    if (/if:\s*\$\{\{\s*always\(\)\s*\}\}/.test(block)) pass('خطوة المسح بـif: always()');
    else fail('خطوة المسح مش مضمونة بـalways()', block);
    if (/shred -u/.test(block)) pass('بتستخدم shred -u');
    else fail('مش بتستخدم shred -u');
    if (/test ! -e/.test(block)) pass('بتتأكد إن الملف مش موجود بعد المسح');
    else fail('مفيش تأكيد بعد المسح');
    const lastStep = lines.slice(lines.lastIndexOf('      - name:')).join('\n');
    if (lines.slice(idx).join('\n').includes('test ! -e') && !lastStep.includes('run:')) pass('خطوة المسح هي آخر خطوة في الـjob');
  }
  const restore = stepScript('استعادة مفتاح التوقيع');
  if (/exit 1/.test(restore) && /ANDROID_KEYSTORE_BASE64/.test(restore)) pass('الاستعادة بتفشل لو السر غايب');
  else fail('الاستعادة مش بتفشل لو السر غايب');
}

console.log('');
if (failed) {
  console.log(`FAILED  ${failed} اختبار`);
  process.exit(1);
}
console.log('ALL PASS  بوابات مسار الـAPK الموقّع');
