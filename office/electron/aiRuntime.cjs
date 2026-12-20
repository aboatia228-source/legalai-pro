'use strict';
/**
 * محرك الذكاء الصناعي المحلي — مدمج في نسخة المكتب (Main).
 *
 * الفكرة: المستخدم ما يظبطش أي إعداد. النسخة بتشيل محرك تشغيل صغير
 * (llama.cpp's llama-server.exe، رخصة MIT، ~70 ميجا) جوّاها، وأول مرة
 * التطبيق يفتح بينزّل أوزان موديل Jais-3-3.7B (Q4_K_M، ~3.2 جيجا) مرة واحدة
 * في مجلد بيانات النسخة، وبعدها بيشتغل أوفلاين للأبد. الموديل ده عربي أولاً
 * ورخصته Apache 2.0، ومعماره k2-horizon ومحتاج llama.cpp من b11454 وطالع —
 * والمحرك المدمج b13269، يعني بيحمّله.
 *
 * المحرك بيسمع على 127.0.0.1:11435 (مش 11434 بتاع Ollama، عشان لو
 * اتنصّب Ollama بعدين ما يحصلش تعارض)، وبيتكلم OpenAI-compatible،
 * فالـ hub بيستخدمه عن طريق LEGALAI_AI_PROVIDER=openai.
 *
 * الإعدادات كلها مثبتة على مقاس جهاز المكتب (Dell Latitude 5580، 8 جيجا،
 * معالج فقط بدون كارت شاشة): 4096 سياق، 4 مسارات، درجة حرارة 0.3،
 * 900 توكن رد، مهلة 5 دقايق، والتفكير (think) مقفول.
 *
 * الملف بيبصم آخر حالة في ai-runtime-state.json جوه مجلد البيانات،
 * فالـ hub بيقراها ويعرضها في /api/ai/status من غير أي IPC.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { app } = require('electron');

const SERVER_HOST = '127.0.0.1';
const SERVER_PORT = 11435;
const SERVER_BASE = `http://${SERVER_HOST}:${SERVER_PORT}`;

const MODEL = {
  id: 'jais3-3.7b',
  fileName: 'Jais-3-3.7B-Q4_K_M.gguf',
  url: 'https://huggingface.co/IFM/Jais-3-3.7B-GGUF/resolve/main/Jais-3-3.7B-Q4_K_M.gguf',
  sizeBytes: 3156606176,
  sha256: 'd2039e169049f0646f79bc27aec82ffc0842ff9af1bf75bfc16628929636e09a',
};

const SETTINGS = {
  contextSize: 4096,
  parallel: 1,
  temperature: 0.3,
  maxTokens: 900,
  timeoutMs: 300000,
};

let child = null;
let starting = null;
let restarts = 0;
let stopping = false;
// المحاولة التانية: التنزيل بيرجع من مكانه (ملف .part + Range)، لكن لو أول
// تشغيل ما لقاش إنترنت أو التنزيل اتقطع، مفيش حاجة كانت بتحاول تاني غير لما
// المستخدم يقفل البرنامج ويفتحه. دلوقتي بنحاول لوحدنا لحد ما تنجح.
let retryTimer = null;
let startAttempts = 0;
const RETRY_FAST_MS = 60 * 1000;
const RETRY_SLOW_MS = 10 * 60 * 1000;
const RETRY_FAST_LIMIT = 10;
let lastState = {};

function dataDir() {
  try {
    return app.getPath('userData');
  } catch {
    return process.cwd();
  }
}

function runtimeRoot() {
  return path.join(dataDir(), 'ai');
}

function modelPath() {
  return path.join(runtimeRoot(), 'models', MODEL.fileName);
}

function statePath() {
  return path.join(dataDir(), 'ai-runtime-state.json');
}

function threadCount() {
  const cores = (os.cpus() || []).length || 4;
  return Math.min(4, Math.max(2, cores));
}

function writeState(patch) {
  lastState = {
    ...lastState,
    ...patch,
    model: MODEL.id,
    baseUrl: SERVER_BASE,
    updatedAt: new Date().toISOString(),
  };
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(statePath(), JSON.stringify(lastState), 'utf-8');
  } catch {}
  return lastState;
}

/** مكان محرك التشغيل: resources/ai-runtime في النسخة المثبتة، أو build/ai-runtime في التطوير. */
function serverDir() {
  const candidates = [];
  try {
    candidates.push(path.join(process.resourcesPath, 'ai-runtime'));
  } catch {}
  try {
    candidates.push(path.join(app.getAppPath(), 'build', 'ai-runtime'));
  } catch {}
  candidates.push(path.join(__dirname, '..', 'build', 'ai-runtime'));
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'llama-server.exe'))) return dir;
    } catch {}
  }
  return '';
}

