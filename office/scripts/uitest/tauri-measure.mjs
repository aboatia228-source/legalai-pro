// قياس تشغيل حقيقي: يفتح البرنامج المثبّت على مخزن فيه سجلات، ويقيس من لحظة
// بدء العملية لحد ما أسماء الموكلين تبان على الشاشة، ومعاه الذاكرة واللقطة.
// نفس السكربت بيتشغل على Tauri وعلى Electron بنفس الطريقة عشان المقارنة تبقى عادلة.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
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
const verifiedRestore = opt['verified-restore'] === '1';
if (verifiedRestore) assert.equal(process.env.GITHUB_ACTIONS, 'true', 'restore drill is CI-only');
const restoreSandbox = verifiedRestore ? fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'tauri-restore-')) : null;
const fixtureAppData = restoreSandbox ? path.join(restoreSandbox, 'target') : process.env.APPDATA;
// مجلد بيانات المكتب لنسخة Tauri: البرنامج بيحتفظ بمكاتبه تحت LegalAIPro-Offices،
// كل مكتب في مجلد باسم مفتاحه. القياس لازم يحط المخزن حيث البرنامج بيقرا،
// مش في مجلد إلكترون القديم — وإلا البرنامج بيفتح فاضي والقياس بيقيس لا شيء.
const officesRoot = path.join(process.env.APPDATA || '', 'LegalAIPro-Offices');
function tauriOfficeDir() {
  try {
    const dirs = fs.readdirSync(officesRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(officesRoot, d.name));
    const withSetup = dirs.filter((d) => fs.existsSync(path.join(d, '.office_setup.json')));
    if (withSetup.length === 1) return withSetup[0];
    if (dirs.length === 1) return dirs[0];
  } catch { /* لسه مفيش مكاتب */ }
  return '';
}
// في تدريب الاستعادة المجلد لازم يبقى مكتب حقيقي بالشكل اللي البرنامج بيفتحه:
// LegalAIPro-Offices/office-* مع سجل إعداد ومؤشر المكتب النشط. غير كده البرنامج
// بيفتح شاشة الإعداد ومش بيعرض السجلات المسترجعة أصلًا.
const fixtureOfficeDir = path.join(fixtureAppData || '', 'LegalAIPro-Offices', 'office-fixture');
const dataDir = verifiedRestore
  ? fixtureOfficeDir
  : (opt['data-dir'] || tauriOfficeDir() || path.join(process.env.APPDATA || '', 'LegalAIPro-Main'));

const CLIENTS = Number(opt.clients || 400);
const CASES = Number(opt.cases || 200);
const CLIENT_MARK = 'موكل قياس';

const log = (k, v) => console.log(`${LABEL}_${k}=${v}`);

function seedStore(dir = dataDir) {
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
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, '.office_sync_db.json');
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

