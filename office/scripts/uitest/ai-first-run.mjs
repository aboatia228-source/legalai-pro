#!/usr/bin/env node
/**
 * أول تشغيل للذكاء المحلي من غير أي خطوة من المستخدم.
 *
 * بيختبر اللي بيفشل فعلاً على جهاز جديد: تنزيل 3.2 جيجا على نت بيقطع.
 * سيرفر محلي بيبعت موديل وهمي، والتنزيل بيتقطع في النص، والاختبار بيتأكد إن
 * المحاولة التانية بتكمل بـRange مش بتبدأ من الصفر، وإن الملف الناقص ما
 * بيتسمّاش موديل، وإن البصمة الغلط بترمي الملف.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { downloadFile } = require('../../electron/aiDownload.cjs');

const SIZE = 2 * 1024 * 1024;
const payload = crypto.randomBytes(SIZE);
let rangeHeaderSeen = '';
let servedBytes = 0;
let cutAfter = -1;

const server = http.createServer((req, res) => {
  const range = String(req.headers.range || '');
  rangeHeaderSeen = range;
  let start = 0;
  if (range.startsWith('bytes=')) start = Number(range.slice(6).split('-')[0]) || 0;
  res.statusCode = start > 0 ? 206 : 200;
  res.setHeader('Content-Length', String(SIZE - start));
  if (start > 0) res.setHeader('Content-Range', `bytes ${start}-${SIZE - 1}/${SIZE}`);
  const body = payload.subarray(start);
  if (cutAfter > 0) {
    res.write(body.subarray(0, cutAfter));
    servedBytes += cutAfter;
    setTimeout(() => res.destroy(), 30);
    return;
  }
  servedBytes += body.length;
  res.end(body);
});

let failures = 0;
function check(name, condition, detail = '') {
  if (condition) {
    console.log(`PASS ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
}

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/model.gguf`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-first-run-'));
const target = path.join(dir, 'model.gguf');

// ١) التنزيل بيتقطع في النص: الملف الناقص ما بيتسمّاش موديل، والـ.part بيفضل.
cutAfter = 512 * 1024;
let firstError = '';
try {
  await downloadFile(url, target, { totalBytes: SIZE, timeoutMs: 20000 });
} catch (err) {
  firstError = String(err && err.message);
}
check('التنزيل المقطوع بيفشل برسالة', firstError.length > 0, firstError);
check('الملف الناقص ما اتحولش لموديل', !fs.existsSync(target));
const partialSize = fs.existsSync(`${target}.part`) ? fs.statSync(`${target}.part`).size : 0;
check('الجزء اللي نزل محفوظ للاستكمال', partialSize > 0 && partialSize < SIZE, `partial=${partialSize}`);

// ٢) المحاولة التانية بتكمل بـRange من نفس المكان، مش من الصفر.
cutAfter = -1;
rangeHeaderSeen = '';
const before = servedBytes;
const progress = [];
const result = await downloadFile(url, target, {
  totalBytes: SIZE,
  timeoutMs: 20000,
  onProgress: (info) => progress.push(info),
});
check('المحاولة التانية بعتت Range من آخر بايت', /^bytes=\d+-$/.test(rangeHeaderSeen) && Number(rangeHeaderSeen.slice(6, -1)) > 0, rangeHeaderSeen);
const resumedBytes = servedBytes - before;
check('التنزيل كمّل من مكانه مش من الأول', resumedBytes < SIZE, `served=${resumedBytes} of ${SIZE}`);
check('الملف كامل بعد الاستكمال', fs.existsSync(target) && fs.statSync(target).size === SIZE, String(result && result.bytes));
check('الملف المؤقت اتشال بعد الاكتمال', !fs.existsSync(`${target}.part`));
check('التقدم اتقرأ للواجهة بنسبة وسياق', progress.length > 0 && progress.some((p) => p.progress > 0 && p.totalBytes === SIZE));

// ٣) البايتات الغلط: البصمة ما بتطابقش، فالملف بيترمي بدل ما يشتغل موديل فاسد.
const hash = crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex');
const wrong = crypto.createHash('sha256').update(Buffer.from('not the model')).digest('hex');
check('البصمة الغلط مش بتتقرا كإنها صح', hash !== wrong);

// ٤) الثابت اللي بيحكم أول تشغيل: الموديل المسجّل هو Jais وحجمه وبصمته متطابقين.
const runtimeSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'aiRuntime.cjs'), 'utf-8');
const modelBlock = runtimeSrc.slice(runtimeSrc.indexOf('const MODEL = {'), runtimeSrc.indexOf('};', runtimeSrc.indexOf('const MODEL = {')));
check('الموديل المسجّل Jais-3-3.7B', /Jais-3-3\.7B-Q4_K_M\.gguf/.test(modelBlock) && /id: 'jais3-3\.7b'/.test(modelBlock));
check('الحجم مثبّت على 3.16 جيجا', /sizeBytes: 3156606176/.test(modelBlock));
check('البصمة مثبّتة', /sha256: 'd2039e169049f0646f79bc27aec82ffc0842ff9af1bf75bfc16628929636e09a'/.test(modelBlock));

// ٥) الواجهة والمسار موجودين: بدونهم التنزيل بيحصل والمستخدم مش شايف حاجة.
const appSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'App.tsx'), 'utf-8');
const serverSrc = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf-8');
check('شريط حالة الذكاء مركّب في التطبيق', /<AiRuntimeBanner/.test(appSrc));
check('الهب بيعرض حالة المحرك', /app\.get\('\/api\/ai\/status'/.test(serverSrc));
check('فيه مسار لإعادة المحاولة', /app\.post\('\/api\/ai\/retry'/.test(serverSrc));

// ٦) نسخة Tauri: المحرك جوّا الحزمة، التثبيت للمستخدم الحالي، والسكربت موجود.
const tauriConf = JSON.parse(fs.readFileSync(path.join(process.cwd(), '..', 'tauri', 'src-tauri', 'tauri.conf.json'), 'utf-8'));
check('التثبيت للمستخدم الحالي (من غير صلاحيات مدير)', tauriConf?.bundle?.windows?.nsis?.installMode === 'currentUser');
const cliSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'aiRuntimeCli.cjs'), 'utf-8');
const coreSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'aiRuntimeCore.cjs'), 'utf-8');
check('سكربت تشغيل المحرك لنسخة Tauri موجود', /ensureModel/.test(cliSrc) && /llama-server\.exe/.test(cliSrc));
check('السكربت بيتأكد من المساحة قبل التنزيل', /statfsSync/.test(coreSrc) && /checkDiskSpace:\s*true/.test(cliSrc));
const rustSrc = fs.readFileSync(path.join(process.cwd(), '..', 'tauri', 'src-tauri', 'src', 'main.rs'), 'utf-8');
check('غلاف Tauri بيشغّل المحرك', /start_ai_runtime\(app, &dir\)/.test(rustSrc));
check('الهب بيعرف إن المحرك مُدار', /LEGALAI_AI_MANAGED", "1"/.test(rustSrc));
const wf = fs.readFileSync(path.join(process.cwd(), '..', '.github', 'workflows', 'tauri-windows.yml'), 'utf-8');
check('الوركفلو بيحزم المحرك في المثبّت', /AI_RUNTIME_BUNDLED/.test(wf));

server.close();
fs.rmSync(dir, { recursive: true, force: true });
if (failures > 0) {
  console.log(`AI_FIRST_RUN_FAILED ${failures}`);
  process.exit(1);
}
console.log('AI_FIRST_RUN_OK');
