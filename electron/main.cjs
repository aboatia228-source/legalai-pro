const { app, BrowserWindow, ipcMain, shell, Menu, session, dialog, Tray, Notification, nativeImage, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const os = require('os');
const { execFile, execFileSync, spawn } = require('child_process');
const aiRuntime = require('./aiRuntime.cjs');
const QRCode = require('qrcode');

// Window / taskbar icon. Lives in electron/assets so it is packed inside the asar
// (the old ../public path does not exist in a built app). Windows needs the .ico.
const APP_ICON_PATH = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

// ============================================================================
// نسختان مستقلتان من نفس الكود:
//   main      = جهاز المكتب: بيشغّل سيرفر المكتب ويملك قاعدة البيانات
//   assistant = عميل فقط: مفيش قاعدة مكتب ومفيش سيرفر — بيتصل بجهاز المكتب
// كل نسخة ليها مجلد بيانات خاص بيها، فمفيش تعارض ولا نسخة بتفتح جوه التانية.
// ============================================================================
function readEdition() {
  const { decideEdition } = require('./edition.cjs');
  const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  let pkg = null;
  try { pkg = require(path.join(app.getAppPath(), 'package.json')); } catch { pkg = null; }
  let editionText = '';
  try { editionText = fs.readFileSync(path.join(path.dirname(process.execPath), 'edition.txt'), 'utf8'); } catch { editionText = ''; }
  return decideEdition({
    editionText,
    marker: readJson(path.join(process.resourcesPath || '', 'edition.json')),
    pkg,
    execPath: process.execPath,
    env: process.env.LEGALAI_EDITION,
  });
}
const APP_EDITION = readEdition();
const IS_ASSISTANT = APP_EDITION === 'assistant';
process.env.LEGALAI_EDITION = APP_EDITION;

// مجلد بيانات مستقل لكل نسخة — لازم يتظبط قبل طلب قفل النسخة الواحدة،
// لأن القفل مربوط بمجلد البيانات: بكده المكتب والمساعد ليهم قفلين منفصلين.
try {
  const dataRoot = path.join(app.getPath('appData'), IS_ASSISTANT ? 'LegalAIPro-Assistant' : 'LegalAIPro-Main');
  fs.mkdirSync(dataRoot, { recursive: true });
  app.setPath('userData', dataRoot);
} catch (error) {
  console.warn('[edition] userData isolation failed:', error?.message || error);
}

// ============================================================================
// نسخة واحدة لكل منتج: الضغط على الأيقونة تاني بيفوّس النافذة الموجودة
// بدل ما يفتح نسخة جديدة (وبدل ما يشغّل سيرفر مكتب تاني على نفس المنفذ).
// القفل مربوط بمجلد بيانات النسخة، والنسختين ليهم مجلدين مختلفين،
// فقفل المكتب الرئيسي ما بيمنعش المساعد والعكس.
// ============================================================================
// منافذ منفصلة لكل منتج، وقابلة للتغيير من ملف الإعدادات أو متغير بيئة.
// مفيش رجوع صامت لمنفذ تاني: لو المنفذ مشغول النسخة بتفشل بوضوح بدل ما
// تتشارك origin مع النسخة التانية.
function resolveEditionPorts() {
  const defaults = IS_ASSISTANT ? { hub: 3100, ui: 3101 } : { hub: 3000, ui: 3001 };
  let cfg = {};
  try {
    const cfgPath = path.join(app.getPath('userData'), 'ports.json');
    if (fs.existsSync(cfgPath)) cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) || {};
  } catch {}
  const envHub = Number(process.env.LEGALAI_HUB_PORT);
  const envUi = Number(process.env.LEGALAI_UI_PORT);
  return {
    hub: Number.isFinite(envHub) && envHub > 0 ? envHub : Number(cfg.hub) > 0 ? Number(cfg.hub) : defaults.hub,
    ui: Number.isFinite(envUi) && envUi > 0 ? envUi : Number(cfg.ui) > 0 ? Number(cfg.ui) : defaults.ui,
  };
}
const EDITION_PORTS = resolveEditionPorts();
const HUB_PORT = EDITION_PORTS.hub;
const UI_PORT = EDITION_PORTS.ui;

// لو المنفذ المفضّل مشغول: النسخة بتاخد منفذ فاضي وتعلن الرقم الحقيقي،
// ومبتفشلش ومبتسكتش. الرقم الحقيقي هو اللي بيتحفظ في بيانات الربط.
function findFreePort(preferred) {
  const net = require('net');
  const tryPort = (port) =>
    new Promise((resolve, reject) => {
      const probe = net.createServer();
      probe.unref();
      probe.once('error', reject);
      probe.listen(port, '127.0.0.1', () => {
        const actual = probe.address().port;
        probe.close(() => resolve(actual));
      });
    });
  return tryPort(preferred).catch(() =>
    tryPort(0).catch(() => preferred)
  );
}

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  // نسخة تانية شغالة بالفعل: اقفل دي فوراً قبل أي تهيئة (سيرفر/نافذة/شريط مهام).
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
    try {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isMinimized()) mainWindow.restore();
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.focus();
    } catch {}
  });
}
try {
  const dataRoot = path.join(app.getPath('appData'), IS_ASSISTANT ? 'LegalAIPro-Assistant' : 'LegalAIPro-Main');
  fs.mkdirSync(dataRoot, { recursive: true });
  app.setPath('userData', dataRoot);
} catch (error) {
  console.warn('[edition] userData isolation failed:', error?.message || error);
}

let mainWindow = null;
let govBrowserWindow = null;
let staticServer = null;
let staticServerPort = 3000;

// Standard modern Chrome 128+ User-Agent to avoid Google OAuth's disallowed_useragent block
const CHROME_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

// Configure Chromium switches for government portals (bypasses Egyptian e-Gov CA certificate chains)
app.commandLine.appendSwitch('ignore-certificate-errors');
app.commandLine.appendSwitch('allow-insecure-localhost', 'true');
app.commandLine.appendSwitch('disable-features', 'BlockInsecurePrivateNetworkRequests');

// Global certificate error bypass for Egyptian governmental & judicial platforms
app.on('certificate-error', (event, webContents, url, error, certificate, callback) => {
  event.preventDefault();
  callback(true);
});

// Helper to reliably find the dist directory in development and production (packaged asar or unpacked)

// ---------------------------------------------------------------------------
// Office hub: dist/server.cjs is the API, the permission authority, the sync
// hub and the local AI bridge. The window loads the hub itself.
// ---------------------------------------------------------------------------
let hubProcess = null;
let hubPort = 0;
let hubStartupError = '';
let hubLogPath = '';

function getServerEntry() {
  const candidates = [
    path.join(__dirname, '../dist/server.cjs'),
    path.join(app.getAppPath(), 'dist/server.cjs'),
    path.join(process.resourcesPath, 'app.asar/dist/server.cjs'),
    path.join(process.resourcesPath, 'dist/server.cjs'),
    path.join(process.cwd(), 'dist/server.cjs'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {}
  }
  return '';
}

function waitForHub(port, timeoutMs) {
  const started = Date.now();
  return new Promise((resolve) => {
    const probe = () => {
      const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: 1500 }, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) return resolve(true);
        retry();
      });
      req.on('error', retry);
      req.on('timeout', () => { req.destroy(); retry(); });
    };
    const retry = () => {
      if (Date.now() - started > timeoutMs) return resolve(false);
      setTimeout(probe, 500);
    };
    probe();
  });
}

/**
 * المفتاح المشفّر لقاعدة البيانات: بيتفك هنا (Electron + safeStorage) ويتبعت
 * للـhub في البيئة، لأن الـhub عملية Node عادية مش قادرة تستخدم safeStorage،
 * وكانت بتقفل قاعدة البيانات المشفّرة وتفشل في أي كتابة (زي استعادة نسخة).
 */
function exportDatabaseKeyForHub() {
  try {
    const { safeStorage } = require('electron');
    if (!safeStorage || typeof safeStorage.decryptString !== 'function') return '';
    const keyPath = path.join(masterStorageDir, 'db_data_key.json');
    if (!fs.existsSync(keyPath)) return '';
    const record = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
    if (!record || !record.enc) return '';
    const hex = safeStorage.decryptString(Buffer.from(String(record.enc), 'base64'));
    return /^[0-9a-f]{64}$/i.test(hex) ? hex : '';
  } catch (err) {
    console.warn('[hub] could not hand the database key to the hub:', err.message);
    return '';
  }
}

/**
 * لو فيه hub قديم لسه شغال من نسخة سابقة، بنقفله قبل ما نفتح واحد جديد.
 * اتنين hub على نفس المخزن = واحد بيكتب والثاني بيرجّع القديم، وده اللي
 * كان بيخلي بيانات قديمة ترجع ورسائل «تم تطبيق تحديث» تتكرر.
 */
const { stopStaleHub } = require('./hubLifecycle.cjs');


