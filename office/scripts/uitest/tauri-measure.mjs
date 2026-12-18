// قياس تشغيل حقيقي: يفتح البرنامج المثبّت على مخزن فيه سجلات، ويقيس من لحظة
// بدء العملية لحد ما أسماء الموكلين تبان على الشاشة، ومعاه الذاكرة واللقطة.
// نفس السكربت بيتشغل على Tauri وعلى Electron بنفس الطريقة عشان المقارنة تبقى عادلة.
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const opt = {};
for (const a of argv) {
  const m = a.match(/^--([^=]+)=(.*)$/);
  if (m) opt[m[1]] = m[2];
}
const exe = opt.exe;
const label = String(opt.label || 'APP').toLowerCase();
const LABEL = label.toUpperCase();
const shotBase = opt.shot || path.join(process.env.RUNNER_TEMP || '/tmp', `${label}-screen`);
const cdpPort = Number(opt.port || 9222);
const dataDir = opt['data-dir'] || path.join(process.env.APPDATA || '', 'LegalAIPro-Main');
const CLIENTS = Number(opt.clients || 400);
const CASES = Number(opt.cases || 200);
const CLIENT_MARK = 'موكل قياس';

const log = (k, v) => console.log(`${LABEL}_${k}=${v}`);

function seedStore() {
  const now = new Date().toISOString();
  const clients = [];
  for (let i = 0; i < CLIENTS; i += 1) {
    clients.push({
      id: `c${i}`, clientId: `c${i}`, fullName: `${CLIENT_MARK} ${i}`, name: `${CLIENT_MARK} ${i}`,
      phone: `0100000${i}`, address: 'أسيوط — شارع الجمهورية — عمارة 12 — الدور الثالث',
      notes: 'ملاحظات '.repeat(20), branchId: 'main', status: 'active', createdAt: now, updatedAt: now,
    });
  }
  const cases = [];
  for (let i = 0; i < CASES; i += 1) {
    cases.push({
      id: `k${i}`, caseId: `k${i}`, caseNumber: `2024/${i}`, title: `قضية قياس ${i}`,
      clientId: `c${i}`, clientName: `${CLIENT_MARK} ${i}`, court: 'محكمة أسيوط الابتدائية',
      branchId: 'main', status: 'active', description: 'وصف '.repeat(30), createdAt: now, updatedAt: now,
    });
  }
  const store = {
    users: [{ uid: 'u_gm', email: 'gm@office.example', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] }],
    lawyerDevices: [{ deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', isActive: true, status: 'active', pairedAt: now }],
    clients, cases,
    sessions: [], documents: [], notes: [], hearings: [], executions: [], archive: [], borrowings: [],
    audio_notes: [], reviewCases: [], financeTransactions: [], pendingApprovals: [], pendingConflicts: [], auditLog: [],
    meshConfig: { officeId: 'legalai_master_office', officeName: 'المكتب القانوني الرئيسي' },
    officeId: 'legalai_master_office', tombstones: {}, deletedIds: {}, updated_at: now,
  };
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, '.office_sync_db.json');
  fs.writeFileSync(file, JSON.stringify(store), 'utf8');
  return file;
}

function cleanRunState() {
  for (const name of ['.office_ui_secret', 'boot.log', 'hub.log', 'ports.json']) {
    try { fs.rmSync(path.join(dataDir, name), { force: true }); } catch {}
  }
}

function killTree(pid) {
  try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
}

function processTable() {
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,WorkingSetSize | ConvertTo-Json -Compress',
    ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

function treeMemoryMb(rootPid) {
  const all = processTable();
  const byParent = new Map();
  for (const p of all) {
    const parent = Number(p.ParentProcessId);
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(p);
  }
  const seen = new Set();
  const queue = [Number(rootPid)];
  let bytes = 0;
  const names = [];
  while (queue.length) {
    const pid = queue.shift();
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);
    const row = all.find((p) => Number(p.ProcessId) === pid);
    if (row) {
      bytes += Number(row.WorkingSetSize || 0);
      names.push(`${row.Name}:${Math.round(Number(row.WorkingSetSize || 0) / 1048576)}`);
    }
    for (const child of byParent.get(pid) || []) queue.push(Number(child.ProcessId));
  }
  return { mb: Math.round((bytes / 1048576) * 10) / 10, count: seen.size, names };
}

