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

// النواة المشتركة مع المضيف، والفروق هنا باراميترات مش نسخ كود.
const { createAiRuntimeCore } = require(path.join(__dirname, 'aiRuntimeCore.cjs'));
const runtimeCore = createAiRuntimeCore({
  fs, path, os, http, MODEL, SETTINGS, spawn, sha256File,
  getDataDir: () => {
    const fromEnv = String(process.env.LEGALAI_DATA_DIR || '').trim();
    if (fromEnv) return fromEnv;
    const base = String(process.env.LOCALAPPDATA || '').trim() || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'LegalAIPro-Main');
  },
  getServerDirCandidates: () => {
    const fromEnv = String(process.env.LEGALAI_AI_RUNTIME_DIR || '').trim();
    return [fromEnv, path.join(__dirname, '..', 'ai-runtime'), path.join(__dirname, '..', 'build', 'ai-runtime')];
  },
  returnChild: true,
  mergeState: false,
  healthWaitForBody: false,
  checkDiskSpace: true,
  minFreeBytes: MIN_FREE_BYTES,
  download: (target) => downloadFile(MODEL.url, target, {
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
  }),
  onServerExit: (code) => {
    writeState({ state: 'error', detail: `محرك الذكاء وقف (كود ${code})` });
    process.exitCode = 1;
  },
});
const { dataDir, runtimeRoot, modelPath, statePath, writeState, serverDir, probeHealth, waitHealth, ensureModel, spawnServer } = runtimeCore;


/** مكان المحرك: موارد الحزمة، أو متغير بيئة للتطوير. */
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
