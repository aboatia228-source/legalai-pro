/**
 * هارنس واجهة: بيفتح البرنامج المبني في متصفح حقيقي وبيتعامل معاه زي المستخدم.
 * كل تأكيد على اللي الشاشة بتقوله، مش على رد الـAPI.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const officeRoot = path.resolve(here, '../..');
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '127.0.0.1';

export function makeSeed({ role = 'general_manager', branchId = 'main', extraUsers = [], devices = [], clients = [], cases = [], sessions = [], branches = null } = {}) {
  const now = Date.now();
  return {
    users: [{ uid: 'u_ui', email: 'ui@office.example', displayName: 'مستخدم الاختبار', role, branchId, disabled: false, deviceIds: ['pc_local'] }, ...extraUsers],
    lawyerDevices: [{ deviceId: 'pc_local', uid: 'u_ui', role, branchId, lawyerId: 'u_ui', lawyerName: 'مستخدم الاختبار', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', isActive: true, status: 'active', pairedAt: new Date(now - 86400000).toISOString() },
      // أجهزة التليفون: بلا حساب مرتبط، الدور نفسه هو اللي بيحدد الهوية (زي جهاز مربوط بدوره).
      ...devices.map((d) => ({ branchId, lawyerName: 'مستخدم الاختبار', isActive: true, status: 'active', pairedAt: new Date(now - 3600000).toISOString(), ...d }))],
    clients: clients, cases: cases, sessions: sessions, documents: [], notes: [], hearings: [], executions: [], archive: [], borrowings: [], audio_notes: [], reviewCases: [], financeTransactions: [],
    ...(branches ? { branches } : {}),
    pendingApprovals: [], pendingConflicts: [], auditLog: [], meshConfig: { officeId: 'legalai_master_office', officeName: 'المكتب القانوني الرئيسي' }, officeId: 'legalai_master_office', tombstones: {}, deletedIds: {}, updated_at: new Date(now).toISOString(),
  };
}

export async function startOffice({ role = 'general_manager', branchId = 'main', port, extraUsers = [], devices = [], clients = [], cases = [], sessions = [], branches = null }) {
  const dataDir = `/tmp/uiOffice-${role}-${Date.now()}`;
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, '.office_sync_db.json'), JSON.stringify(makeSeed({ role, branchId, extraUsers, devices, clients, cases, sessions, branches }), null, 2));
  const child = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dataDir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/health`); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  // سر واجهة المكتب المحلي: الواجهة اللي بتتفتح في متصفح على جهاز المكتب بتحتاجه
  // (تطبيق المكتب بيحقنه لوحده). السكربتات بتقراه من مجلد البيانات زي ما التطبيق بيعمل.
  let officeUiSecret = '';
  try {
    const secretFile = path.join(dataDir, '.office_ui_secret');
    for (let i = 0; i < 40; i++) {
      if (fs.existsSync(secretFile)) { officeUiSecret = fs.readFileSync(secretFile, 'utf8').trim(); break; }
      await new Promise((r) => setTimeout(r, 250));
    }
  } catch { /* مفيش سر */ }
  if (officeUiSecret) process.env.__LEGALAI_UI_SECRET = officeUiSecret;
  return { child, dataDir, log: () => log, base: `http://127.0.0.1:${port}`, lanBase: `http://${lanIp}:${port}`, officeUiSecret };
}

export async function openApp(base, { viewport = { width: 1440, height: 900 }, identity = null, officeHeader = true } = {}) {
  const browser = await chromium.launch();
  // متصفح على جهاز المكتب: بياخد هوية المكتب بالسر المحلي (زي تطبيق المكتب).
  // officeHeader=false معناه جهاز تاني (تليفون مربوط): هويته من التوكن بس،
  // وإلا السر المحلي بيخلي الهب يعامله كجهاز المكتب مهما كان التوكن.
  const extraHTTPHeaders = officeHeader && process.env.__LEGALAI_UI_SECRET
    ? { 'x-legalai-office-ui': process.env.__LEGALAI_UI_SECRET }
    : {};
  const page = await browser.newPage({ viewport, extraHTTPHeaders });
  if (identity) {
    // جهاز حقيقي: بنكتب هوية الجهاز بعد ما الصفحة تفتح (الأصل موجود)، وبعدين نعيد التحميل.
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    await page.evaluate((id) => {
      window.localStorage.setItem('legalai_device_id', id.deviceId);
      window.localStorage.setItem('legalai_device_token', id.token);
      window.localStorage.setItem('legalai_auth_token', id.token);
    }, identity);
  }
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e)));
  page.on('requestfailed', (req) => errors.push(`REQFAIL ${req.url().slice(0, 120)} — ${req.failure()?.errorText || ''}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url().replace(/^https?:\/\/[^/]+/, '')}`); });
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  return { browser, page, errors };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** فتح شاشة من القائمة الجانبية بالنص. */
export async function openScreen(page, label) {
  const target = page.getByText(label, { exact: false }).first();
  await target.click({ timeout: 15000 });
  await page.waitForTimeout(1200);
}