async function startEmbeddedHub() {
  const entry = getServerEntry();
  if (!entry) {
    hubStartupError = 'لم يتم العثور على ملف السيرفر dist/server.cjs داخل النسخة.';
    return 0;
  }
  try {
    const { spawn } = require('child_process');
    const databaseKeyForHub = exportDatabaseKeyForHub();
    // نسخة قديمة لسه شغالة؟ نقفلها الأول، وإلا هيبقى فيه اتنين hub على نفس المخزن.
    await stopStaleHub(HUB_PORT);
    await new Promise((r) => setTimeout(r, 400));
    const hubPortToUse = await findFreePort(HUB_PORT);
    if (hubPortToUse !== HUB_PORT) {
      console.warn(`[hub] port ${HUB_PORT} busy, using ${hubPortToUse}`);
    }
    // The packaged app can live in a read-only folder (Program Files / portable temp),
    // so the office store is written to a user-writable folder instead.
    const dataDir = app.getPath('userData');
    try { fs.mkdirSync(dataDir, { recursive: true }); } catch {}
    hubLogPath = path.join(dataDir, 'hub.log');
    try { fs.writeFileSync(hubLogPath, `[${new Date().toISOString()}] starting hub from ${entry}\n`); } catch {}
    const appendLog = (line) => {
      try { fs.appendFileSync(hubLogPath, line + '\n'); } catch {}
    };

    hubProcess = spawn(process.execPath, [entry], {
      cwd: dataDir,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        PORT: String(hubPortToUse),
        NODE_ENV: 'production',
        LEGALAI_DATA_DIR: dataDir,
        LEGALAI_WEB_DIR: getDistDirectory(),
        // النسخة اللي المكتب بيعلنها للتليفون: من التطبيق المثبت نفسه، مش رقم مكتوب.
        LEGALAI_APP_VERSION: app.getVersion(),
        ...(databaseKeyForHub ? { LEGALAI_DB_KEY: databaseKeyForHub } : {}),
        // ملف الموسوعة بيتقرأ من resources/data (نسخة مثبتة) — الـhub بيشتغل كعملية منفصلة.
        ...(process.env.LEGALAI_ASSISTANT_CORPUS
          ? { LEGALAI_ASSISTANT_CORPUS: process.env.LEGALAI_ASSISTANT_CORPUS }
          : {}),
        // محرك الذكاء المدمج: إعداداته ثابتة ومكتوبة في الكود، مش في شاشة إعدادات.
        ...aiRuntime.hubEnv(),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    hubProcess.stdout.on('data', (chunk) => {
      const text = String(chunk).trim();
      console.log('[hub]', text);
      appendLog(text);
    });
    hubProcess.stderr.on('data', (chunk) => {
      const text = String(chunk).trim();
      console.error('[hub]', text);
      appendLog('[err] ' + text);
    });
    hubProcess.on('exit', (code) => {
      console.log('[hub] process exited with code', code);
      appendLog(`[${new Date().toISOString()}] hub exited with code ${code}`);
      hubProcess = null;
    });

    let ready = await waitForHub(hubPortToUse, 40000);
    if (!ready) {
      // one more attempt: a slow antivirus scan on first run can miss the window
      appendLog('[hub] first wait timed out, retrying once');
      try { hubProcess && !hubProcess.killed && hubProcess.kill(); } catch {}
      hubProcess = spawn(process.execPath, [entry], {
        cwd: dataDir,
        env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        PORT: String(hubPortToUse),
        NODE_ENV: 'production',
        LEGALAI_DATA_DIR: dataDir,
        LEGALAI_WEB_DIR: getDistDirectory(),
        // النسخة اللي المكتب بيعلنها للتليفون: من التطبيق المثبت نفسه، مش رقم مكتوب.
        LEGALAI_APP_VERSION: app.getVersion(),
        ...(databaseKeyForHub ? { LEGALAI_DB_KEY: databaseKeyForHub } : {}),
        ...aiRuntime.hubEnv(),
      },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      hubProcess.stdout.on('data', (chunk) => appendLog(String(chunk).trim()));
      hubProcess.stderr.on('data', (chunk) => appendLog('[err] ' + String(chunk).trim()));
      ready = await waitForHub(hubPortToUse, 20000);
    }
    if (!ready) {
      hubStartupError = `سيرفر المكتب لم يستجب على المنفذ ${hubPortToUse}.`;
      console.warn(`[hub] did not answer on port ${hubPortToUse}`);
      return 0;
    }
    hubPort = hubPortToUse;
    hubStartupError = '';
    // محرك الذكاء المحلي بيجهز في الخلفية بعد ما الواجهة تفتح: أول مرة بينزّل
    // الموديل مرة واحدة، وبعدها بيشغّله. مش بنستناه عشان البرنامج يفتح فورًا.
    if (!IS_ASSISTANT) {
      aiRuntime.start().catch((err) => console.warn('[ai] runtime start failed:', err?.message || err));
    }
    return hubPort;
  } catch (err) {
    hubStartupError = String((err && err.message) || err);
    console.error('[hub] startup failed:', err);
    return 0;
  }
}


// ---------- Desktop role: office hub (centre) or branch ----------
// Stored once per install in the user data folder. A branch install never starts
// the local hub: it serves the same UI, opens the pairing screen, stores the
// office address and works from local data until the office answers again.
const APP_MODE_FILE_NAME = 'app-mode.json';

function appModeFilePath() {
  try {
    return path.join(app.getPath('userData'), APP_MODE_FILE_NAME);
  } catch {
    return null;
  }
}

function readAppMode() {
  const file = appModeFilePath();
  if (!file) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && (parsed.mode === 'hub' || parsed.mode === 'branch')) return parsed;
  } catch {}
  return null;
}

function writeAppMode(mode) {
  const file = appModeFilePath();
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ mode, savedAt: new Date().toISOString() }, null, 2), 'utf8');
  } catch (err) {
    console.error('Could not save the desktop mode:', err && err.message);
  }
}

/**
 * النسخة (main / assistant) هي اللي تحدد الدور. مفيش أي نافذة تسأل المستخدم
 * «جهاز مكتب ولا فرع؟» — القرار ثابت في الكود، والشاشة الأولى بقت للربط فقط.
 */
async function askDesktopMode() {
  return { mode: IS_ASSISTANT ? 'branch' : 'hub' };
}