function probeHealth(timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    const req = http.get(
      { host: SERVER_HOST, port: SERVER_PORT, path: '/health', timeout: timeoutMs || 1500 },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          if (res.statusCode === 200) return finish(true);
          finish(false);
        });
      }
    );
    req.on('error', () => finish(false));
    req.on('timeout', () => {
      req.destroy();
      finish(false);
    });
  });
}

async function waitHealth(totalMs) {
  const started = Date.now();
  while (Date.now() - started < totalMs) {
    if (await probeHealth(1500)) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

const { sha256File } = require('./fileDigest.cjs');

/**
 * تنزيل الملف مرة واحدة، مع استكمال لو النت قطع (Range)، ومتابعة التحويلات.
 */
const { downloadFile } = require('./aiDownload.cjs');

/** تنزيل الموديل: الملف بيتكتب .part وبيرجع من مكانه لو الاتصال قطع. */
function downloadModel(url, target) {
  return downloadFile(url, target, {
    totalBytes: MODEL.sizeBytes,
    timeoutMs: 180000,
    onProgress: ({ downloadedBytes, totalBytes, progress }) => {
      writeState({
        state: 'downloading',
        progress,
        downloadedBytes,
        totalBytes,
        detail: `تنزيل موديل ${MODEL.id}: ${progress}%`,
      });
    },
  });
}

async function ensureModel() {
  const target = modelPath();
  const marker = target + '.sha256';
  let size = 0;
  try {
    size = fs.statSync(target).size;
  } catch {}

  if (size === MODEL.sizeBytes && fs.existsSync(marker)) return target;

  if (size === MODEL.sizeBytes) {
    writeState({ state: 'verifying', progress: 100, detail: 'التحقق من سلامة الموديل' });
    const hash = await sha256File(target);
    if (hash === MODEL.sha256) {
      try {
        fs.writeFileSync(marker, hash);
      } catch {}
      return target;
    }
    try {
      fs.unlinkSync(target);
    } catch {}
  } else if (size > 0) {
    try {
      fs.unlinkSync(target);
    } catch {}
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  writeState({ state: 'downloading', progress: 0, downloadedBytes: 0, totalBytes: MODEL.sizeBytes, detail: `تنزيل موديل ${MODEL.id}` });
  await downloadModel(MODEL.url, target);

  writeState({ state: 'verifying', progress: 100, detail: 'التحقق من سلامة الموديل' });
  const hash = await sha256File(target);
  if (hash !== MODEL.sha256) {
    try {
      fs.unlinkSync(target);
    } catch {}
    throw new Error('بصمة الموديل اللي اتنزّل مش مطابقة، هيعيد التنزيل المرة الجاية.');
  }
  try {
    fs.writeFileSync(marker, hash);
  } catch {}
  return target;
}

function killServer() {
  if (!child) return;
  try {
    child.kill();
  } catch {}
  child = null;
}

function spawnServer(exe, args, cwd) {
  child = spawn(exe, args, {
    cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = (prefix) => (chunk) => {
    const text = String(chunk).trim();
    if (text) console.log(`[ai:${prefix}]`, text.slice(0, 500));
  };
  child.stdout.on('data', log('out'));
  child.stderr.on('data', log('err'));
  child.on('exit', (code) => {
    const wasRunning = child !== null;
    child = null;
    if (stopping) return;
    if (!wasRunning) return;
    writeState({ state: 'error', detail: `محرك الذكاء وقف (كود ${code})` });
    if (restarts < 3) {
      restarts += 1;
      setTimeout(() => {
        start().catch(() => {});
      }, 20000);
    }
  });
}

function fullArgs(modelFile) {
  return [
    '--model', modelFile,
    '--host', SERVER_HOST,
    '--port', String(SERVER_PORT),
    '--ctx-size', String(SETTINGS.contextSize),
    '--threads', String(threadCount()),
    '--threads-batch', String(threadCount()),
    '--parallel', String(SETTINGS.parallel),
    '--jinja',
    '--reasoning', 'off',
    '--reasoning-budget', '0',
    '--alias', MODEL.id,
    '--no-ui',
  ];
}

function minimalArgs(modelFile) {
  return [
    '--model', modelFile,
    '--host', SERVER_HOST,
    '--port', String(SERVER_PORT),
    '--ctx-size', String(SETTINGS.contextSize),
    '--threads', String(threadCount()),
    '--parallel', String(SETTINGS.parallel),
    '--alias', MODEL.id,
  ];
}

async function startServer(modelFile) {
  const dir = serverDir();
  if (!dir) throw new Error('محرك الذكاء المحلي مش موجود في النسخة (resources/ai-runtime).');
  const exe = path.join(dir, 'llama-server.exe');

  spawnServer(exe, fullArgs(modelFile), dir);
  if (await waitHealth(300000)) return true;

  // لو نسخة المحرك ما قبلتش معامل من المعاملات، بنرجع لأقل مجموعة تكفي.
  console.warn('[ai] full argument set did not come up, retrying minimal');
  killServer();
  spawnServer(exe, minimalArgs(modelFile), dir);
  return waitHealth(180000);
}

function clearRetry() {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

/** إعادة المحاولة لوحدنا: مفيش زرار ومفيش رسالة «نزّل الموديل بنفسك». */
function scheduleRetry(reason) {
  if (stopping || retryTimer) return;
  startAttempts += 1;
  const delay = startAttempts <= RETRY_FAST_LIMIT ? RETRY_FAST_MS : RETRY_SLOW_MS;
  writeState({
    state: 'retrying',
    progress: 0,
    detail: `الذكاء المحلي لسه مش جاهز (${reason}). هحاول تاني بعد ${Math.round(delay / 1000)} ثانية لوحده.`,
    attempts: startAttempts,
  });
  retryTimer = setTimeout(() => {
    retryTimer = null;
    start().catch(() => {});
  }, delay);
}

async function start() {
  if (starting) return starting;
  stopping = false;
  starting = (async () => {
    try {
      if (await probeHealth(1200)) {
        clearRetry();
        startAttempts = 0;
        writeState({ state: 'ready', progress: 100, detail: `${MODEL.id} شغال` });
        return true;
      }
      writeState({ state: 'starting', progress: 0, detail: 'تجهيز محرك الذكاء المحلي' });
      const modelFile = await ensureModel();
      writeState({ state: 'loading', progress: 100, detail: 'تحميل الموديل في الذاكرة' });
      const ok = await startServer(modelFile);
      if (ok) {
        clearRetry();
        startAttempts = 0;
        writeState({ state: 'ready', progress: 100, detail: `${MODEL.id} جاهز على ${SERVER_BASE}` });
        return true;
      }
      writeState({ state: 'error', progress: 100, detail: 'المحرك ما اشتغلش' });
      scheduleRetry('المحرك ما اشتغلش');
      return false;
    } catch (err) {
      const message = String((err && err.message) || err);
      writeState({ state: 'error', detail: message });
      console.warn('[ai] runtime unavailable:', message);
      // التنزيل بيرجع من مكانه لما نحاول تاني، فالمحاولة التانية بتكمل مش بتبدأ من الأول.
      scheduleRetry(message.slice(0, 120));
      return false;
    } finally {
      starting = null;
    }
  })();
  return starting;
}

function stop() {
  clearRetry();
  stopping = true;
  killServer();
}

/** المتغيرات اللي الـ hub بيشوفها — نفسها دايمًا، حتى قبل ما المحرك يجهز. */
function hubEnv() {
  return {
    LEGALAI_AI_PROVIDER: 'openai',
    LEGALAI_AI_BASE_URL: SERVER_BASE,
    LEGALAI_AI_MODEL: MODEL.id,
    LEGALAI_AI_MANAGED: '1',
    LEGALAI_AI_TEMPERATURE: String(SETTINGS.temperature),
    LEGALAI_AI_MAX_TOKENS: String(SETTINGS.maxTokens),
    LEGALAI_AI_TIMEOUT_MS: String(SETTINGS.timeoutMs),
  };
}

function summary() {
  return {
    managed: true,
    model: MODEL.id,
    baseUrl: SERVER_BASE,
    state: lastState.state || 'idle',
    progress: typeof lastState.progress === 'number' ? lastState.progress : 0,
    detail: lastState.detail || null,
    settings: {
      contextSize: SETTINGS.contextSize,
      threads: threadCount(),
      temperature: SETTINGS.temperature,
      maxTokens: SETTINGS.maxTokens,
      timeoutMs: SETTINGS.timeoutMs,
    },
  };
}

module.exports = { start, stop, hubEnv, summary, MODEL, SETTINGS, SERVER_BASE, statePath };