export async function screenText(page) {
  return (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
}

/** هيدر السر المحلي: أي برنامج على جهاز المكتب لازم يقدمه عشان ياخد هوية المكتب. */
export const officeSecretHeader = (office) => ({ 'x-legalai-office-ui': (office && office.officeUiSecret) || '' });

/**
 * مسار الربط اللي التليفون بيمشيه: رمز ربط من المكتب، وبعده pair-device.
 * بيرجع التوكن ومعاه هيدرز الجهاز جاهزة، عشان السكربتات ما تكررش نفس العشر
 * سطور في كل ملف.
 */
export async function pairDevice(office, { uid, role, branchId = 'main', deviceId } = {}) {
  const id = deviceId || `dev_${uid}`;
  const t = await fetch(`${office.base}/api/access/pairing-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) },
    body: JSON.stringify({ uid, role, branchId, displayName: uid }),
  });
  const tb = await t.json().catch(() => ({}));
  const p = await fetch(`${office.base}/api/access/pair-device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: id, code: tb.pairing?.code || tb.code, token: tb.payload?.token, deviceName: uid }),
  });
  const pb = await p.json().catch(() => ({}));
  const token = String(pb.deviceToken || '');
  return {
    uid,
    deviceId: id,
    token,
    pairStatus: p.status,
    pairError: pb.error || '',
    headers: {
      'Content-Type': 'application/json',
      'x-legalai-device-id': id,
      'x-device-id': id,
      Authorization: `Bearer ${token}`,
    },
  };
}

/** قراءة اللقطة من /api/sync بهوية جهاز، مع قوائم المعرّفات مرتبة. */
export async function readSnapshot(office, headers) {
  const r = await fetch(`${office.base}/api/sync`, { headers });
  const b = await r.json().catch(() => ({}));
  const ids = (list) => (list || []).map((x) => x.id || x.clientId || x.caseId).sort();
  return { status: r.status, body: b, clients: ids(b.clients), cases: ids(b.cases) };
}

/** دفع دفعة مزامنة من جهاز، مع الرفض بالاسم زي ما المكتب بيرجّعه. */
export async function pushSync(office, headers, body) {
  const r = await fetch(`${office.base}/api/sync`, { method: 'POST', headers, body: JSON.stringify(body) });
  const b = await r.json().catch(() => ({}));
  return { status: r.status, body: b, refused: b.refused || {}, rejectedReasons: b.rejectedReasons || [] };
}

/** اللقطة الكاملة زي ما المكتب نفسه بيشوفها. */
export async function readOfficeSnapshot(office) {
  const r = await fetch(`${office.base}/api/sync`, { headers: officeSecretHeader(office) });
  return r.json().catch(() => ({}));
}

/**
 * تشغيل هب من بذرة على البورت: بيكتب `.office_sync_db.json` في مجلد مؤقت،
 * بيشغّل dist/server.cjs، بيستنى /api/health، وبيقرا سر واجهة المكتب.
 * نفس الخمسة والعشرين سطر اللي كانت مكتوبة في كل سكربت إثبات على حدة.
 */
export async function startSeededOffice({ seed, port, dataDir, captureLog = false } = {}) {
  const dir = dataDir || `/tmp/office-seed-${port}-${Date.now()}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed || makeSeed(), null, 2));
  const child = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: captureLog ? ['ignore', 'pipe', 'pipe'] : 'ignore',
  });
  let serverLog = '';
  if (captureLog) {
    child.stdout.on('data', (d) => { serverLog += d; });
    child.stderr.on('data', (d) => { serverLog += d; });
  }
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i += 1) {
    try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ }
    await sleep(250);
  }
  let secret = '';
  for (let i = 0; i < 40; i += 1) {
    const f = path.join(dir, '.office_ui_secret');
    if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; }
    await sleep(250);
  }
  return {
    base,
    port,
    dataDir: dir,
    child,
    officeUiSecret: secret,
    lanBase: `http://127.0.0.1:${port}`,
    log: () => serverLog,
    stop: () => { try { child.kill('SIGKILL'); } catch { /* gone */ } },
  };
}

/**
 * عدّاد الفحوص الموحّد: نفس شكل سطر PASS/FAIL في كل سكربت،
 * والعدّاد في `state.failures` عشان السكربت يقرر بنفسه رقم الخروج.
 */
export function makeChecker() {
  const state = { failures: 0 };
  const check = (name, ok, detail = '') => {
    if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
    else { state.failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
  };
  return { check, state };
}
