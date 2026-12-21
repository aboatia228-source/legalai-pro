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
import crypto from 'node:crypto';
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

/** بيطبع الأمر الحقيقي اللي بيتنفّذ، عشان يتقرا ويتنفّذ بالحرف من برّه. */
const logRun = (cmd, env = {}) => {
  const envPart = Object.entries(env).filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ');
  console.log(`RUN   ${envPart ? `${envPart} ` : ''}${cmd}`);
};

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
    logRun(`PATH=<node مزيّف يرجّع ${nodeExit}> bash -c <سكربت خطوة «فحص الأرقام»>`);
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

    const runRef = (ref, refType = 'branch') => {
      logRun(`bash -c <سكربت خطوة «حماية الفرع»>`, { REF_NAME: ref, REF_TYPE: refType });
      return spawnSync('bash', ['-c', script], {
        env: { ...process.env, REF_NAME: ref, REF_TYPE: refType },
        encoding: 'utf8',
      });
    };
    const cases = [
      ['main', 'branch', 1, 'main'],
      ['android-1.1.4', 'branch', 0, null],
      ['android-1.2.60', 'branch', 0, null],
      ['feature/x', 'branch', 1, 'مش فرع إصدار معتمد'],
      ['review/signing-gates-8839000', 'branch', 1, 'مش فرع إصدار معتمد'],
      // تاج اسمه زي فرع الإصدار: لازم يفشل لأن المرجع مش فرع
      ['android-1.1.4', 'tag', 1, 'مش فرع'],
      ['v1.1.4', 'tag', 1, 'مش فرع'],
    ];
    for (const [ref, refType, wantStatus, mustSay] of cases) {
      const r = runRef(ref, refType);
      const said = `${r.stdout || ''}${r.stderr || ''}`;
      if (r.status === wantStatus && (!mustSay || said.includes(mustSay))) {
        pass(`${refType}/${ref}: exit=${r.status}${mustSay ? ` والرسالة فيها «${mustSay}»` : ''}`);
      } else {
        fail(`${refType}/${ref}: متوقع exit=${wantStatus} وطلع ${r.status}`, said.slice(0, 200));
      }
    }
  }
}