function screenShot(file) {
  const ps = `
$ErrorActionPreference='SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$root = ${Number(opt.rootpid || 0)}
$p = Get-Process -Id ${Number(opt.rootpid || 0)} -ErrorAction SilentlyContinue
if ($p -and $p.MainWindowHandle -ne 0) { try { (New-Object -ComObject WScript.Shell).AppActivate($p.Id) | Out-Null } catch {} }
Start-Sleep -Milliseconds 700
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.X, $b.Y, 0, 0, $bmp.Size)
$g.Dispose()
$bmp.Save('${file.replace(/\\/g, '\\\\')}', [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output ("SHOT {0}x{1}" -f $b.Width, $b.Height)
`;
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
    return out.trim();
  } catch (e) {
    return `SHOT_FAILED ${e && e.message}`;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const storeFile = seedStore();
cleanRunState();
log('STORE_BYTES', fs.statSync(storeFile).size);
log('SEEDED', `${CLIENTS} clients / ${CASES} cases`);

const env = {
  ...process.env,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdpPort}`,
  // الغلاف بيقرا الرقم ده ويفتح منفذ التصحيح بنفسه (Tauri).
  LEGALAI_TAURI_DEBUG_PORT: String(cdpPort),
};
const child = spawn(exe, [`--remote-debugging-port=${cdpPort}`], { env, stdio: 'ignore', windowsHide: false });
const rootPid = child.pid;
opt.rootpid = rootPid;
const t0 = Date.now();
log('PID', rootPid);
log('EXE', exe);

let browser = null;
let page = null;
let shellPaintMs = -1;
let recordsMs = -1;
let identityGate = false;
let prepSeen = false;
let seenText = '';
let method = 'none';
const SHELL_MARK = 'الموكلون والملفات الشاملة';
const GATE_MARK = 'دخول الأجهزة';

// ١) نستنى هدف CDP يظهر (الواجهة اتعملت)
for (let i = 0; i < 300 && !browser; i += 1) {
  try {
    const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
    const list = await res.json();
    const pages = (list || []).filter((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (pages.length) {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
      const ctx = browser.contexts()[0];
      page = ctx.pages().find((p) => !p.url().startsWith('devtools://')) || ctx.pages()[0] || null;
    }
  } catch {}
  if (!browser) await sleep(120);
}
log('CDP_CONNECTED', browser ? 'yes' : 'no');

// صور متتابعة في أول لحظات الإقلاع: شاشة التحضير بتعيش نص ثانية،
// فأول ما نتصل بالصفحة بنصوّر كام لقطة ورا بعض بدل ما نصوّر لحظة واحدة.
if (page) {
  for (let i = 1; i <= 6; i += 1) {
    try { await page.screenshot({ path: `${shotBase}-boot-${i}.png` }); } catch {}
    await sleep(150);
  }
  log('BOOT_CAPTURES', '6');
}

const readText = async () => {
  try { return await page.evaluate(() => document.body?.innerText || ''); } catch { return ''; }
};

// ٢) أول رسم: الهيكل نفسه ظهر على الشاشة
if (page) {
  for (let i = 0; i < 500; i += 1) {
    const text = await readText();
    if ((text.includes('بنقرا سجلات المكتب') || text.includes('بيجهّز قاعدة البيانات')) && !prepSeen) {
      prepSeen = true;
      try { await page.screenshot({ path: `${shotBase}-prep.png` }); log('PREP_SCREENSHOT', `${shotBase}-prep.png`); } catch {}
    }
    if (text.includes(SHELL_MARK)) {
      shellPaintMs = Date.now() - t0;
      seenText = text;
      method = 'cdp-dom';
      break;
    }
    await sleep(100);
  }
  log('PREP_SEEN', prepSeen ? 'yes' : 'no');
}

// ٣) السجلات: نفتح قسم الموكلين ونستنى أسماء الموكلين تبان
if (page && shellPaintMs >= 0) {
  let before = await readText();
  if (before.includes(GATE_MARK)) {
    identityGate = true;
    // فرصة تانية: لو الهوية وصلت بعد أول قراءة، زرار «إعادة المحاولة» بياخدها.
    try {
      const retry = page.getByText('إعادة المحاولة', { exact: false }).first();
      if (await retry.count()) { await retry.click({ timeout: 5000 }).catch(() => {}); await sleep(1500); }
    } catch {}
    before = await readText();
    if (!before.includes(GATE_MARK)) identityGate = false;
  }
  if (!before.includes(CLIENT_MARK)) {
    try {
      const nav = page.getByText('الموكلون', { exact: false }).first();
      if (await nav.count()) { await nav.click({ timeout: 8000 }).catch(() => {}); }
    } catch {}
  }
  for (let i = 0; i < 200; i += 1) {
    const text = await readText();
    if (text.includes(GATE_MARK)) identityGate = true;
    if (text.includes(CLIENT_MARK)) {
      recordsMs = Date.now() - t0;
      seenText = text;
      break;
    }
    await sleep(150);
  }
  if (!seenText) seenText = await readText();
  try {
    const diag = await page.evaluate(() => {
      const footer = document.querySelector('footer');
      return {
        apiType: typeof window.electronAPI,
        isElectron: Boolean(window.electronAPI && window.electronAPI.isElectron),
        platform: (window.electronAPI && window.electronAPI.platform) || '',
        hasSecretFn: typeof (window.electronAPI && window.electronAPI.getOfficeUiSecret),
        cookieHas: document.cookie.includes('legalai_office_ui'),
        footerClass: footer ? footer.className.slice(0, 120) : 'NO_FOOTER',
        footerText: footer ? String(footer.innerText || '').replace(/\n/g, ' | ').slice(0, 200) : '',
      };
    });
    log('DIAG', JSON.stringify(diag));
  } catch (e) { log('DIAG_FAILED', e && e.message); }
  log('IDENTITY_GATE', identityGate ? 'yes' : 'no');
  try { log('PAGE_URL', page.url()); } catch {}
  log('BODY_TEXT_HEAD', JSON.stringify(String(seenText).slice(0, 300)));
}

// ٤) سجل من الـhub نفسه: العدد اللي في المخزن (مرجع للأرقام)
let hubClients = -1;
let secret = '';
try { secret = fs.readFileSync(path.join(dataDir, '.office_ui_secret'), 'utf8').trim(); } catch {}
for (let i = 0; i < 40 && !secret; i += 1) {
  await sleep(250);
  try { secret = fs.readFileSync(path.join(dataDir, '.office_ui_secret'), 'utf8').trim(); } catch {}
}
if (secret) {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch('http://127.0.0.1:3000/api/sync', { headers: { 'x-legalai-office-ui': secret } });
      const body = await res.json();
      const data = body?.data || body;
      if (Array.isArray(data?.clients)) { hubClients = data.clients.length; break; }
    } catch {}
    await sleep(300);
  }
}
log('HUB_CLIENTS', hubClients);
log('SECRET_READ', secret ? 'yes' : 'no');

// ٥) لقطة النافذة (شاشة الويندوز) ولقطة محتوى الويب
const osShot = `${shotBase}-window.png`;
log('OS_SCREENSHOT', `${osShot} ${screenShot(osShot)}`);
if (page) {
  try {
    await page.screenshot({ path: `${shotBase}-webview.png` });
    log('WEBVIEW_SCREENSHOT', `${shotBase}-webview.png`);
  } catch (e) {
    log('WEBVIEW_SCREENSHOT_FAILED', e && e.message);
  }
}

// ٦) الذاكرة بعد ما الشاشة استقرت
await sleep(4000);
const mem = treeMemoryMb(rootPid);
log('MEMORY_MB', mem.mb);
log('PROCESS_TREE', `${mem.count} processes (${mem.names.join(', ')})`);

// ٧) حالة الفشل: بنوقف الهب ونشوف الشريط بيقول إيه (ومش بنسميها نجاح)
if (page && shellPaintMs >= 0 && opt['fail-after']) {
  try {
    const ps = `Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${rootPid} -and $_.Name -eq 'node.exe' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    execFileSync('powershell', ['-NoProfile', '-Command', ps], { stdio: 'ignore' });
  } catch {}
  await sleep(2000);
  // هب مزيّف على نفس المنفذ: بيرد صح على الفحص وبيرفض أي كتابة، عشان خطوة
  // الرفع تفشل فعلًا والشريط يقولها (مش بنحقن فشل في الواجهة).
  let stub = null;
  try {
    stub = spawn(process.execPath, ['-e', `
      const http = require('http');
      http.createServer((req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        if (req.method === 'POST' && req.url.startsWith('/api/sync')) {
          res.statusCode = 403;
          res.end(JSON.stringify({ success: false, error: 'TEST_REJECT', message: 'رفض تجريبي لخطوة الرفع' }));
          return;
        }
        res.statusCode = 200;
        res.end(JSON.stringify({ success: true, status: 'ok', storeRevision: 1, clients: 400, cases: 200 }));
      }).listen(3000, '127.0.0.1');
    `], { stdio: 'ignore' });
    await sleep(1500);
  } catch {}
  let pressed = 'stub-hub';
  // نضغط زرار المزامنة لو موجود، وإلا بنستنى الدورة الدورية بنفسها
  for (const sel of ['[title*="مزامنة"]', 'button:has-text("مزامنة")', '[aria-label*="مزامنة"]']) {
    try {
      const el = page.locator(sel).first();
      if (await el.count()) { await el.click({ timeout: 4000 }); pressed = `stub-hub+${sel}`; break; }
    } catch {}
  }
  log('FAIL_TRIGGER', pressed);
  try { if (stub) stub.kill('SIGKILL'); } catch {}
  let failText = '';
  for (let i = 0; i < 120; i += 1) {
    await sleep(250);
    failText = await readText();
    if (failText.includes('فشلت') || failText.includes('مش متاح')) break;
  }
  try { await page.screenshot({ path: `${shotBase}-fail.png` }); log('FAIL_SCREENSHOT', `${shotBase}-fail.png`); } catch {}
  log('FAIL_STRIP_AMBER', failText.includes('خطوة فشلت') ? 'yes' : 'no');
  log('FAIL_STRIP_TEXT', JSON.stringify((failText.match(/المكتب الرئيسي[^\n]{0,60}/) || [''])[0]));
}

log('FIRST_PAINT_MS', shellPaintMs >= 0 ? shellPaintMs : 'NOT_SEEN');
log('FIRST_PAINT_METHOD', shellPaintMs >= 0 ? method : 'none');
log('RECORDS_ON_SCREEN_MS', recordsMs >= 0 ? recordsMs : 'NOT_SEEN');
const rows = (String(seenText).match(new RegExp(CLIENT_MARK, 'g')) || []).length;
log('CLIENT_ROWS_ON_SCREEN', rows);

try {
  const hubLog = fs.readFileSync(path.join(dataDir, 'hub.log'), 'utf8').trim().split('\n').slice(-10);
  for (const line of hubLog) console.log(`${LABEL}_HUBLOG: ${line}`);
} catch {}

try { if (browser) await browser.close(); } catch {}
killTree(rootPid);
await sleep(1500);
log('KILLED', 'yes');
process.exit(0);
