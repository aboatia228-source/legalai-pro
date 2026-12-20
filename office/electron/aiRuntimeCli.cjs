'use strict';
/**
 * محرك الذكاء المحلي لنسخة Tauri — من غير إلكترون.
 *
 * نفس اللي aiRuntime.cjs بيعمله في غلاف إلكترون: بينزّل الموديل لو ناقص،
 * بيتأكد من بصمته، بيشغّل llama-server من موارد الحزمة، بيكتب الحالة في
 * ai-runtime-state.json، وبيستقبل طلب إعادة المحاولة من الواجهة بملف.
 *
 * بيتشغّل بـnode الـsidecar اللي جوه الحزمة، من هوك التثبيت أو أول تشغيل.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { MODEL, SETTINGS } = require('./aiModel.cjs');
const { downloadFile } = require('./aiDownload.cjs');
const { sha256File } = require('./fileDigest.cjs');

const SERVER_HOST = '127.0.0.1';
const SERVER_PORT = 11435;
const SERVER_BASE = `http://${SERVER_HOST}:${SERVER_PORT}`;
const MIN_FREE_BYTES = MODEL.sizeBytes + 512 * 1024 * 1024; // الموديل + هامش

function dataDir() {
  const fromEnv = String(process.env.LEGALAI_DATA_DIR || '').trim();
  if (fromEnv) return fromEnv;
  const base = String(process.env.LOCALAPPDATA || '').trim() || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'LegalAIPro-Main');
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

/** مكان المحرك: موارد الحزمة، أو متغير بيئة للتطوير. */
function serverDir() {
  const fromEnv = String(process.env.LEGALAI_AI_RUNTIME_DIR || '').trim();
  const candidates = [fromEnv, path.join(__dirname, '..', 'ai-runtime'), path.join(__dirname, '..', 'build', 'ai-runtime')].filter(Boolean);
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'llama-server.exe'))) return dir;
    } catch {}
  }
  return '';
}

function writeState(patch) {
  const next = { ...patch, model: MODEL.id, baseUrl: SERVER_BASE, updatedAt: new Date().toISOString() };
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(statePath(), JSON.stringify(next), 'utf-8');
  } catch {}
  return next;
}

function freeBytes(dir) {
  try {
    const stat = fs.statfsSync(dir);
    return Number(stat.bavail) * Number(stat.bsize);
  } catch {
    return -1;
  }
}

function probeHealth(timeoutMs) {
  return new Promise((resolve) => {
    const req = http.get({ host: SERVER_HOST, port: SERVER_PORT, path: '/health', timeout: timeoutMs || 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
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

async function ensureModel() {
  const target = modelPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const marker = `${target}.sha256`;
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

  // مساحة كافية قبل ما نبدأ: رسالة بالعربي بدل ما التنزيل يموت عند ٩٠٪.
  const free = freeBytes(runtimeRoot());
  if (free >= 0 && free < MIN_FREE_BYTES) {
    const need = (MODEL.sizeBytes / 1073741824).toFixed(2);
    writeState({
      state: 'error',
      progress: 0,
      detail: `مساحة القرص مش كافية: محتاج ${need} جيجا فاضية عشان ينزّل الموديل. فضّي مساحة وحاول تاني.`,
    });
    throw new Error('NOT_ENOUGH_DISK_SPACE');
  }

  writeState({ state: 'downloading', progress: 0, downloadedBytes: 0, totalBytes: MODEL.sizeBytes, detail: `تنزيل موديل ${MODEL.id}` });
  await downloadFile(MODEL.url, target, {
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

function spawnServer(exe, args, cwd) {
  const child = spawn(exe, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  child.on('exit', (code) => {
    writeState({ state: 'error', detail: `محرك الذكاء وقف (كود ${code})` });
    process.exitCode = 1;
  });
  return child;
}

function serverArgs(modelFile) {
  return [
    '--model', modelFile,
    '--host', SERVER_HOST,
    '--port', String(SERVER_PORT),
    '--ctx-size', String(SETTINGS.contextSize),
    '--threads', String(Math.min(4, Math.max(2, (os.cpus() || []).length || 4))),
    '--threads-batch', String(Math.min(4, Math.max(2, (os.cpus() || []).length || 4))),
    '--parallel', String(SETTINGS.parallel),
    '--jinja',
    '--reasoning', 'off',
    '--reasoning-budget', '0',
    '--alias', MODEL.id,
    '--no-ui',
  ];
}

async function main() {
  writeState({ state: 'starting', progress: 0, detail: 'تجهيز محرك الذكاء المحلي' });
  if (await probeHealth(1200)) {
    writeState({ state: 'ready', progress: 100, detail: `${MODEL.id} شغال` });
    return;
  }
  const dir = serverDir();
  if (!dir) {
    writeState({ state: 'error', detail: 'محرك الذكاء المحلي مش موجود في النسخة (resources/ai-runtime).' });
    process.exitCode = 1;
    return;
  }
  const modelFile = await ensureModel();
  writeState({ state: 'loading', progress: 100, detail: 'تحميل الموديل في الذاكرة' });
  spawnServer(path.join(dir, 'llama-server.exe'), serverArgs(modelFile), dir);
  const ok = await waitHealth(300000);
  writeState(
    ok
      ? { state: 'ready', progress: 100, detail: `${MODEL.id} جاهز على ${SERVER_BASE}` }
      : { state: 'error', progress: 100, detail: 'المحرك ما اشتغلش' }
  );
  if (!ok) process.exitCode = 1;
}

main().catch((err) => {
  writeState({ state: 'error', progress: 0, detail: String((err && err.message) || err).slice(0, 200) });
  process.exitCode = 1;
});