// تدريب الاستعادة: بنمشي على مسار النسخة اللي صاحب المكتب بيضغط عليه فعلًا
// (tauriBackup: ضغط + قفل بعبارة مرور + فحص + استعادة بتحفظ المخزن القديم جانبًا).
// الأداة القديمة (backupSnapshot) كانت بتقرا legal_office_database.json — اسم
// مخزن إلكترون — فما كانتش بتشوف مخزن Tauri خالص وتقول «مفيش قاعدة بيانات».
async function runRestoreDrill() {
  const tauriBackup = (await import('../../electron/tauriBackup.cjs')).default;
  const source = path.join(restoreSandbox, 'source');
  const sourceFile = seedStore(source);
  const contents = fs.readFileSync(sourceFile);
  const outgoing = path.join(restoreSandbox, 'outgoing');
  const password = 'عبارة-قياس-الاستعادة-1';

  const made = await tauriBackup.backup({ dataDir: source, folder: outgoing, password });
  assert.equal(made.ok, true, 'النسخة ما اتعملتش');
  assert.ok(fs.existsSync(made.file), 'ملف النسخة مش موجود');

  // مشفّرة فعلًا: أسماء الموكلين مش مقروءة جوه الملف.
  const raw = fs.readFileSync(made.file);
  assert.ok(!raw.includes(Buffer.from(CLIENT_MARK, 'utf8')), 'النسخة فيها أسماء مقروءة');

  // عبارة غلط بترفض برسالة، وما بتلمسش حاجة.
  await assert.rejects(() => tauriBackup.inspect({ archivePath: made.file, password: 'غلط-خالص-9' }), /عبارة المرور/);

  // الاستعادة: المخزن الحالي بيتحفظ جانبًا، والمسترجَع هو نسخة الأصل بالحرف.
  fs.mkdirSync(dataDir, { recursive: true });
  const dest = path.join(dataDir, '.office_sync_db.json');
  fs.writeFileSync(dest, '{"rollback":"keep original destination untouched in a separate folder"}');
  const restored = await tauriBackup.restore({ archivePath: made.file, password, dataDir });
  assert.equal(restored.ok, true, 'الاستعادة ما كملتش');
  assert.deepEqual(fs.readFileSync(dest), contents, 'المسترجَع مش نسخة الأصل');
  const rollback = path.join(restored.previousStoreKeptAt, '.office_sync_db.json');
  assert.equal(JSON.parse(fs.readFileSync(rollback, 'utf8')).rollback, 'keep original destination untouched in a separate folder');
  log('VERIFIED_RESTORE_OK', 'password backup encrypted, wrong password refused, restored, previous store kept aside');
  return dest;
}

const storeFile = verifiedRestore ? await runRestoreDrill() : seedStore();
if (verifiedRestore) {
  const officesRoot = path.join(fixtureAppData, 'LegalAIPro-Offices');
  fs.mkdirSync(officesRoot, { recursive: true });
  fs.writeFileSync(path.join(dataDir, '.office_setup.json'), JSON.stringify({
    officeKey: 'office-fixture',
    officeName: 'مكتب الاستعادة',
    branch: '',
    phone: '',
    address: '',
    hubPort: Number(process.env.PORT || 3000),
    createdAt: new Date().toISOString(),
    formatVersion: 1,
  }, null, 2), 'utf8');
  fs.writeFileSync(path.join(officesRoot, 'active-office'), 'office-fixture', 'utf8');
}
cleanRunState();
log('STORE_BYTES', fs.statSync(storeFile).size);
log('SEEDED', `${CLIENTS} clients / ${CASES} cases`);

const env = {
  ...process.env,
  ...(verifiedRestore ? { APPDATA: fixtureAppData } : {}),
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
    }
  } catch {}
  if (!browser) await sleep(120);
}
// الغلاف بيفتح نافذة «جاري تشغيل سيرفر المكتب» الأول، ونافذة المكتب بتيجي بعدها.
// لازم نستنى صفحة المكتب نفسها (اللي الهب بيخدمها على localhost:PORT) بدل ما
// نقيس أول صفحة ظهرت — وإلا أول رسم وصفوف الشاشة يطلعوا NOT_SEEN و0.
for (let i = 0; i < 480 && browser && !page; i += 1) {
  try {
    const ctx = browser.contexts()[0];
    const pagesNow = ctx.pages().filter((p) => !p.url().startsWith('devtools://'));
    const officePage = pagesNow.find((p) => /^https?:\/\/localhost:\d+/.test(p.url()));
    if (officePage) page = officePage;
    else if (pagesNow.length) page = pagesNow[0];
  } catch {}
  if (!page) await sleep(250);
}
if (browser && page) {
  const ctx = browser.contexts()[0];
  const officePage = ctx.pages().find((p) => /^https?:\/\/localhost:\d+/.test(p.url()));
  if (officePage) page = officePage;
}
log('CDP_PAGE', page ? page.url() : 'none');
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
  try { log('PAGE_URL', new URL(page.url()).origin); } catch {}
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