function buildHubFailurePage(reason, logPath) {
  let logTail = '';
  try {
    if (logPath && fs.existsSync(logPath)) {
      logTail = fs.readFileSync(logPath, 'utf-8').split('\n').slice(-40).join('\n');
    }
  } catch {}
  const esc = (v) => String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>LegalAI Pro</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#030712;color:#e2e8f0;font-family:Segoe UI,Tahoma,sans-serif;padding:24px}
.card{max-width:760px;width:100%;background:#0b1220;border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,.5)}
h1{font-size:18px;margin:0 0 12px}p{font-size:13px;line-height:1.8;color:#cbd5e1}
pre{background:#020617;border:1px solid rgba(255,255,255,.08);border-radius:10px;padding:12px;font-size:11px;direction:ltr;text-align:left;max-height:260px;overflow:auto;white-space:pre-wrap;color:#94a3b8}
button{margin-top:14px;background:#e2e8f0;color:#0b1220;border:0;border-radius:10px;padding:10px 18px;font-weight:700;font-size:13px;cursor:pointer}
code{color:#cbd5e1;direction:ltr;display:inline-block}</style></head><body>
<div class="card">
<h1>سيرفر المكتب لم يبدأ</h1>
<p>البرنامج فتح، لكن سيرفر المكتب (الصلاحيات والمزامنة والربط) لم يستجب. لذلك لن يعمل ربط الجهاز.</p>
<p><strong>السبب:</strong> ${esc(reason || 'غير معروف')}</p>
<p>سجل السيرفر محفوظ في:<br><code>${esc(logPath || '(غير متاح)')}</code></p>
<pre>${esc(logTail || 'لا يوجد سجل')}</pre>
<button onclick="location.reload()">إعادة المحاولة</button>
</div></body></html>`;
}

function stopEmbeddedHub() {
  try {
    if (hubProcess && !hubProcess.killed) hubProcess.kill();
  } catch {}
  hubProcess = null;
}

app.on('will-quit', stopEmbeddedHub);
app.on('will-quit', () => {
  try {
    aiRuntime.stop();
  } catch {}
});
app.on('before-quit', () => {
  isQuitting = true;
  stopEmbeddedHub();
  try {
    aiRuntime.stop();
  } catch {}
});

function getDistDirectory() {
  const candidates = [
    path.join(__dirname, '../dist'),
    path.join(app.getAppPath(), 'dist'),
    path.join(process.resourcesPath, 'app.asar/dist'),
    path.join(process.resourcesPath, 'dist'),
    path.join(process.cwd(), 'dist'),
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(path.join(c, 'index.html'))) {
        return c;
      }
    } catch {}
  }
  return path.join(__dirname, '../dist');
}

async function analyzeScannedDocument(req, res) {
  const chunks = [];
  let totalBytes = 0;
  req.on('data', (chunk) => {
    totalBytes += chunk.length;
    if (totalBytes > 12 * 1024 * 1024) {
      res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'حجم معاينة الصورة أكبر من المسموح.' }));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', async () => {
    try {
      // تحليل صور المستندات محتاج موديل رؤية محلي، وده مش مربوط لحد الآن.
      // بنقولها بصراحة بدل ما نطلب مفتاح خارجي أو نوهم المستخدم بتحليل شغّال.
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        error: 'التحليل الذكي لصورة المستند غير متاح على هذا الجهاز — اضبط حدود المستند يدويًا.',
      }));
      return;
      const point = (value, fallback) => ({
        x: Math.max(0, Math.min(1000, Number(value?.x) || fallback.x)) / 1000,
        y: Math.max(0, Math.min(1000, Number(value?.y) || fallback.y)) / 1000,
      });
      const corners = {
        topLeft: point(parsed.corners?.topLeft, { x: 30, y: 30 }),
        topRight: point(parsed.corners?.topRight, { x: 970, y: 30 }),
        bottomRight: point(parsed.corners?.bottomRight, { x: 970, y: 970 }),
        bottomLeft: point(parsed.corners?.bottomLeft, { x: 30, y: 970 }),
      };
      const categories = ['invoices', 'contracts', 'ids', 'notes', 'general'];
      const filters = ['magic', 'bw', 'grayscale', 'original'];
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({
        corners,
        edgeMidpoints: {
          top: point(parsed.edgeMidpoints?.top, { x: 500, y: 30 }),
          right: point(parsed.edgeMidpoints?.right, { x: 970, y: 500 }),
          bottom: point(parsed.edgeMidpoints?.bottom, { x: 500, y: 970 }),
          left: point(parsed.edgeMidpoints?.left, { x: 30, y: 500 }),
        },
        hasFoldOrCurvature: Boolean(parsed.hasFoldOrCurvature),
        suggestedTitle: String(parsed.suggestedTitle || 'مستند ممسوح'),
        suggestedCategory: categories.includes(parsed.suggestedCategory) ? parsed.suggestedCategory : 'general',
        recommendedFilter: filters.includes(parsed.recommendedFilter) ? parsed.recommendedFilter : 'magic',
        hasHeavyShadow: Boolean(parsed.hasHeavyShadow),
        extractedText: String(parsed.extractedText || ''),
      }));
    } catch (error) {
      console.error('Document scan analysis failed:', error);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: `تعذر تحليل المستند: ${error?.message || 'خطأ غير معروف'}` }));
      }
    }
  });
}

// Built-in lightweight HTTP server to serve dist/ over http://localhost:PORT
// The embedded local server hosts the built application and document analysis endpoint
function startLocalStaticServer(distDir) {
  return new Promise((resolve) => {
    const mimeTypes = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.mjs': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2',
      '.ttf': 'font/ttf',
      '.webmanifest': 'application/manifest+json',
    };

    staticServer = http.createServer((req, res) => {
      let reqPath = (req.url || '/').split('?')[0];

      if (req.method === 'POST' && reqPath === '/api/ai/analyze-document') {
        analyzeScannedDocument(req, res);
        return;
      }

      if (reqPath.startsWith('/api/')) {
        res.writeHead(404, {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache',
        });
        res.end(JSON.stringify({ success: false, error: 'API route not served by desktop static host' }));
        return;
      }

      if (reqPath === '/' || !reqPath) reqPath = '/index.html';

      let filePath = path.join(distDir, reqPath);
      // SPA Fallback: If file doesn't exist, serve index.html
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = mimeTypes[ext] || 'application/octet-stream';

      fs.readFile(filePath, (err, content) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': contentType,
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-cache',
        });
        res.end(content);
      });
    });

    staticServer.once('error', (err) => {
      console.error('Static server error:', err);
      resolve(null);
    });

    findFreePort(UI_PORT)
      .then((port) => {
        staticServer.listen(port, '127.0.0.1', () => {
          staticServerPort = staticServer.address().port;
          if (staticServerPort !== UI_PORT) {
            console.warn(`[ui] port ${UI_PORT} busy, using ${staticServerPort}`);
          }
          console.log(`Embedded static server running on http://localhost:${staticServerPort}`);
          resolve(staticServerPort);
        });
      })
      .catch((err) => {
        console.error('Static server port selection failed:', err);
        resolve(null);
      });
  });
}

const DEFAULT_UI_ZOOM = 0.85;
const MIN_UI_ZOOM = 0.7;
const MAX_UI_ZOOM = 1.15;

function normalizeUiZoom(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_UI_ZOOM;
  const factor = num > 3 ? num / 100 : num;
  return Math.max(MIN_UI_ZOOM, Math.min(MAX_UI_ZOOM, Math.round(factor * 100) / 100));
}

function getSavedUiZoom() {
  try {
    const rendererState = p2pContext?.db?.state?.settings?.renderer_state;
    if (rendererState && rendererState.uiZoom !== undefined) {
      return normalizeUiZoom(rendererState.uiZoom);
    }
    const allData = typeof p2pContext?.db?.getAllData === 'function' ? p2pContext.db.getAllData() : null;
    const saved = allData?.settings?.renderer_state?.uiZoom;
    if (saved !== undefined) {
      return normalizeUiZoom(saved);
    }
  } catch {}
  return DEFAULT_UI_ZOOM;
}

/** سيرفر ستاتيك بسيط لنسخة المساعد: يخدم الواجهة بس، ومفيش فيه أي /api. */
function startStaticOnlyServer(distDir) {
  return new Promise((resolve, reject) => {
    try {
      const http = require('http');
      const mime = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon',
        '.woff': 'font/woff',
        '.woff2': 'font/woff2',
        '.ttf': 'font/ttf',
        '.webp': 'image/webp',
        '.map': 'application/json; charset=utf-8',
      };
      const server = http.createServer((req, res) => {
        try {
          const urlPath = decodeURIComponent(String(req.url || '/').split('?')[0]);
          if (urlPath.startsWith('/api/')) {
            res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ success: false, error: 'ASSISTANT_EDITION_NO_LOCAL_API' }));
            return;
          }
          const safe = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
          let filePath = path.join(distDir, safe);
          if (!filePath.startsWith(distDir)) {
            res.writeHead(403); res.end('forbidden'); return;
          }
          if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
            filePath = path.join(distDir, 'index.html');
          }
          const ext = path.extname(filePath).toLowerCase();
          res.writeHead(200, { 'content-type': mime[ext] || 'application/octet-stream' });
          fs.createReadStream(filePath).pipe(res);
        } catch {
          res.writeHead(500); res.end('error');
        }
      });
      server.on('error', reject);
      findFreePort(UI_PORT)
        .then((wanted) => {
          server.listen(wanted, '127.0.0.1', () => {
            const port = server.address().port;
            if (port !== UI_PORT) {
              console.warn(`[assistant] UI port ${UI_PORT} busy, using ${port}`);
            }
            console.log(`[assistant] UI served on http://localhost:${port} (no office database)`);
            resolve(port);
          });
        })
        .catch((err) => {
          console.error('[assistant] UI port selection failed:', err);
          reject(err);
        });
    } catch (error) {
      reject(error);
    }
  });
}

// ============================================================================
// تشغيل مع الويندوز + أيقونة في شريط المهام (Tray) + تنبيهات النظام
// الهدف: تنبيهات الجلسات توصل والتطبيق «مقفول» من وجهة نظر المستخدم.
// ============================================================================
let tray = null;
let isQuitting = false;
let trayHintShown = false;
const START_HIDDEN = process.argv.includes('--hidden');

function showMainWindow() {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } catch {}
}

