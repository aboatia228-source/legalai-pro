'use strict';
/**
 * نواة محرك الذكاء المحلي — نسخة واحدة من الدوال المشتركة بين المضيف
 * (aiRuntime.cjs، جوه إلكترون) والـCLI (aiRuntimeCli.cjs، الـsidecar في Tauri).
 *
 * الفروق بين البيئتين بتتحدد بالباراميترات، مش بنسخ كود:
 *   getDataDir()            منين مجلد البيانات
 *   getServerDirCandidates() أماكن محرك llama-server
 *   returnChild             spawnServer بيرجّع الـchild ولا لأ
 *   mergeState              writeState بيدمج الحالة السابقة ولا بيكتب الجديدة بس
 *   healthWaitForBody       probeHealth بيستنى نهاية جسم الرد ولا بيقرر من الهيدرز
 *   checkDiskSpace          فحص المساحة الفاضية قبل تنزيل الموديل
 *   download(target)        تنزيل الموديل (المضيف والـCLI لكل واحد مساره)
 *   onServerExit(code, wasRunning)  اللي بيحصل لما المحرك يقف
 */

function createAiRuntimeCore(options) {
  const opts = options || {};
  const fs = opts.fs;
  const path = opts.path;
  const http = opts.http;
  const MODEL = opts.MODEL;
  const spawn = opts.spawn;
  const sha256File = opts.sha256File;
  const download = opts.download;
  const SERVER_HOST = String(opts.serverHost || '127.0.0.1');
  const SERVER_PORT = Number(opts.serverPort || 11435);
  const SERVER_BASE = `http://${SERVER_HOST}:${SERVER_PORT}`;
  const returnChild = opts.returnChild === true;
  const mergeState = opts.mergeState === true;
  const healthWaitForBody = opts.healthWaitForBody === true;
  const checkDiskSpace = opts.checkDiskSpace === true;
  const minFreeBytes = Number(opts.minFreeBytes || 0);
  const getDataDir = typeof opts.getDataDir === 'function' ? opts.getDataDir : () => process.cwd();
  const getServerDirCandidates = typeof opts.getServerDirCandidates === 'function' ? opts.getServerDirCandidates : () => [];
  const onServerExit = typeof opts.onServerExit === 'function' ? opts.onServerExit : () => {};
  const onStdout = typeof opts.onStdout === 'function' ? opts.onStdout : () => {};
  const onStderr = typeof opts.onStderr === 'function' ? opts.onStderr : () => {};

  let lastState = {};
  let child = null;

  function dataDir() {
    return String(getDataDir() || '');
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

  function writeState(patch) {
    const base = mergeState ? lastState : {};
    lastState = {
      ...base,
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

  function serverDir() {
    for (const candidate of (getServerDirCandidates() || [])) {
      const dir = String(candidate || '').trim();
      if (!dir) continue;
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
          if (!healthWaitForBody) {
            if (res && typeof res.resume === 'function') res.resume();
            finish(res.statusCode === 200);
            return;
          }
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

  function freeBytes(dir) {
    try {
      const stat = fs.statfsSync(dir);
      return Number(stat.bavail) * Number(stat.bsize);
    } catch {
      return -1;
    }
  }

  async function ensureModel() {
    const target = modelPath();
    // المجلد لازم يكون موجود قبل فحص المساحة: statfsSync بيرمي على مجلد مش موجود
    // (تثبيت جديد) فبيرجع -1 والفحص يتخطى بصمت والتنزيل يمشي من غير فحص.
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

    if (checkDiskSpace) {
      const free = freeBytes(runtimeRoot());
      if (free >= 0 && free < minFreeBytes) {
        const need = (MODEL.sizeBytes / 1073741824).toFixed(2);
        writeState({
          state: 'error',
          progress: 0,
          detail: `مساحة القرص مش كافية: محتاج ${need} جيجا فاضية عشان ينزّل الموديل. فضّي مساحة وحاول تاني.`,
        });
        throw new Error('NOT_ENOUGH_DISK_SPACE');
      }
    }

    writeState({ state: 'downloading', progress: 0, downloadedBytes: 0, totalBytes: MODEL.sizeBytes, detail: `تنزيل موديل ${MODEL.id}` });
    await download(target);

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
    child = spawn(exe, args, {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (child && child.stdout && typeof child.stdout.on === 'function') child.stdout.on('data', (chunk) => onStdout(chunk));
    if (child && child.stderr && typeof child.stderr.on === 'function') child.stderr.on('data', (chunk) => onStderr(chunk));
    if (child && typeof child.on === 'function') {
      child.on('exit', (code) => {
        const wasRunning = child !== null;
        child = null;
        onServerExit(code, wasRunning);
      });
    }
    return returnChild ? child : undefined;
  }

  function getChild() {
    return child;
  }

  function killChild() {
    if (!child) return;
    try {
      child.kill();
    } catch {}
    child = null;
  }

  return {
    dataDir,
    runtimeRoot,
    modelPath,
    statePath,
    writeState,
    serverDir,
    probeHealth,
    waitHealth,
    ensureModel,
    spawnServer,
    getChild,
    killChild,
  };
}

module.exports = { createAiRuntimeCore };