// اختبر رد الرفض في نافذة Tauri المثبتة، على بيانات القياس فقط.
let proofFailed = false;
if (opt['fail-after']) {
  let refused = 0;
  try {
    if (!page || recordsMs < 0) throw new Error('office records did not render');
    const menu = page.getByTitle('حالة الأجهزة والمزامنة', { exact: true });
    const sync = page.getByTitle('مزامنة الآن', { exact: true });
    await page.getByText('إعدادات المستخدم والواجهة', { exact: true }).filter({ visible: true }).first().click({ timeout: 10000 });
    await page.getByText('تقرير المزامنة', { exact: true }).click({ timeout: 10000 });
    const report = page.locator('details').filter({ exact: false, hasText: 'تقرير المزامنة' });
    await report.getByText(/الحفظ على القرص: تم/).waitFor({ timeout: 10000 });
    await page.screenshot({ path: `${shotBase}-sync-report.png` });
    const pendingDiagnostic = page.waitForEvent('download', { timeout: 15000 });
    await page.getByRole('button', { name: 'تنزيل تشخيص المزامنة' }).click({ timeout: 10000 });
    const diagnostic = await pendingDiagnostic;
    assert.equal(diagnostic.suggestedFilename(), 'legalai-office-diagnostics.json');
    const diagnosticPath = path.join(process.env.RUNNER_TEMP, 'proof-office-diagnostic.json');
    await diagnostic.saveAs(diagnosticPath);
    const payload = JSON.parse(fs.readFileSync(diagnosticPath, 'utf8'));
    assert.deepEqual(Object.keys(payload), ['schema', 'exportedAt', 'appVersion', 'officeStoreRead', 'officeStoreWrite']);
    for (const step of [payload.officeStoreRead, payload.officeStoreWrite]) {
      assert.deepEqual(Object.keys(step), ['at', 'elapsedMs', 'httpStatus', 'completed']);
    }
    assert.ok(!JSON.stringify(payload).includes(CLIENT_MARK));
    fs.rmSync(diagnosticPath);
    log('OFFICE_DIAGNOSTIC_EXPORT_OK', 'yes');

    await page.route('**/api/sync', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      refused++;
      await route.fulfill({ status: 403, json: { success: false, error: 'TEST_REFUSAL' } });
    });
    await menu.click({ timeout: 10000 });
    await sync.click({ timeout: 10000 });
    await menu.click({ timeout: 10000 });
    await report.getByText(/HTTP 403/).waitFor({ timeout: 10000 });
    // الشريط الكهرماني نصه «حفظ على ملف البيانات — خطوة فشلت: …»، واسم المكتب
    // في الفوتر نفسه مش جوه الشريط. الاختبار القديم كان بيدوّر على الاتنين في
    // نفس العنصر، فما كانش بيلاقيه أبدًا ويقول «مش متحقق».
    const strip = page.locator('footer [title]').filter({ exact: false, hasText: /خطوة فشلت/ });
    await strip.waitFor({ timeout: 10000 });
    const color = await strip.evaluate(el => getComputedStyle(el).backgroundColor);
    if (!refused || color !== 'rgb(255, 244, 213)') throw new Error(`write refusal or amber colour not observed (refused=${refused} color=${color})`);
    log('FAIL_REFUSALS_OBSERVED', refused);
    log('FAIL_STRIP_AMBER', 'yes');
    await page.screenshot({ path: `${shotBase}-fail.png` });
  } catch (error) {
    proofFailed = true;
    log('FAIL_STRIP_AMBER', 'not proven');
    log('FAIL_PROOF_ERROR', String(error.message).slice(0, 500));
    if (page) await page.screenshot({ path: `${shotBase}-fail.png` }).catch(() => {});
  }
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
if (verifiedRestore) {
  proofFailed ||= recordsMs < 0 || hubClients !== CLIENTS;
  log('RESTORED_RECORDS_ON_SCREEN', proofFailed ? 'not proven' : 'yes');
}
process.exit(proofFailed ? 1 : 0);
