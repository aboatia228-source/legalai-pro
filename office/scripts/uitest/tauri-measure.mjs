// قياس تشغيل حقيقي: يفتح البرنامج المثبّت على مخزن فيه سجلات، ويقيس من لحظة
// بدء العملية لحد ما أسماء الموكلين تبان على الشاشة، ومعاه الذاكرة واللقطة.
// نفس السكربت بيتشغل على Tauri وعلى Electron بنفس الطريقة عشان المقارنة تبقى عادلة.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import snapshotTools from '../../tools/shared/backupSnapshot.cjs';
import restoreTools from '../../tools/shared/backupRestore.cjs';
import backupCrypto from '../../tools/shared/backupCrypto.cjs';
import backupZip from '../../tools/shared/backupZip.cjs';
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
const dataDir = verifiedRestore
  ? path.join(fixtureAppData, 'LegalAIPro-Main')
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

async function runRestoreDrill() {
  const source = path.join(restoreSandbox, 'source');
  const sourceFile = seedStore(path.join(source, 'LegalAIPro-Main'));
  const contents = fs.readFileSync(sourceFile);
  const outgoing = path.join(restoreSandbox, 'outgoing');
  const archive = path.join(restoreSandbox, 'backup.zip');
  const encrypted = path.join(restoreSandbox, 'backup.enc');
  const recovered = path.join(restoreSandbox, 'recovered.zip');
  fs.mkdirSync(outgoing);
  fs.mkdirSync(dataDir, { recursive: true });
  const dest = path.join(dataDir, '.office_sync_db.json');
  fs.writeFileSync(dest, '{"rollback":"keep original destination untouched in a separate folder"}');
  const rootKey = crypto.randomBytes(32);
  const freshKey = () => Buffer.from(rootKey);
  const auth = (body, signature) => backupCrypto.manifestMac(freshKey, body, signature);
  const unseal = () => { throw new Error('no legacy store in this fixture'); };
  try {
    await snapshotTools.snapshot(source, outgoing, unseal, {}, auth);
    await backupZip.zipFromDirectory(outgoing, archive);
    await backupCrypto.writeEncrypted(archive, encrypted, { makeRootKey: freshKey });
    await backupCrypto.readEncrypted(encrypted, recovered, { readRootKey: freshKey });
    const stage = fs.mkdtempSync(path.join(restoreTools.ensureStateRoot(fixtureAppData), 'incoming-'));
    await backupZip.expandZipSafely(recovered, stage);
    const manifest = snapshotTools.verifySnapshot(stage, unseal, auth);
    assert.equal(manifest.editions[0].counts.clients, CLIENTS);
    assert.equal(manifest.editions[0].counts.cases, CASES);
    restoreTools.queueRestore(fixtureAppData, stage, unseal, auth);
    const result = restoreTools.applyPendingRestore(fixtureAppData, unseal, auth);
    assert.equal(result.ok, true);
    assert.deepEqual(fs.readFileSync(dest), contents);
    assert.deepEqual(fs.readFileSync(sourceFile), contents);
    const rollback = path.join(result.setAside, 'LegalAIPro-Main', '.office_sync_db.json');
    assert.equal(JSON.parse(fs.readFileSync(rollback, 'utf8')).rollback, 'keep original destination untouched in a separate folder');
    log('VERIFIED_RESTORE_OK', 'archive encrypted, checked, restored, rollback retained');
    return dest;
  } finally {
    rootKey.fill(0);
  }
}

const storeFile = verifiedRestore ? await runRestoreDrill() : seedStore();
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
    const footerText = await page.locator('footer').innerText();
    // الفوتر بيقول هوية الجهاز: «المكتب الرئيسي» على جهاز المكتب، و«متصل بالمكتب»
    // على جهاز مربوط. المطلوب إن فيه هوية ظاهرة، مش إنها بالاسم اللي أنا متوقعه.
    if (!/المكتب الرئيسي|متصل بالمكتب|غير متصل/.test(footerText)) throw new Error('no identity chip in the footer');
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