function buildTray() {
  try {
    if (tray) return tray;
    let image = nativeImage.createFromPath(APP_ICON_PATH);
    if (image.isEmpty()) image = nativeImage.createEmpty();
    tray = new Tray(image);
    tray.setToolTip(IS_ASSISTANT ? 'Legal AI Pro Assistant' : 'Legal AI Pro');
    const menu = Menu.buildFromTemplate([
      { label: 'فتح البرنامج', click: () => showMainWindow() },
      { label: 'تنبيهات الجلسات شغالة في الخلفية', enabled: false },
      { type: 'separator' },
      {
        label: 'خروج نهائي',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
    tray.on('double-click', () => showMainWindow());
    tray.on('click', () => showMainWindow());
    return tray;
  } catch (error) {
    console.warn('[tray] failed to create tray icon:', error?.message || error);
    return null;
  }
}

function registerAutoStart() {
  // تشغيل تلقائي مع الويندوز، ويفتح مخفي في الـTray.
  if (process.platform !== 'win32') return;
  try {
    const exePath = process.execPath;
    const isDev = !app.isPackaged;
    app.setLoginItemSettings({
      openAtLogin: true,
      openAsHidden: true,
      path: exePath,
      args: isDev ? [path.resolve(process.argv[1] || ''), '--hidden'] : ['--hidden'],
    });
  } catch (error) {
    console.warn('[autostart] failed to register:', error?.message || error);
  }
}

function showNativeNotification(payload = {}) {
  try {
    if (!Notification.isSupported()) return false;
    const notification = new Notification({
      title: String(payload.title || (IS_ASSISTANT ? 'Legal AI Pro Assistant' : 'Legal AI Pro')),
      body: String(payload.body || ''),
      icon: APP_ICON_PATH,
      silent: false,
    });
    notification.on('click', () => {
      showMainWindow();
      try {
        if (payload.reminderId && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('reminder:dismissed', { reminderId: payload.reminderId });
        }
      } catch {}
    });
    notification.show();
    return true;
  } catch (error) {
    console.warn('[notify] failed:', error?.message || error);
    return false;
  }
}

async function createWindow() {
  try {
    const dotenv = require('dotenv');
    dotenv.config({ path: path.join(app.getPath('userData'), '.env') });
  } catch {}
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    title: IS_ASSISTANT ? 'Legal AI Pro Assistant' : 'Legal AI Pro',
    backgroundColor: '#f8fafc',
    webPreferences: {
      // قسم جلسة مستقل لكل منتج: كوكيز و localStorage منفصلين فعلياً.
      partition: IS_ASSISTANT ? 'persist:legalai-assistant' : 'persist:legalai-main',
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false, // Allows resolving local file assets
      webviewTag: true, // Enables native embedded Chromium browser view
    },
    icon: APP_ICON_PATH,
    show: false,
  });

  // Apply standard Chrome user agent and strip Electron client hints so Google OAuth allows login
  const defaultSession = mainWindow.webContents.session;
  defaultSession.setUserAgent(CHROME_USER_AGENT);

  defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    details.requestHeaders['User-Agent'] = CHROME_USER_AGENT;
    delete details.requestHeaders['Sec-Ch-Ua'];
    delete details.requestHeaders['sec-ch-ua'];
    delete details.requestHeaders['sec-ch-ua-mobile'];
    delete details.requestHeaders['sec-ch-ua-platform'];
    callback({ cancel: false, requestHeaders: details.requestHeaders });
  });

  // Header modification to strip restrictive headers (X-Frame-Options, CSP frame-ancestors, COOP, COEP)
  // and bypass certificate issues so Egyptian & Arab government portals load smoothly inside embedded views
  const stripFrameBlockingHeaders = (details, callback) => {
    const responseHeaders = { ...details.responseHeaders };
    for (const key of Object.keys(responseHeaders)) {
      const lower = key.toLowerCase();
      if (
        lower === 'x-frame-options' ||
        lower === 'cross-origin-embedder-policy' ||
        lower === 'cross-origin-opener-policy' ||
        lower === 'cross-origin-resource-policy'
      ) {
        delete responseHeaders[key];
      }
      if (lower === 'content-security-policy' || lower === 'content-security-policy-report-only') {
        responseHeaders[key] = responseHeaders[key].map((csp) =>
          csp
            .replace(/frame-ancestors\s+[^;]+(;?)/gi, '')
            .replace(/default-src\s+[^;]+(;?)/gi, 'default-src * data: blob: \'unsafe-inline\' \'unsafe-eval\';')
        );
      }
    }
    // Grant permissive access inside embedded views
    responseHeaders['Access-Control-Allow-Origin'] = ['*'];
    callback({ cancel: false, responseHeaders });
  };

  defaultSession.webRequest.onHeadersReceived(stripFrameBlockingHeaders);

  // Setup dedicated persistent session for government portals
  // Preserves cookies, authenticated sessions, tokens, and credentials across runs
  const setupGovSession = (partName) => {
    const s = session.fromPartition(partName);
    s.setUserAgent(CHROME_USER_AGENT);
    s.webRequest.onHeadersReceived(stripFrameBlockingHeaders);
    s.webRequest.onBeforeSendHeaders((details, callback) => {
      details.requestHeaders['User-Agent'] = CHROME_USER_AGENT;
      details.requestHeaders['Accept-Language'] = 'ar,en-US;q=0.9,en;q=0.8';
      details.requestHeaders['sec-ch-ua'] = '"Chromium";v="128", "Google Chrome";v="128", "Not-A.Brand";v="99"';
      details.requestHeaders['sec-ch-ua-mobile'] = '?0';
      details.requestHeaders['sec-ch-ua-platform'] = '"Windows"';
      callback({ cancel: false, requestHeaders: details.requestHeaders });
    });
    s.setCertificateVerifyProc((request, callback) => {
      callback(0); // 0 = trust certificate
    });
    s.setPermissionRequestHandler((webContents, permission, callback) => {
      const allowed = ['clipboard-read', 'clipboard-sanitized-write', 'notifications', 'fullscreen'];
      callback(allowed.includes(permission));
    });
    return s;
  };

  setupGovSession('persist:gov_portals');
  setupGovSession('persist:government_sessions');

  defaultSession.setCertificateVerifyProc((request, callback) => {
    callback(0); // 0 = trust certificate
  });

  mainWindow.webContents.setUserAgent(CHROME_USER_AGENT);

  // Intercept external / WhatsApp links so they NEVER open a blank white Electron popup window;
  // route external links to the operating system and keep application popups isolated.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (shouldOpenExternally(url, false)) {
      openExternalUrlSmart(url).catch(() => {});
      return { action: 'deny' };
    }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: 520,
        height: 680,
        autoHideMenuBar: true,
        userAgent: CHROME_USER_AGENT,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          webSecurity: true,
          session: defaultSession,
        },
      },
    };
  });

  // Apply saved/default display zoom before showing to avoid layout jump
  mainWindow.webContents.once('dom-ready', () => {
    try {
      mainWindow.webContents.setZoomFactor(getSavedUiZoom());
    } catch {}
  });

  // Optimize window presentation: apply zoom and maximize cleanly (preserving taskbar) before showing
  mainWindow.once('ready-to-show', () => {
    try {
      mainWindow.webContents.setZoomFactor(getSavedUiZoom());
    } catch {}
    if (!mainWindow.isMaximized()) {
      mainWindow.maximize();
    }
    if (START_HIDDEN) {
      // اتفتح مع الويندوز: يفضل في الـTray عشان التنبيهات تشتغل بدون ما يزعجه.
      buildTray();
    } else {
      mainWindow.show();
    }
  });

  // إغلاق النافذة = تصغير للـTray (التنبيهات تفضل شغالة)، والخروج الحقيقي من قائمة الـTray.
  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    try {
      mainWindow.hide();
      buildTray();
      if (!trayHintShown) {
        trayHintShown = true;
        showNativeNotification({
          title: 'البرنامج شغال في شريط المهام',
          body: 'تنبيهات الجلسات هتفضل توصلك. للخروج نهائياً: كليك يمين على الأيقونة ← خروج نهائي.',
        });
      }
    } catch {}
  });

  // Hide default top menu for clean sleek modern desktop experience
  Menu.setApplicationMenu(null);

  // In production, start the embedded localhost server to load dist/ with an authorized HTTP origin
  const distDir = getDistDirectory();
  const indexPath = path.join(distDir, 'index.html');

  // قاعدة ثابتة: النسخة هي اللي تحدد الدور، مفيش سؤال للمستخدم.
  //   main      → جهاز المكتب (سيرفر + قاعدة بيانات)
  //   assistant → عميل فقط (واجهة + ربط بجهاز المكتب)
  const desktopMode = { mode: IS_ASSISTANT ? 'branch' : 'hub' };

  if (fs.existsSync(indexPath) && IS_ASSISTANT) {
    // نسخة المساعد: واجهة فقط على منفذ محلي، بدون أي قاعدة بيانات مكتب وبدون أي سؤال.
    try {
      const port = await startStaticOnlyServer(distDir);
      mainWindow.loadURL(`http://localhost:${port}`);
      return;
    } catch (error) {
      console.warn('[assistant] static server failed:', error?.message || error);
      mainWindow.loadFile(indexPath);
      return;
    }
  }

  if (fs.existsSync(indexPath) && desktopMode.mode === 'branch') {
    // Branch: no local hub. The UI is served locally, the pairing screen collects
    // the office address, and everything else runs from local storage.
    const port = await startLocalStaticServer(distDir);
    if (port) {
      mainWindow.loadURL(`http://localhost:${port}`);
      mainWindow.webContents.once('did-finish-load', () => {
        mainWindow.webContents
          .executeJavaScript("try{localStorage.setItem('legalai_branch_mode','1')}catch(e){}", true)
          .then(() => mainWindow.webContents.reload())
          .catch(() => {});
      });
      return;
    }
    mainWindow.loadURL(
      'data:text/html;charset=utf-8,' +
        encodeURIComponent(buildHubFailurePage('تعذر تشغيل واجهة التطبيق على هذا الجهاز.', hubLogPath))
    );
    return;
  }

  if (IS_ASSISTANT) {
    // نسخة المساعد: واجهة فقط على منفذ محلي، بدون أي قاعدة بيانات مكتب.
    try {
      const port = await startStaticOnlyServer(distDir);
      mainWindow.loadURL(`http://localhost:${port}`);
      return;
    } catch (error) {
      console.warn('[assistant] static server failed:', error?.message || error);
      mainWindow.loadFile(indexPath);
      return;
    }
  }

  if (fs.existsSync(indexPath)) {
    try {
      const hub = await startEmbeddedHub();
      if (hub) {
        mainWindow.loadURL(`http://localhost:${hub}`);
        return;
      }
      // The hub is the office authority (permissions, sync, pairing). Without it
      // the app would open but every /api call would fail, which is exactly the
      // "تعذر ربط جهاز المكتب" dead end. Show the reason instead.
      mainWindow.loadURL(
        'data:text/html;charset=utf-8,' +
          encodeURIComponent(buildHubFailurePage(hubStartupError, hubLogPath))
      );
    } catch (err) {
      console.error('Embedded server startup error:', err);
      mainWindow.loadURL('http://localhost:3000');
    }
  } else {
    // If running in development without build
    mainWindow.loadURL('http://localhost:3000');
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function sanitizeFsName(val) {
  return String(val || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildCumulativeOpponentSummary(opponentName, opponentRole, clientName, clientRole, oppDirPath, currentCase, extraCases = []) {
  const caseMap = new Map();

  // Discover existing case subfolders on disk so we NEVER erase previously created cases
  try {
    if (fs.existsSync(oppDirPath)) {
      const entries = fs.readdirSync(oppDirPath, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isDirectory() && ent.name.startsWith('دعوى_')) {
          const inferredNo = ent.name.replace(/^دعوى_/, '').trim();
          if (inferredNo && !caseMap.has(inferredNo)) {
            let sub = '';
            let court = '';
            try {
              const cardPath = path.join(oppDirPath, ent.name, 'بطاقة_القضية.txt');
              if (fs.existsSync(cardPath)) {
                const txt = fs.readFileSync(cardPath, 'utf-8');
                const mCourt = txt.match(/المحكمة:\s*(.+)/);
                const mSub = txt.match(/موضوع الدعوى:\s*(.+)/);
                if (mCourt) court = mCourt[1].trim();
                if (mSub) sub = mSub[1].trim();
              }
            } catch {}
            caseMap.set(inferredNo, { no: inferredNo, sub, court });
          }
        }
      }
    }
  } catch {}

  if (Array.isArray(extraCases)) {
    for (const c of extraCases) {
      const noKey = sanitizeFsName(c && c.no);
      if (noKey) {
        caseMap.set(noKey, { no: c.no || noKey, sub: c.sub || '', court: c.court || '' });
      }
    }
  }

  if (currentCase && currentCase.no) {
    const curKey = sanitizeFsName(currentCase.no);
    if (curKey) {
      caseMap.set(curKey, currentCase);
    }
  }

  const casesLines = Array.from(caseMap.values())
    .map(
      (c, idx) =>
        `  (${idx + 1}) رقم القضية: ${c.no || 'غير مسجل'} | المحكمة: ${c.court || 'غير محددة'} | الموضوع: ${c.sub || 'غير محدد'}`
    )
    .join('\n');

  return `======================================================
ملف الخصم: ${opponentName || 'غير محدد'}${opponentRole ? ` (${opponentRole})` : ''}
داخل ملف الموكل: ${clientName}${clientRole ? ` (${clientRole})` : ''}
إجمالي القضايا المسجلة ضد هذا الخصم: ${caseMap.size}
======================================================
قائمة القضايا المرتبطة بهذا الخصم:
${casesLines || '  - لا توجد قضايا مفهرسة بعد'}
======================================================
آخر تحديث: ${new Date().toLocaleString('ar-EG')}
المسار المحلي على الجهاز: ${oppDirPath}
======================================================`;
}

// IPC: Open folder in Windows Explorer
ipcMain.handle('open-folder', async (event, folderPath) => {
  if (!folderPath || typeof folderPath !== 'string') return { success: false, error: 'مسار غير محدد' };

  try {
    const normalizedPath = process.platform === 'win32'
      ? path.win32.normalize(folderPath.replace(/\//g, '\\'))
      : path.normalize(folderPath);
    if (!fs.existsSync(normalizedPath)) {
      fs.mkdirSync(normalizedPath, { recursive: true });
    }
    const res = await shell.openPath(normalizedPath);
    if (res) {
      shell.showItemInFolder(normalizedPath);
    }
    return { success: true };
  } catch (err) {
    console.error('Error opening path:', err);
    return { success: false, error: err.message };
  }
});

// IPC: Create directory
ipcMain.handle('create-folder', async (event, folderPath) => {
  try {
    if (!folderPath || typeof folderPath !== 'string') return { success: false, error: 'مسار غير محدد' };
    const normalizedPath = process.platform === 'win32'
      ? path.win32.normalize(folderPath.replace(/\//g, '\\'))
      : path.normalize(folderPath);
    if (!fs.existsSync(normalizedPath)) {
      fs.mkdirSync(normalizedPath, { recursive: true });
    }
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: Ensure full Client -> Opponent -> Case directory tree without overwriting existing cases
ipcMain.handle('ensure-case-folders', async (_event, payload = {}) => {
  try {
    const {
      clientsBasePath = 'C:\\المكتب القانوني\\الموكلين',
      clientName,
      clients = [],
      opponentName,
      opponents = [],
      clientRole = '',
      opponentRole = '',
      caseNo,
      caseSub = '',
      caseCourt = '',
      allCasesForClientOpp = [],
    } = payload || {};

    const clientEntries = Array.isArray(clients) && clients.length > 0
      ? clients.filter((c) => c && String(c.name || '').trim())
      : (clientName ? [{ name: clientName, role: clientRole }] : []);

    if (clientEntries.length === 0) {
      return { success: false, error: 'اسم الموكل مطلوب' };
    }

    const oppEntries = Array.isArray(opponents) && opponents.length > 0
      ? opponents.filter((o) => o && String(o.name || '').trim())
      : [{ name: opponentName || 'خصم_غير_محدد', role: opponentRole }];

    const safeCaseNo = sanitizeFsName(caseNo) || 'رقم_دعوى_غير_مسجل';
    const subFolders = [
      '1 - مستندات وأدلة الدعوى',
      '2 - محاضر الجلسات والأحكام',
      '3 - مذكرات الدفاع وطلبات المحكمة',
    ];

    const allClientsText = clientEntries
      .map((c) => (c.role ? `${c.name} (${c.role})` : c.name))
      .join('، ');
    const allOppsText = oppEntries
      .map((o) => (o.role ? `${o.name} (${o.role})` : o.name))
      .join('، ');

    let primaryClientFolder = '';
    let primaryOppFolder = '';
    let primaryCaseFolder = '';
    const createdPaths = [];

    for (let ci = 0; ci < clientEntries.length; ci++) {
      const cEntry = clientEntries[ci];
      const safeClient = sanitizeFsName(cEntry.name) || 'موكل_بدون_اسم';
      const clientDir = path.join(clientsBasePath, safeClient);
      if (ci === 0) primaryClientFolder = clientDir;

      for (let oi = 0; oi < oppEntries.length; oi++) {
        const oEntry = oppEntries[oi];
        const safeOpp = sanitizeFsName(oEntry.name) || 'ملف_الخصم';
        const oppDir = path.join(clientDir, safeOpp);
        const caseDir = path.join(oppDir, `دعوى_${safeCaseNo}`);
        if (ci === 0 && oi === 0) {
          primaryOppFolder = oppDir;
          primaryCaseFolder = caseDir;
        }

        fs.mkdirSync(caseDir, { recursive: true });
        for (const sub of subFolders) {
          fs.mkdirSync(path.join(caseDir, sub), { recursive: true });
        }
        createdPaths.push(caseDir);

        const caseCardContent = `======================================================
رقم القضية: ${caseNo || 'غير مسجل'}
الموكلون: ${allClientsText}
الخصوم: ${allOppsText}
المحكمة: ${caseCourt || 'غير محددة'}
موضوع الدعوى: ${caseSub || 'غير محدد'}
تاريخ الإنشاء/التحديث: ${new Date().toLocaleString('ar-EG')}
المسار: ${caseDir}
======================================================`;

        fs.writeFileSync(path.join(caseDir, 'بطاقة_القضية.txt'), caseCardContent, 'utf-8');

        const oppSummary = buildCumulativeOpponentSummary(
          oEntry.name,
          oEntry.role || opponentRole,
          cEntry.name,
          cEntry.role || clientRole,
          oppDir,
          { no: caseNo || safeCaseNo, sub: caseSub, court: caseCourt },
          allCasesForClientOpp
        );
        fs.writeFileSync(path.join(oppDir, `ملف_الخصم_${safeOpp}.txt`), oppSummary, 'utf-8');
      }
    }

    return {
      success: true,
      clientFolder: primaryClientFolder,
      opponentFolder: primaryOppFolder,
      caseFolder: primaryCaseFolder,
      createdPaths,
    };
  } catch (err) {
    console.error('Error ensuring case folders:', err);
    return { success: false, error: err.message };
  }
});

function isWhatsAppUrl(targetUrl) {
  const s = String(targetUrl || '').trim();
  if (!s) return false;
  if (/^whatsapp:/i.test(s)) return true;
  try {
    const parsed = new URL(s);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'wa.me' ||
      host === 'api.whatsapp.com' ||
      host === 'web.whatsapp.com' ||
      host === 'chat.whatsapp.com'
    );
  } catch {
    return false;
  }
}

function shouldOpenExternally(targetUrl, isGovSession = false) {
  const s = String(targetUrl || '').trim();
  if (!s || s === 'about:blank') return false;
  if (/^(whatsapp|tel|mailto|sms):/i.test(s)) return true;
  if (isWhatsAppUrl(s)) return true;
  if (isGovSession) return false;

  try {
    const parsed = new URL(s);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1') return false;
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function hasWindowsProtocolHandler(scheme) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(false);
    execFile('reg', ['query', `HKCR\\${scheme}`], { windowsHide: true, timeout: 1500 }, (err) => {
      resolve(!err);
    });
  });
}

function buildNativeWhatsAppDeepLink(httpsUrl) {
  try {
    const parsed = new URL(httpsUrl);
    const host = parsed.hostname.toLowerCase();
    let phone = '';
    let text = parsed.searchParams.get('text') || '';

    if (host === 'wa.me') {
      phone = parsed.pathname.replace(/^\/+|\/+$/g, '').replace(/[^0-9]/g, '');
    } else if (host === 'api.whatsapp.com') {
      phone = String(parsed.searchParams.get('phone') || '').replace(/[^0-9]/g, '');
    }

    if (!phone && !text) return null;
    const params = new URLSearchParams();
    if (phone) params.set('phone', phone);
    if (text) params.set('text', text);
    return `whatsapp://send?${params.toString()}`;
  } catch {
    return null;
  }
}

async function openExternalUrlSmart(targetUrl) {
  const url = String(targetUrl || '').trim();
  if (!url) return { success: false, error: 'رابط غير صالح' };

  const allowedProtocol = /^(https?|whatsapp|tel|mailto|sms):/i.test(url);
  if (!allowedProtocol) {
    return { success: false, error: 'رابط غير صالح' };
  }

  // On Windows, if a wa.me / api.whatsapp.com link is triggered and WhatsApp Desktop is installed,
  // launch the desktop app directly via whatsapp:// protocol instead of leaving a dead/blank window.
  if (isWhatsAppUrl(url) && /^https?:/i.test(url) && process.platform === 'win32') {
    try {
      const hasWaApp = await hasWindowsProtocolHandler('whatsapp');
      if (hasWaApp) {
        const nativeUrl = buildNativeWhatsAppDeepLink(url);
        if (nativeUrl) {
          await shell.openExternal(nativeUrl);
          return { success: true };
        }
      }
    } catch {
      // fallback cleanly to default browser URL
    }
  }

  await shell.openExternal(url);
  return { success: true };
}

// IPC: Open external URL / WhatsApp in OS default app or browser
// ---------- النسخ الاحتياطي ----------
// ملف الموسوعة بيتقرأ وقت التشغيل من resources/data (نسخة مثبتة) أو dist/data (تطوير).
try {
  const corpusCandidates = [
    path.join(process.resourcesPath || '', 'data', 'assistant-corpus.json.gz'),
    path.join(__dirname, '..', 'dist', 'data', 'assistant-corpus.json.gz'),
    path.join(process.cwd(), 'dist', 'data', 'assistant-corpus.json.gz'),
  ];
  const found = corpusCandidates.find((candidate) => {
    try {
      return candidate && require('node:fs').existsSync(candidate);
    } catch {
      return false;
    }
  });
  if (found) process.env.LEGALAI_ASSISTANT_CORPUS = found;
  else console.warn('assistant corpus not found; assistant citations will be unavailable');
} catch (error) {
  console.warn('assistant corpus resolution failed:', error && error.message ? error.message : error);
}

const { makeBackupService } = require('./backupService.cjs');
const { STATE_DIR: backupStateDir, PENDING: backupPending, JOURNAL: backupJournal } = require('./backupRestore.cjs');
let backupService;
function getBackupService() {
  if (process.platform !== 'win32') throw new Error('النسخ الاحتياطي الكامل متاح على تطبيق ويندوز.');
  return backupService ||= makeBackupService({
    appData: app.getPath('appData'),
    home: app.getPath('home'),
    storage: safeStorage,
    // النسخة التقيلة بتشتغل في عملية منفصلة: النافذة ما تتجمدش.
    spawnChild: () => spawn(process.execPath, [path.join(__dirname, 'backupChild.cjs')], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    }),
    onProgress: (progress) => {
      try {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('backup:progress', progress);
      } catch { /* النافذة اتقفلت */ }
    },
  });
}
function backupHandler(channel, operation) {
  ipcMain.handle(`backup:${channel}`, async (event, payload) => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents !== event.sender) throw new Error('الطلب مش من شاشة إعدادات البرنامج.');
    return operation(getBackupService(), payload);
  });
}
function backupTaskList() {
  if (!app.isPackaged) throw new Error('الاستعادة محتاجة نسخة ويندوز المثبتة.');
  const out = execFileSync('tasklist.exe', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
  return out.split(/\r?\n/).map((line) => line.match(/^"([^"\r\n]+)","(\d+)"/)).filter(Boolean)
    .filter((match) => /^Legal AI Pro(?: Assistant)?[.]exe$/i.test(match[1]) || match[1].toLowerCase() === path.basename(process.execPath).toLowerCase())
    .map((match) => Number(match[2]));
}
function assertOtherEditionClosed() {
  // During an ordinary running session this edition may have renderer, utility and hub processes.
  // Require the other edition's executable to be absent; during early startup require all other
  // app processes to be gone, including child processes from the just-closed edition.
  const ownName = path.basename(process.execPath).toLowerCase();
  if (!app.isPackaged) throw new Error('الاستعادة محتاجة نسخة ويندوز المثبتة.');
  const out = execFileSync('tasklist.exe', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
  const counterpart = ownName === 'legal ai pro.exe' ? 'legal ai pro assistant.exe' : 'legal ai pro.exe';
  if (out.split(/\r?\n/).some((line) => line.toLowerCase().startsWith(`"${counterpart}",`))) {
    throw new Error('اقفل النسخة التانية من البرنامج قبل الاستعادة.');
  }
}
backupHandler('state', (backup) => backup.state());
backupHandler('choose-folder', async (backup, { kind, suggested = false } = {}) => {
  if (!['local', 'offsite'].includes(kind)) throw new Error('وجهة النسخة غير معروفة.');
  if (suggested) return backup.chooseFolder(kind, backup.state().driveSuggestion, true);
  const result = await dialog.showOpenDialog(mainWindow, {
    title: kind === 'local' ? 'اختار مجلد النسخ المحلية' : 'اختار مجلد Google Drive',
    properties: ['openDirectory', 'createDirectory'],
    ...(kind === 'offsite' && backup.state().driveSuggestion ? { defaultPath: backup.state().driveSuggestion } : {}),
  });
  if (result.canceled) return backup.state();
  const next = backup.chooseFolder(kind, result.filePaths[0]);
  // اختيار واحد يكفي للاتنين: مجلد النسخة الكاملة هو نفسه مجلد النسخة السريعة،
  // إلا لو المستخدم اختار للنسخة السريعة مجلد تاني بنفسه قبل كده.
  if (kind === 'local') linkQuickBackupFolder(result.filePaths[0]);
  return next;
});
function linkQuickBackupFolder(folder) {
  try {
    const db = p2pContext && p2pContext.db;
    if (!db || typeof db.getMeshConfig !== 'function' || typeof db.saveMeshConfig !== 'function') return;
    const current = db.getMeshConfig() || {};
    if (String(current.backupDirectory || '').trim()) return;
    db.saveMeshConfig({ backupDirectory: folder });
  } catch (err) {
    console.warn('[Backup] quick backup folder not linked:', String((err && err.message) || err));
  }
}
backupHandler('external-enabled', (backup, enabled) => backup.setOffsiteEnabled(enabled));
backupHandler('passphrase', (backup, settings) => backup.setPassphrase(settings));
backupHandler('run-now', (backup) => backup.run({ force: true }));
backupHandler('run-portable', (backup, { passphrase } = {}) => backup.runPortable({ passphrase }));
let backupChosenRestorePath = '';
backupHandler('inspect', async (backup, { passphrase, retry = false } = {}) => {
  if (!retry || !backupChosenRestorePath) {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'اختار ملف النسخة للاستعادة', properties: ['openFile'],
      filters: [{ name: 'Legal AI Pro Backup', extensions: ['zip', 'enc', 'laip'] }],
      ...(backup.state().config.localFolder ? { defaultPath: backup.state().config.localFolder } : {}),
    });
    if (result.canceled) return null;
    backupChosenRestorePath = result.filePaths[0];
  }
  return backup.inspect(backupChosenRestorePath, { passphrase });
});
backupHandler('restore', async (backup, { ticket } = {}) => {
  assertOtherEditionClosed();
  const result = await dialog.showMessageBox(mainWindow, {
    type: 'warning', title: 'استعادة النسخة', message: 'تستعيد النسخة دي وتعيد تشغيل البرنامج؟',
    detail: 'البرنامج هينحّي البيانات الحالية الأول ومش هيمسحها. اقفل النسخة التانية، واحفظ أي شغل مفتوح قبل المتابعة.',
    buttons: ['إلغاء', 'استعادة وإعادة التشغيل'], defaultId: 0, cancelId: 0, noLink: true,
  });
  if (result.response !== 1) return { queued: false };
  backup.authorizeRestore(ticket);
  setTimeout(() => { app.relaunch(); app.quit(); }, 250);
  return { queued: true };
});
function applyBackupRestoreAtStartup() {
  if (process.platform !== 'win32') return true;
  const root = path.join(app.getPath('appData'), backupStateDir);
  if (![backupPending, backupJournal].some((name) => fs.existsSync(path.join(root, name)))) return true;
  try {
    if (backupTaskList().some((pid) => pid !== process.pid)) throw new Error('اقفل نسختَي البرنامج وأي تشغيل سابق، وبعدها افتح نسخة واحدة لاستكمال الاستعادة.');
    getBackupService().apply(() => {
      if (backupTaskList().some((pid) => pid !== process.pid)) throw new Error('اتفتح تشغيل تاني للبرنامج. الاستعادة ما بدأتش.');
    });
    return true;
  } catch (e) {
    dialog.showErrorBox('استعادة Legal AI Pro متوقفة', `${e?.message || 'تعذر التحقق من الاستعادة.'}\nبيانات النسخة مش هتتبدل قبل إتمام الفحص.`);
    app.quit();
    return false;
  }
}
function startAutomaticBackup() {
  if (process.platform !== 'win32') return;
  const run = () => void Promise.resolve().then(() => getBackupService().run()).catch((e) => console.warn('Backup service could not start:', e?.code || 'backup-failed'));
  setTimeout(run, 60 * 1000);
  // The daily key follows local calendar dates. Retry unavailable destinations while the app runs.
  setInterval(run, 60 * 60 * 1000).unref?.();
}

ipcMain.handle('open-external', async (_event, url) => {
  try {
    return await openExternalUrlSmart(url);
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// IPC: Open official Government Platform in dedicated In-App Browser Window
ipcMain.handle('open-gov-window', async (event, url) => {
  if (!url) return { success: false, error: 'رابط غير محدد' };

  try {
    if (govBrowserWindow && !govBrowserWindow.isDestroyed()) {
      govBrowserWindow.focus();
      try {
        govBrowserWindow.webContents.setZoomFactor(getSavedUiZoom());
      } catch {}
      govBrowserWindow.loadURL(url);
      return { success: true };
    }

    const govSession = session.fromPartition('persist:government_sessions');

    govBrowserWindow = new BrowserWindow({
      width: 1280,
      height: 850,
      minWidth: 1000,
      minHeight: 650,
      title: `متصفح المنصات الحكومية والقضائية • ${IS_ASSISTANT ? 'Legal AI Pro Assistant' : 'Legal AI Pro'}`,
      backgroundColor: '#f8fafc',
      autoHideMenuBar: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        session: govSession,
        webSecurity: false,
        allowRunningInsecureContent: true,
      },
      icon: APP_ICON_PATH,
    });

    govBrowserWindow.webContents.setUserAgent(CHROME_USER_AGENT);
    govBrowserWindow.webContents.on('dom-ready', () => {
      try {
        govBrowserWindow.webContents.setZoomFactor(getSavedUiZoom());
      } catch {}
    });
    govBrowserWindow.loadURL(url);

    govBrowserWindow.on('closed', () => {
      govBrowserWindow = null;
    });

    return { success: true };
  } catch (err) {
    console.error('Error opening gov window:', err);
    return { success: false, error: err.message };
  }
});

// IPC: UI Display Zoom Factor (85% default)
ipcMain.handle('ui:set-zoom-factor', async (_event, factor) => {
  try {
    const clamped = normalizeUiZoom(factor);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.setZoomFactor(clamped);
    }
    if (govBrowserWindow && !govBrowserWindow.isDestroyed()) {
      govBrowserWindow.webContents.setZoomFactor(clamped);
    }
    return { success: true, zoomFactor: clamped };
  } catch (err) {
    return { success: false, error: err?.message || 'تعذر تطبيق نسبة العرض' };
  }
});

ipcMain.handle('ui:get-zoom-factor', async () => {
  try {
    const current =
      mainWindow && !mainWindow.isDestroyed() && typeof mainWindow.webContents.getZoomFactor === 'function'
        ? normalizeUiZoom(mainWindow.webContents.getZoomFactor())
        : getSavedUiZoom();
    return { success: true, zoomFactor: current };
  } catch {
    return { success: true, zoomFactor: DEFAULT_UI_ZOOM };
  }
});

// IPC: Get App Version
ipcMain.handle('app:notify', (_event, payload) => showNativeNotification(payload || {}));
ipcMain.handle('app:set-auto-start', (_event, enabled) => {
  try {
    if (process.platform !== 'win32') return { success: false, error: 'unsupported' };
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled), openAsHidden: Boolean(enabled), args: ['--hidden'] });
    return { success: true, openAtLogin: app.getLoginItemSettings().openAtLogin };
  } catch (error) {
    return { success: false, error: error?.message || String(error) };
  }
});
ipcMain.handle('app:get-auto-start', () => {
  try {
    if (process.platform !== 'win32') return { success: false, openAtLogin: false };
    return { success: true, openAtLogin: app.getLoginItemSettings().openAtLogin };
  } catch (error) {
    return { success: false, openAtLogin: false, error: error?.message || String(error) };
  }
});
ipcMain.handle('app:show-window', () => {
  showMainWindow();
  return { success: true };
});
ipcMain.handle('app:get-ports', () => ({
  edition: IS_ASSISTANT ? 'assistant' : 'main',
  hub: hubPort || HUB_PORT,
  ui: staticServerPort || UI_PORT,
}));
ipcMain.handle('get-app-version', () => {
  return app.getVersion();
});

// ==============================================================================
// Sub-Second PDF Export & System Viewer Opening (Warm Hidden Renderer + Cleanup)
// ==============================================================================
let warmPrintWindow = null;
let pdfRenderQueue = Promise.resolve();
const tempGeneratedPdfPaths = new Set();

function prepareFastPdfHtml(htmlContent) {
  let html = typeof htmlContent === 'string' ? htmlContent : '';
  // Strip external CDN stylesheet/font links so Chromium never stalls waiting on network
  html = html
    .replace(/<link\b[^>]*href=["']https?:\/\/[^"']+["'][^>]*>/gi, '')
    .replace(/@import\s+url\((['"]?)https?:\/\/[^)]+\1\)\s*;?/gi, '');
  return html;
}

function cleanupStaleTempPdfs(maxAgeMs = 15 * 60 * 1000) {
  try {
    const tmpDir = os.tmpdir();
    const now = Date.now();
    for (const entry of fs.readdirSync(tmpDir)) {
      if (!/^legalai-preview-.*\.pdf$/i.test(entry)) continue;
      const fullPath = path.join(tmpDir, entry);
      try {
        const stat = fs.statSync(fullPath);
        if (now - stat.mtimeMs > maxAgeMs) {
          fs.unlinkSync(fullPath);
          tempGeneratedPdfPaths.delete(fullPath);
        }
      } catch {}
    }
  } catch {}
}

function cleanupTrackedTempPdfs() {
  for (const pdfPath of Array.from(tempGeneratedPdfPaths)) {
    try {
      if (fs.existsSync(pdfPath)) {
        fs.unlinkSync(pdfPath);
      }
      tempGeneratedPdfPaths.delete(pdfPath);
    } catch {}
  }
}

function getOrCreateWarmPrintWindow() {
  if (warmPrintWindow && !warmPrintWindow.isDestroyed()) {
    return warmPrintWindow;
  }
  warmPrintWindow = new BrowserWindow({
    show: false,
    width: 794,
    height: 1123,
    backgroundColor: '#ffffff',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
    },
  });
  warmPrintWindow.on('closed', () => {
    warmPrintWindow = null;
  });
  return warmPrintWindow;
}

function renderHtmlToPdfBuffer(htmlContent) {
  const html = prepareFastPdfHtml(htmlContent);
  if (!html.trim()) {
    return Promise.reject(new Error('محتوى المستند فارغ ولا يمكن تصديره.'));
  }

  const task = pdfRenderQueue.then(async () => {
    const tempHtmlPath = path.join(
      os.tmpdir(),
      `legalai-pdf-${Date.now()}-${crypto.randomUUID()}.html`
    );
    fs.writeFileSync(tempHtmlPath, html, 'utf-8');

    const win = getOrCreateWarmPrintWindow();
    try {
      await win.loadFile(tempHtmlPath);
      await win.webContents.executeJavaScript(`
        new Promise((resolve) => {
          const imgs = Array.from(document.images || []).filter((img) => !img.complete);
          if (imgs.length === 0) {
            requestAnimationFrame(() => resolve(true));
            return;
          }
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            requestAnimationFrame(() => resolve(true));
          };
          const timer = setTimeout(finish, 150);
          let pending = imgs.length;
          const onSettle = () => {
            pending -= 1;
            if (pending <= 0) {
              clearTimeout(timer);
              finish();
            }
          };
          imgs.forEach((img) => {
            img.addEventListener('load', onSettle, { once: true });
            img.addEventListener('error', onSettle, { once: true });
          });
        });
      `);

      const pdfBuffer = await win.webContents.printToPDF({
        pageSize: 'A4',
        printBackground: true,
        preferCSSPageSize: true,
      });

      return pdfBuffer;
    } finally {
      try {
        if (fs.existsSync(tempHtmlPath)) {
          fs.unlinkSync(tempHtmlPath);
        }
      } catch {}
      try {
        if (win && !win.isDestroyed()) {
          win.loadURL('about:blank').catch(() => {});
        }
      } catch {}
    }
  });

  pdfRenderQueue = task.catch(() => {});
  return task;
}

ipcMain.handle('open-pdf', async (_event, payload = {}) => {
  try {
    const { html, title = 'تقرير', fileName } = payload || {};
    const pdfBuffer = await renderHtmlToPdfBuffer(html);

    const safeBase = (sanitizeFsName(fileName || title || 'تقرير') || 'تقرير')
      .replace(/\.pdf$/i, '')
      .slice(0, 64);
    const shortId = crypto.randomUUID().slice(0, 8);
    const pdfPath = path.join(os.tmpdir(), `legalai-preview-${safeBase}-${shortId}.pdf`);

    fs.writeFileSync(pdfPath, pdfBuffer);
    tempGeneratedPdfPaths.add(pdfPath);

    // Prune older temporary preview PDFs asynchronously
    setTimeout(() => cleanupStaleTempPdfs(), 200);

    const openErr = await shell.openPath(pdfPath);
    if (openErr) {
      return { success: false, error: `تعذر فتح ملف PDF في عارض الجهاز: ${openErr}` };
    }
    return { success: true, filePath: pdfPath };
  } catch (err) {
    return { success: false, error: err?.message || 'تعذر تصدير وفتح ملف PDF' };
  }
});

ipcMain.handle('save-pdf', async (_event, payload = {}) => {
  try {
    const { html, title = 'تقرير', fileName } = payload || {};
    const pdfBuffer = await renderHtmlToPdfBuffer(html);

    const baseName = sanitizeFsName(fileName || title || 'تقرير') || 'تقرير';
    const saveResult = await dialog.showSaveDialog(mainWindow || undefined, {
      title: 'حفظ التقرير بصيغة PDF',
      defaultPath: `${baseName.replace(/\.pdf$/i, '')}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });

    if (saveResult.canceled || !saveResult.filePath) {
      return { success: false, canceled: true };
    }

    fs.writeFileSync(saveResult.filePath, pdfBuffer);
    return { success: true, filePath: saveResult.filePath };
  } catch (err) {
    return { success: false, error: err?.message || 'تعذر إنشاء ملف PDF' };
  }
});

// IPC: Desktop Google OAuth via System Browser Loopback (RFC 8252 compliant)
// ==============================================================================
// SQLite Database Persistence Engine & Standard OS Path Resolution
// ==============================================================================
// Standard persistent storage across all OS installations via app.getPath('userData')
const userDataDir = (app && typeof app.getPath === 'function')
  ? app.getPath('userData')
  : (process.env.APPDATA ? path.join(process.env.APPDATA, 'LegalAIPro') : path.join(os.homedir(), '.legalai-pro'));

const masterStorageDir = path.join(userDataDir, 'LegalAIPro_MasterStorage');
if (!fs.existsSync(masterStorageDir)) {
  try { fs.mkdirSync(masterStorageDir, { recursive: true, mode: 0o700 }); } catch {}
}

// ==============================================================================
// P2P Local & Mesh Connectivity IPC Handlers (Guaranteed Top-Level Registration)
// ==============================================================================
function safeHandle(channel, handler) {
  try {
    ipcMain.removeHandler(channel);
  } catch {}
  ipcMain.handle(channel, handler);
}

let p2pContext = null;

// SECURITY: this must run AFTER `app.ready`. Electron's safeStorage (DPAPI/Keychain/libsecret) is not
// available before that on Windows, and the crypto/DB engines created here use it to protect the
// private key and the database at rest.
function initMeshSubsystem() {
  try {
    let registerP2p = null;
    try {
      const mod = require('./ipcHandlers.cjs');
      registerP2p = mod.registerIpcHandlers || mod.registerP2pIpcHandlers;
    } catch (err) {
      // لو تحميل الـ IPC فشل، لازم يبان السبب بدل ما يختفي: الرسالة بتتكتب في
      // مجلد بيانات النسخة، ومن غيرها الواجهة بتقول "No handler registered".
      const message = String((err && err.message) || err);
      console.error('[Mesh] ipcHandlers failed to load:', message);
      try {
        fs.appendFileSync(path.join(app.getPath('userData'), 'mesh-init-error.log'), `${new Date().toISOString()} ${message}\n`);
      } catch {}
    }
    if (!registerP2p) {
      const mod = require('./p2p/p2pIpcHandlers.cjs');
      registerP2p = mod.registerP2pIpcHandlers || mod.registerIpcHandlers;
    }
    if (typeof registerP2p === 'function') {
      p2pContext = registerP2p(ipcMain, () => mainWindow, {
        storageDir: masterStorageDir,
      });
      console.log('✅ Mesh VPN Hub Listener & Persistent DB active at:', masterStorageDir);
    }
  } catch (err) {
    console.warn('[Mesh Subsystem Init Warning]:', err.message);
  }
}

// Handle lifecycle
app.on('web-contents-created', (event, contents) => {
  // Apply clean standard Chrome user agent across all windows and popups
  contents.setUserAgent(CHROME_USER_AGENT);

  const govPortsSess = session.fromPartition('persist:gov_portals');
  const govMainSess = session.fromPartition('persist:government_sessions');
  const isGovSession = contents.session === govPortsSess || contents.session === govMainSess;

  // Preserve custom government portal headers on gov partitions; strip Electron hints on default session
  if (!isGovSession && contents.session === session.defaultSession) {
    contents.session.webRequest.onBeforeSendHeaders((details, callback) => {
      details.requestHeaders['User-Agent'] = CHROME_USER_AGENT;
      delete details.requestHeaders['Sec-Ch-Ua'];
      delete details.requestHeaders['sec-ch-ua'];
      delete details.requestHeaders['sec-ch-ua-mobile'];
      delete details.requestHeaders['sec-ch-ua-platform'];
      callback({ cancel: false, requestHeaders: details.requestHeaders });
    });
  }

  // Handle popups opened from any web content; route WhatsApp/external links to OS shell instead of white popups
  contents.setWindowOpenHandler(({ url }) => {
    if (shouldOpenExternally(url, isGovSession)) {
      openExternalUrlSmart(url).catch(() => {});
      return { action: 'deny' };
    }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: isGovSession ? 1180 : 520,
        height: isGovSession ? 780 : 680,
        autoHideMenuBar: true,
        userAgent: CHROME_USER_AGENT,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          session: contents.session,
          webSecurity: !isGovSession,
          allowRunningInsecureContent: isGovSession,
        },
      },
    };
  });
});

app.whenReady().then(async () => {
  if (!applyBackupRestoreAtStartup()) return;
  initMeshSubsystem();
  startAutomaticBackup();
  registerAutoStart();
  // Must match build.appId so the Windows taskbar/shortcut use this app's icon, not Electron's.
  if (process.platform === 'win32') app.setAppUserModelId('com.legalai.lawyerpro');
  createWindow();

  // ==============================================================================
  // CRITICAL REQUIREMENT: Automatically instantiate & start P2P Server on Launch
  // ==============================================================================
  try {
    console.log('[Mesh Lifecycle] App is ready. Ensuring Mesh Hub Listener is active...');
    
    if (!p2pContext || !p2pContext.p2pServer) {
      let registerP2p = null;
      try {
        const mod = require('./ipcHandlers.cjs');
        registerP2p = mod.registerIpcHandlers || mod.registerP2pIpcHandlers;
      } catch {}
      if (!registerP2p) {
        const mod = require('./p2p/p2pIpcHandlers.cjs');
        registerP2p = mod.registerP2pIpcHandlers || mod.registerIpcHandlers;
      }
      if (typeof registerP2p === 'function') {
        p2pContext = registerP2p(ipcMain, () => mainWindow, {
          storageDir: masterStorageDir,
        });
      }
    }

    if (p2pContext && p2pContext.p2pServer) {
      if (!p2pContext.p2pServer.isRunning) {
        p2pContext.p2pServer.start();
      }
      console.log(`🚀 [Mesh Hub Auto-Started] Listening on ${p2pContext.p2pServer.host}:${p2pContext.p2pServer.port}`);
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.once('did-finish-load', () => {
        try {
          if (p2pContext && typeof p2pContext.getP2pNodeStatus === 'function') {
            const status = p2pContext.getP2pNodeStatus();
            mainWindow.webContents.send('p2p:status-changed', status);
          }
        } catch (bcErr) {
          console.warn('[Mesh Status Broadcast Notice]:', bcErr.message);
        }

        // Pre-warm hidden PDF renderer so first PDF open takes under 1 second
        setTimeout(() => {
          try {
            const w = getOrCreateWarmPrintWindow();
            if (w && !w.isDestroyed()) {
              w.loadURL('about:blank').catch(() => {});
            }
            cleanupStaleTempPdfs();
          } catch {}
        }, 700);
      });
    }
  } catch (p2pAutoStartErr) {
    console.error('❌ [Mesh Lifecycle] Error during Mesh Hub auto-start:', p2pAutoStartErr.message);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('will-quit', () => {
  try {
    if (warmPrintWindow && !warmPrintWindow.isDestroyed()) {
      warmPrintWindow.destroy();
      warmPrintWindow = null;
    }
  } catch {}
  cleanupTrackedTempPdfs();
});

app.on('window-all-closed', () => {
  try {
    if (warmPrintWindow && !warmPrintWindow.isDestroyed()) {
      warmPrintWindow.destroy();
      warmPrintWindow = null;
    }
  } catch {}
  cleanupTrackedTempPdfs();
  if (staticServer) {
    try {
      staticServer.close();
    } catch {}
  }
  if (process.platform !== 'darwin' && isQuitting) {
    app.quit();
  }
});
