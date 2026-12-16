'use strict';
/**
 * محرك الذكاء الصناعي المحلي — مدمج في نسخة المكتب (Main).
 *
 * الفكرة: المستخدم ما يظبطش أي إعداد. النسخة بتشيل محرك تشغيل صغير
 * (llama.cpp's llama-server.exe، رخصة MIT، ~70 ميجا) جوّاها، وأول مرة
 * التطبيق يفتح بينزّل أوزان موديل qwen3-4b (Q4_K_M، ~2.5 جيجا) مرة واحدة
 * في مجلد بيانات النسخة، وبعدها بيشتغل أوفلاين للأبد.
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
  id: 'qwen3-4b',
  fileName: 'Qwen3-4B-Q4_K_M.gguf',
  url: 'https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf',
  sizeBytes: 2497280256,
  sha256: '7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5',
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

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * تنزيل الملف مرة واحدة، مع استكمال لو النت قطع (Range)، ومتابعة التحويلات.
 */
function downloadFile(url, target) {
  const part = target + '.part';
  const resumeFrom = () => {
    try {
      return fs.statSync(part).size;
    } catch {
      return 0;
    }
  };

  return new Promise((resolve, reject) => {
    const request = (currentUrl, redirectsLeft) => {
      let startAt = resumeFrom();
      if (startAt >= MODEL.sizeBytes) {
        try {
          fs.renameSync(part, target);
          return resolve();
        } catch (err) {
          return reject(err);
        }
      }
      const lib = String(currentUrl).startsWith('https:') ? https : http;
      const headers = { 'User-Agent': 'LegalAI-Pro' };
      if (startAt > 0) headers.Range = `bytes=${startAt}-`;
      const req = lib.get(currentUrl, { headers }, (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) return reject(new Error('تحويلات كثيرة أثناء تنزيل الموديل'));
          return request(new URL(res.headers.location, currentUrl).toString(), redirectsLeft - 1);
        }
        if (status === 416) {
          res.resume();
          try {
            fs.renameSync(part, target);
            return resolve();
          } catch (err) {
            return reject(err);
          }
        }
        if (status !== 200 && status !== 206) {
          res.resume();
          return reject(new Error(`تنزيل الموديل رجع HTTP ${status}`));
        }
        const appending = status === 206 && startAt > 0;
        if (!appending) startAt = 0;
        const out = fs.createWriteStream(part, { flags: appending ? 'a' : 'w' });
        let received = startAt;
        let lastReport = 0;
        res.on('data', (chunk) => {
          received += chunk.length;
          const now = Date.now();
          if (now - lastReport > 1500) {
            lastReport = now;
            const pct = Math.min(99, Math.floor((received / MODEL.sizeBytes) * 100));
            writeState({
              state: 'downloading',
              progress: pct,
              downloadedBytes: received,
              totalBytes: MODEL.sizeBytes,
              detail: `تنزيل موديل ${MODEL.id}: ${pct}%`,
            });
          }
        });
        res.on('error', reject);
        out.on('error', reject);
        res.pipe(out);
        out.on('finish', () => {
          out.close(() => {
            try {
              fs.renameSync(part, target);
              resolve();
            } catch (err) {
              reject(err);
            }
          });
        });
      });
      req.on('error', reject);
      req.setTimeout(180000, () => req.destroy(new Error('انتهت مهلة تنزيل الموديل')));
    };
    request(url, 6);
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
  await downloadFile(MODEL.url, target);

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

async function start() {
  if (starting) return starting;
  starting = (async () => {
    try {
      if (await probeHealth(1200)) {
        writeState({ state: 'ready', progress: 100, detail: `${MODEL.id} شغال` });
        return true;
      }
      writeState({ state: 'starting', progress: 0, detail: 'تجهيز محرك الذكاء المحلي' });
      const modelFile = await ensureModel();
      writeState({ state: 'loading', progress: 100, detail: 'تحميل الموديل في الذاكرة' });
      const ok = await startServer(modelFile);
      writeState(
        ok
          ? { state: 'ready', progress: 100, detail: `${MODEL.id} جاهز على ${SERVER_BASE}` }
          : { state: 'error', progress: 100, detail: 'المحرك ما اشتغلش' }
      );
      return ok;
    } catch (err) {
      const message = String((err && err.message) || err);
      writeState({ state: 'error', detail: message });
      console.warn('[ai] runtime unavailable:', message);
      return false;
    } finally {
      starting = null;
    }
  })();
  return starting;
}

function stop() {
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