// ───────────────────────────────────────────────────────────────
// ١.٧) خطوة تجهيز Android SDK: فشل sdkmanager لازم يوقف الخطوة
// ───────────────────────────────────────────────────────────────
console.log('\n== ١.٧) تجهيز Android SDK ==');
{
  let script = null;
  try {
    script = stepScript('تجهيز Android SDK');
  } catch (err) {
    fail('مفيش خطوة تجهيز Android SDK', String(err.message));
  }
  if (script) {
    if (/\(yes \| .*--licenses[^)]*\)\s*\|\|\s*true/.test(wf)) fail('لسه فيه || true على قبول التراخيص');
    else pass('مفيش || true على قبول التراخيص');

    const runSdk = (installExit, licensesExit = 0) => {
      const dir = tmp('sdk');
      const sdk = path.join(dir, 'sdk');
      const bin = path.join(sdk, 'cmdline-tools', 'latest', 'bin');
      fs.mkdirSync(bin, { recursive: true });
      // sdkmanager مزيّف: بيرجّع كود النجاح في --licenses، والكود المطلوب في --install
      fs.writeFileSync(path.join(bin, 'sdkmanager'), `#!/bin/sh
case "$1" in
  --licenses) echo "licenses accepted"; exit ${licensesExit} ;;
  --install) echo "Warning: Failed to install package"; exit ${installExit} ;;
esac
exit 0
`, { mode: 0o755 });
      const ghEnv = path.join(dir, 'github_env');
      fs.writeFileSync(ghEnv, '');
      logRun(`ANDROID_HOME=<sdk مزيّف: --install يرجّع ${installExit}، --licenses يرجّع ${licensesExit}> GITHUB_ENV=<ملف> bash -c <سكربت خطوة «تجهيز Android SDK»>`);
      return spawnSync('bash', ['-c', script], {
        cwd: dir,
        env: { ...process.env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk, GITHUB_ENV: ghEnv },
        encoding: 'utf8',
      });
    };

    const bad = runSdk(1);
    if (bad.status !== 0 && /تثبيت مكونات Android SDK فشل/.test(`${bad.stdout}${bad.stderr}`)) {
      pass(`sdkmanager --install فاشل → الخطوة بتفشل (exit=${bad.status}) واللوج مطبوع`);
    } else {
      fail('sdkmanager --install فاشل عدّى', `${bad.stdout}${bad.stderr}`.slice(-300));
    }

    const good = runSdk(0);
    if (good.status === 0) pass('sdkmanager ناجح → الخطوة بتنجح');
    else fail('sdkmanager ناجح فشل الخطوة', `${good.stdout}${good.stderr}`.slice(-300));

    const badLicenses = runSdk(0, 1);
    if (badLicenses.status !== 0 && /قبول تراخيص Android SDK فشل/.test(`${badLicenses.stdout}${badLicenses.stderr}`)) {
      pass(`sdkmanager --licenses فاشل → الخطوة بتفشل (exit=${badLicenses.status}) واللوج مطبوع`);
    } else {
      fail('sdkmanager --licenses فاشل عدّى', `${badLicenses.stdout}${badLicenses.stderr}`.slice(-300));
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
    logRun(`bash -c <سكربت خطوة «تحديد النسخة»>`, { ...extraEnv });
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
    const runHarness = (tasks, env) => {
      logRun(`java -cp <gradle lib> groovy.ui.GroovyMain signing-gate.harness.groovy <build.gradle> ${tasks}`, env);
      return spawnSync('java', ['-Dfile.encoding=UTF-8', '-cp', cp, 'groovy.ui.GroovyMain', harnessPath, GRADLE_PATH, tasks], {
        env: { PATH: process.env.PATH, ...env },
        encoding: 'utf8',
      });
    };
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
// ٣.٥) تكامل Gradle حقيقي: نفس بلوك التوقيع بيتنفّذ جوه Gradle فعلي
// ───────────────────────────────────────────────────────────────
// الفرق عن القسم اللي فوق: ده مش mock. مشروع Gradle حقيقي بيتولّد، بياخد بلوك
// signingConfigs بالحرف من build.gradle، وبينفّذ configuration وtask graph
// حقيقيين. الـmock الوحيد هو DSL الأندرويد (signingConfigs/buildTypes)، لأن
// تطبيق Android نفسه محتاج SDK وبناء.
console.log('\n== ٣.٥) تكامل Gradle حقيقي ==');
{
  const gradleBin = process.env.GRADLE_BIN || path.join(OFFICE, 'android', 'gradlew');
  const offline = process.env.GRADLE_OFFLINE === '1';
  if (!fs.existsSync(gradleBin)) {
    skip('تكامل Gradle الحقيقي', 'مفيش gradle (GRADLE_BIN أو android/gradlew)');
  } else {
    const dir = tmp('gradle-it');
    const signingBlock = braceBlock(gradle, 'signingConfigs {');
    const buildFile = `// مشروع اختبار: DSL أندرويد مزيّف بس، وبلوك التوقيع الحقيقي.
class MockSigningConfig {
    def storeFile(v) { this }
    def storePassword(v) { this }
    def keyAlias(v) { this }
    def keyPassword(v) { this }
    def release(Closure c) { c.delegate = this; c.resolveStrategy = Closure.DELEGATE_FIRST; c(); this }
}
class MockAndroid {
    def signingConfigs(Closure c) { def m = new MockSigningConfig(); c.delegate = m; c.resolveStrategy = Closure.DELEGATE_FIRST; c(); m }
    def buildTypes(Closure c) { c() }
}
def signingConfigs(Closure c) { new MockAndroid().signingConfigs(c) }

${signingBlock}

// شكل الـgraph زي مشروع أندرويد: build → assemble → assembleRelease/assembleDebug
['assembleDebug', 'assembleRelease', 'clean', 'check'].each { name ->
    tasks.register(name) { doLast { println "TASK_RAN:" + name } }
}
tasks.register('assemble') { dependsOn 'assembleDebug', 'assembleRelease' }
tasks.register('build') { dependsOn 'assemble', 'check' }
tasks.register('bundle') { dependsOn 'assembleRelease' }
`;
    fs.writeFileSync(path.join(dir, 'settings.gradle'), "rootProject.name = 'signing-gate-it'\n");
    fs.writeFileSync(path.join(dir, 'build.gradle'), buildFile);

    const signingEnv = {
      ANDROID_KEYSTORE_PATH: '/tmp/legalai-release.jks',
      ANDROID_KEYSTORE_PASSWORD: 'x',
      ANDROID_KEY_ALIAS: 'legalai',
      ANDROID_KEY_PASSWORD: 'x',
    };
    const runGradle = (task, env) => {
      const args = ['-p', dir, '--no-daemon', '--console=plain'];
      if (offline) args.push('--offline');
      args.push(task);
      logRun(`${gradleBin} ${args.join(' ')}`, env);
      const cleanEnv = { ...process.env, GRADLE_USER_HOME: process.env.GRADLE_USER_HOME || path.join(os.tmpdir(), 'gradle-home-it') };
      for (const key of Object.keys(signingEnv)) delete cleanEnv[key];
      return spawnSync(gradleBin, args, { env: { ...cleanEnv, ...env }, encoding: 'utf8', timeout: 180000 });
    };

    const cases = [
      ['assembleDebug من غير أي متغير توقيع → Gradle بينجح', 'assembleDebug', {}, 0, null],
      ['clean من غير متغيرات → بينجح', 'clean', {}, 0, null],
      ['assembleRelease من غير متغيرات → Gradle بيفشل', 'assembleRelease', {}, 1, 'Signing configuration is incomplete'],
      ['build من غير متغيرات → Gradle بيفشل', 'build', {}, 1, 'Signing configuration is incomplete'],
      ['assembleRelease بالمتغيرات الأربعة → بينجح', 'assembleRelease', signingEnv, 0, null],
    ];
    for (const [label, task, env, wantExit, mustSay] of cases) {
      const r = runGradle(task, env);
      const said = `${r.stdout || ''}${r.stderr || ''}`;
      const exitOk = wantExit === 0 ? r.status === 0 : r.status !== 0;
      const saidOk = !mustSay || said.includes(mustSay);
      if (exitOk && saidOk) pass(`${label} (exit=${r.status})`);
      else fail(`${label}: متوقع exit=${wantExit} وطلع ${r.status}`, said.slice(-400));
    }

    // انحدار: بلوك التوقيع القديم (fixture) على نفس مشروع Gradle الحقيقي.
    // لازم يفشل بـNPE وقت الـconfiguration، وده اللي بيكسر بناء debug.
    const legacyFixture = path.join(HERE, 'fixtures', 'signing-configs-legacy-8839000.groovy');
    if (!fs.existsSync(legacyFixture)) {
      fail('fixture بلوك التوقيع القديم مش موجود');
    } else {
      const legacyDir = tmp('gradle-legacy');
      const legacyBlock = fs.readFileSync(legacyFixture, 'utf8');
      fs.writeFileSync(path.join(legacyDir, 'settings.gradle'), "rootProject.name = 'signing-gate-legacy'\n");
      fs.writeFileSync(path.join(legacyDir, 'build.gradle'), buildFile.replace(signingBlock, legacyBlock));
      const args = ['-p', legacyDir, '--no-daemon', '--console=plain'];
      if (offline) args.push('--offline');
      args.push('assembleDebug');
      logRun(`${gradleBin} ${args.join(' ')}  # بلوك التوقيع القديم (8839000)`, {});
      const cleanEnv = { ...process.env, GRADLE_USER_HOME: process.env.GRADLE_USER_HOME || path.join(os.tmpdir(), 'gradle-home-it') };
      for (const key of Object.keys(signingEnv)) delete cleanEnv[key];
      const legacyRun = spawnSync(gradleBin, args, { env: cleanEnv, encoding: 'utf8', timeout: 180000 });
      const legacyOut = `${legacyRun.stdout || ''}${legacyRun.stderr || ''}`;
      if (legacyRun.status !== 0 && /path may not be null or empty string/.test(legacyOut)) {
        pass('انحدار: بلوك التوقيع القديم بيفشل على Gradle حقيقي بـpath may not be null');
      } else {
        fail('انحدار: بلوك التوقيع القديم عدّى على Gradle حقيقي', legacyOut.slice(-400));
      }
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

// ───────────────────────────────────────────────────────────────
// ٦) بوابة أرضية الإصدارات (versionCode)
// ───────────────────────────────────────────────────────────────
console.log('\n== ٦) بوابة أرضية الإصدارات ==');
{
  const floorPath = path.join(OFFICE, 'android', 'version-floor.json');
  const gate = path.join(OFFICE, 'scripts', 'verify-version-floor.mjs');
  const auditor = path.join(OFFICE, 'scripts', 'audit-version-floor.mjs');
  if (!fs.existsSync(floorPath)) {
    fail('ملف الأرضية مش موجود');
  } else {
    const floor = JSON.parse(fs.readFileSync(floorPath, 'utf8'));
    pass(`الأرضية موجودة: ${floor.releases.length} إصدار، أعلى versionCode = ${floor.highestVersionCode}`);

    const fields = ['tag', 'releaseId', 'assetName', 'assetDigest', 'versionCode'];
    const missingFields = floor.releases.filter((r) => fields.some((f) => r[f] === undefined));
    if (missingFields.length === 0) pass('كل إصدار في الأرضية فيه tag/releaseId/assetName/assetDigest/versionCode');
    else fail('إصدارات في الأرضية ناقصة حقول', JSON.stringify(missingFields.slice(0, 2)));

    if (/^sha256:[0-9a-f]{64}$/.test(String(floor.releases[0]?.assetDigest))) pass('بصمة الأصل مسجّلة كـsha256 كامل');
    else fail('بصمة الأصل مش بصيغة sha256:<64 hex>');

    const toApi = (rec) => ({
      tag_name: rec.tag,
      id: rec.releaseId,
      published_at: rec.publishedAt || null,
      assets: [{ name: rec.assetName, digest: rec.assetDigest, size: rec.assetSize || 1, browser_download_url: 'https://example.invalid/x.apk' }],
    });
    const dir = tmp('floor');
    const writeJson = (name, value) => {
      const p = path.join(dir, name);
      fs.writeFileSync(p, JSON.stringify(value));
      return p;
    };
    const runGate = (args) => {
      logRun(`node ${path.relative(REPO, gate)} ${args.map((a) => (a.startsWith('--') ? a : JSON.stringify(a))).join(' ')}`, { GITHUB_TOKEN: '' });
      return spawnSync('node', [gate, ...args], {
        env: { ...process.env, GITHUB_TOKEN: '' },
        encoding: 'utf8',
      });
    };

    const okFixture = writeJson('releases-ok.json', floor.releases.map(toApi));
    const pkgOk = writeJson('pkg-ok.json', { androidVersionCode: floor.highestVersionCode + 1, version: '1.1.4' });

    const positive = runGate(['--releases-json', okFixture, '--package', pkgOk]);
    if (positive.status === 0 && /ALL PASS/.test(positive.stdout)) pass('أرضية مطابقة + رقم أعلى → البوابة تعدّي');
    else fail('الأرضية المطابقة فشلت', `${positive.stdout}${positive.stderr}`.slice(0, 300));

    const cases = [
      ['إصدار جديد على GitHub مش في الأرضية',
        writeJson('r-new.json', [...floor.releases.map(toApi), toApi({ tag: 'android-9.9.9', releaseId: 1, assetName: 'x.apk', assetDigest: `sha256:${'a'.repeat(64)}`, versionCode: 999 })]),
        pkgOk, /إصدار جديد مش في الأرضية/],
      ['إصدار في الأرضية مش موجود على GitHub',
        writeJson('r-less.json', floor.releases.slice(1).map(toApi)),
        pkgOk, /مش موجود على GitHub/],
      ['بصمة أصل متغيّرة',
        writeJson('r-digest.json', floor.releases.map((r, i) => (i === 0 ? toApi({ ...r, assetDigest: `sha256:${'b'.repeat(64)}` }) : toApi(r)))),
        pkgOk, /بصمة الأصل اتغيّرت/],
      ['release id متغيّر',
        writeJson('r-id.json', floor.releases.map((r, i) => (i === 0 ? toApi({ ...r, releaseId: 424242 }) : toApi(r)))),
        pkgOk, /release id اتغيّر/],
      ['رقم نسخة مساوي لأعلى منشور',
        okFixture,
        writeJson('pkg-eq.json', { androidVersionCode: floor.highestVersionCode }),
        /أقل من أو يساوي أعلى رقم منشور/],
    ];
    for (const [label, rel, pkg, pattern] of cases) {
      const r = runGate(['--releases-json', rel, '--package', pkg]);
      if (r.status !== 0 && pattern.test(r.stdout)) pass(`${label} → فشل مغلق (exit=${r.status})`);
      else fail(`${label}: متوقع فشل، طلع exit=${r.status}`, `${r.stdout}${r.stderr}`.slice(0, 300));
    }

    // أرضية متلاعب فيها: الرقم الأعلى مخفّض، أو سجلات مكررة، أو ريبو تاني
    const tampered = [
      ['highestVersionCode مخفّض لوحده',
        (() => { const f = { ...floor, highestVersionCode: Math.max(0, floor.highestVersionCode - 50) }; return writeJson('floor-low.json', f); })(),
        /مش مساوي أعلى versionCode في السجلات/],
      ['سجل مكرر (نفس التاج)',
        (() => { const f = { ...floor, releases: [...floor.releases, { ...floor.releases[0] }] }; return writeJson('floor-dup.json', f); })(),
        /التاج مكرر/],
      ['ريبو مختلف في الأرضية',
        (() => { const f = { ...floor, repo: 'someone/else' }; return writeJson('floor-repo.json', f); })(),
        /ريبو تاني/],
      ['سجل ناقص الحقول',
        (() => { const f = { ...floor, releases: [{ ...floor.releases[0], assetDigest: undefined }] }; return writeJson('floor-missing-field.json', f); })(),
        /سجل ناقص الحقول/],
      ['حجم الأصل مختلف عن الحي',
        (() => {
          const f = { ...floor, releases: floor.releases.map((r, i) => (i === 0 ? { ...r, assetSize: r.assetSize + 1 } : r)) };
          return writeJson('floor-size.json', f);
        })(),
        /حجم الأصل اتغيّر/],
      ['سجل من غير assetSize',
        (() => { const f = { ...floor, releases: [{ ...floor.releases[0], assetSize: undefined }] }; return writeJson('floor-nosize.json', f); })(),
        /سجل ناقص الحقول: assetSize/],
      ['بصمة في الأرضية مش sha256 كاملة',
        (() => { const f = { ...floor, releases: [{ ...floor.releases[0], assetDigest: 'sha256:abc' }] }; return writeJson('floor-baddigest.json', f); })(),
        /مش sha256 كاملة/],
    ];
    for (const [label, path_, pattern] of tampered) {
      const r = runGate(['--releases-json', okFixture, '--package', pkgOk, '--floor', path_]);
      if (r.status !== 0 && pattern.test(r.stdout)) pass(`أرضية متلاعب فيها (${label}) → فشل مغلق`);
      else fail(`أرضية متلاعب فيها (${label}) عدّت`, `${r.stdout}${r.stderr}`.slice(0, 300));
    }

    const emptyFloor = writeJson('floor-empty.json', { schema: 1, repo: floor.repo, generatedAt: 'x', generatedBy: 'x', versionSource: 'x', highestVersionCode: 0, releases: [] });
    const empty = runGate(['--releases-json', okFixture, '--package', pkgOk, '--floor', emptyFloor]);
    if (empty.status !== 0 && /الأرضية فاضية/.test(empty.stdout)) pass('أرضية فاضية والريبو فيه إصدارات → فشل مغلق');
    else fail('أرضية فاضية عدّت', `${empty.stdout}`.slice(0, 200));

    const noToken = runGate(['--package', pkgOk]);
    if (noToken.status !== 0 && /التوكن مش متاح/.test(noToken.stdout)) pass('من غير توكن → فشل مغلق');
    else fail('من غير توكن عدّت', `${noToken.stdout}`.slice(0, 200));

    const badApi = writeJson('releases-bad.json', { message: 'rate limited' });
    const bad = runGate(['--releases-json', badApi, '--package', pkgOk]);
    if (bad.status !== 0) pass(`استجابة API ناقصة → فشل مغلق (exit=${bad.status})`);
    else fail('استجابة API ناقصة عدّت');

    // المدقّق: بيقرا النسخة من جوه APK حقيقي (يشتغل بس لو فيه ملفات أصل متاحة).
    const apkDir = process.env.APK_FIXTURE_DIR || '';
    if (!apkDir) {
      skip('المدقّق على أصول APK حقيقية', 'APK_FIXTURE_DIR مش متعرّف');
    } else {
      // البصمة المعلنة لازم تطابق الملف فعلًا، وإلا المدقّق بيرفض (وده المطلوب).
      const apkFile = path.join(apkDir, 'a-110.apk');
      const realDigest = crypto.createHash('sha256').update(fs.readFileSync(apkFile)).digest('hex');
      const fixture = writeJson('audit-releases.json', [
        { tag_name: 'android-1.1.0', id: 11, published_at: '2026-12-14T00:00:00Z', assets: [{ name: 'a-110.apk', digest: `sha256:${realDigest}`, size: fs.statSync(apkFile).size, browser_download_url: 'https://example.invalid/a.apk' }] },
      ]);
      const outFloor = path.join(dir, 'floor-out.json');
      logRun(`node ${path.relative(REPO, auditor)} --releases-json <fixture> --asset-dir ${apkDir} --out ${outFloor}`);
      const r = spawnSync('node', [auditor, '--releases-json', fixture, '--asset-dir', apkDir, '--out', outFloor], { encoding: 'utf8' });
      if (r.status === 0 && fs.existsSync(outFloor)) {
        const written = JSON.parse(fs.readFileSync(outFloor, 'utf8'));
        const rec = written.releases[0];
        if (rec && rec.versionCode === 159) pass(`المدقّق قرا versionCode من جوه الـAPK: ${rec.versionCode} (${rec.versionName})`);
        else fail('المدقّق ما قراش النسخة الصح', JSON.stringify(rec));
        if (/^sha256:[0-9a-f]{64}$/.test(String(rec?.assetDigest)) && rec.assetSize > 1000000) pass('المدقّق سجّل بصمة الأصل وحجمه من الملف نفسه');
        else fail('بصمة/حجم الأصل مش مسجّلين صح', JSON.stringify(rec && { d: rec.assetDigest, s: rec.assetSize }));
      } else {
        fail('المدقّق فشل على أصل حقيقي', `${r.stdout}${r.stderr}`.slice(0, 300));
      }
      // بصمة معلنة غلط → المدقّق لازم يرفض ويكتبش أرضية
      const badFixture = writeJson('audit-bad-digest.json', [
        { tag_name: 'android-1.1.0', id: 11, published_at: '2026-12-14T00:00:00Z', assets: [{ name: 'a-110.apk', digest: `sha256:${'c'.repeat(64)}`, size: fs.statSync(path.join(apkDir, 'a-110.apk')).size, browser_download_url: 'https://example.invalid/a.apk' }] },
      ]);
      const outFloor3 = path.join(dir, 'floor-out3.json');
      logRun(`node ${path.relative(REPO, auditor)} --releases-json <fixture بصمة غلط> --asset-dir ${apkDir} --out ${outFloor3}`);
      const r3 = spawnSync('node', [auditor, '--releases-json', badFixture, '--asset-dir', apkDir, '--out', outFloor3], { encoding: 'utf8' });
      if (r3.status !== 0 && !fs.existsSync(outFloor3) && /بصمة .* مش مطابقة/.test(r3.stdout + r3.stderr)) pass('بصمة معلنة غلط → المدقّق بيفشل ومبيكتبش أرضية');
      else fail('المدقّق قبل بصمة غلط', `${r3.stdout}${r3.stderr}`.slice(0, 300));

      // release id مكرر بين إصدارين → المدقّق لازم يرفض قبل أي كتابة
      const dupIdFixture = writeJson('audit-dup-id.json', [
        { tag_name: 'android-1.1.0', id: 77, published_at: '2026-12-14T00:00:00Z', assets: [{ name: 'a-110.apk', digest: `sha256:${realDigest}`, size: fs.statSync(apkFile).size, browser_download_url: 'https://example.invalid/a.apk' }] },
        { tag_name: 'android-1.2.55', id: 77, published_at: '2026-12-15T00:00:00Z', assets: [{ name: 'b.apk', digest: `sha256:${realDigest}`, size: fs.statSync(apkFile).size, browser_download_url: 'https://example.invalid/b.apk' }] },
      ]);
      const outFloorDup = path.join(dir, 'floor-dup-id.json');
      logRun(`node ${path.relative(REPO, auditor)} --releases-json <fixture releaseId مكرر> --asset-dir ${apkDir} --out ${outFloorDup}`);
      const rDup = spawnSync('node', [auditor, '--releases-json', dupIdFixture, '--asset-dir', apkDir, '--out', outFloorDup], { encoding: 'utf8' });
      if (rDup.status !== 0 && !fs.existsSync(outFloorDup) && /نفس الـrelease id/.test(rDup.stdout + rDup.stderr)) {
        pass('release id مكرر بين إصدارين → المدقّق بيفشل ومبيكتبش أرضية');
      } else {
        fail('المدقّق قبل release id مكرر', `${rDup.stdout}${rDup.stderr}`.slice(-300));
      }

      // بصمة المصدر غايبة أو بصيغة غير مدعومة → المدقّق لازم يقف
      for (const [label, digest] of [['بصمة غايبة', undefined], ['بصمة بصيغة مش مدعومة', 'md5:abc123']]) {
        const f = writeJson(`audit-digest-${label}.json`, [
          { tag_name: 'android-1.1.0', id: 11, published_at: '2026-12-14T00:00:00Z', assets: [{ name: 'a-110.apk', digest, size: fs.statSync(path.join(apkDir, 'a-110.apk')).size, browser_download_url: 'https://example.invalid/a.apk' }] },
        ]);
        const out = path.join(dir, `floor-${label}.json`);
        logRun(`node ${path.relative(REPO, auditor)} --releases-json <fixture ${label}> --asset-dir ${apkDir} --out ${out}`);
        const r = spawnSync('node', [auditor, '--releases-json', f, '--asset-dir', apkDir, '--out', out], { encoding: 'utf8' });
        if (r.status !== 0 && !fs.existsSync(out) && /مالوش بصمة sha256 صالحة/.test(r.stdout + r.stderr)) pass(`${label} → المدقّق بيفشل ومبيكتبش أرضية`);
        else fail(`${label}: المدقّق قبل أرضية من غير بصمة مصدر`, `${r.stdout}${r.stderr}`.slice(0, 300));
      }

      // أصل ناقص في مجلد الأصول → لازم يفشل وميكتبش الأرضية
      const outFloor2 = path.join(dir, 'floor-out2.json');
      logRun(`node ${path.relative(REPO, auditor)} --releases-json <fixture> --asset-dir ${path.join(dir, 'empty-assets')} --out ${outFloor2}`);
      const r2 = spawnSync('node', [auditor, '--releases-json', fixture, '--asset-dir', path.join(dir, 'empty-assets'), '--out', outFloor2], { encoding: 'utf8' });
      if (r2.status !== 0 && !fs.existsSync(outFloor2)) pass('أصل ناقص → المدقّق بيفشل ومبيكتبش أرضية');
      else fail('المدقّق كتب أرضية من غير أصل');
    }
  }
}

console.log('');
if (failed) {
  console.log(`FAILED  ${failed} اختبار`);
  process.exit(1);
}
console.log('ALL PASS  بوابات مسار الـAPK الموقّع');
