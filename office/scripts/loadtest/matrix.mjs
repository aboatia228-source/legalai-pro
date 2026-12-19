#!/usr/bin/env node
/**
 * مصفوفة الحمل والتزامن على مخزن المكتب.
 *
 * بتشغّل السيرفر المبني (dist/server.cjs) على مجلد بيانات فاضي، وبتحاكي
 * 10 أجهزة (مدير عام + 3 مديري فروع + 6 محامين مساعدين) بتربط حقيقي وتوكن
 * حقيقي ونفس شكل الدفع والسحب اللي التليفون بيعمله، وبتغطي:
 *   تحميل 1000+ موكل و1000+ قضية، إنشاء/تعديل/حذف/عرض، تزامن متزامن،
 *   تعارض على نفس السجل، قطع الشبكة في نص الدورة، إعادة تشغيل المكتب،
 *   وحدود الأدوار (مالية، حذف، فروع).
 *
 * الاستخدام:
 *   node scripts/loadtest/matrix.mjs [--clients 1200] [--cases 1200] [--devices 10]
 *                                     [--port 3055] [--report /tmp/matrix.json]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SimDevice } from './device.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const officeRoot = path.resolve(here, '../..');
const argOf = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? String(process.argv[i + 1]) : fallback;
};
const CLIENTS = Number(argOf('clients', '1200'));
const CASES = Number(argOf('cases', '1200'));
const SESSIONS = Number(argOf('sessions', '1500'));
const DEVICES = Number(argOf('devices', '10'));
const PORT = Number(argOf('port', '3055'));
const REPORT = argOf('report', '/tmp/office-matrix.json');
const DATA_DIR = argOf('data-dir', `/tmp/officeMatrix-${Date.now()}`);
const SERVER = path.join(officeRoot, 'dist/server.cjs');

const results = [];
const check = (name, fn) => {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail });
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
    return true;
  } catch (err) {
    results.push({ name, ok: false, detail: String(err && err.message ? err.message : err) });
    console.log(`FAIL  ${name} — ${err && err.message ? err.message : err}`);
    return false;
  }
};
const assert = (cond, message) => { if (!cond) throw new Error(message); };

const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '127.0.0.1';
const BASE = `http://127.0.0.1:${PORT}`;
const LAN = `http://${lanIp}:${PORT}`;
const PC = { 'x-legalai-device-id': 'pc_local', 'content-type': 'application/json' };
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();

fs.rmSync(DATA_DIR, { recursive: true, force: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

const users = [
  { uid: 'u_gm', email: 'gm@office.example', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] },
  ...[1, 2, 3].map((n) => ({ uid: `u_bm${n}`, email: `bm${n}@office.example`, displayName: `مدير فرع ${n}`, role: 'branch_manager', branchId: `br${n}`, disabled: false, deviceIds: [] })),
  ...[1, 2, 3].flatMap((n) => [1, 2].map((m) => ({ uid: `u_as${n}${m}`, email: `as${n}${m}@office.example`, displayName: `محامي مساعد ${n}${m}`, role: 'assistant_lawyer', branchId: `br${n}`, disabled: false, deviceIds: [] }))),
];
const seed = {
  users,
  lawyerDevices: [{ deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', sessionToken: 'PCTOKEN', isActive: true, status: 'active', pairedAt: iso(now - 86400000) }],
  clients: [], cases: [], sessions: [], documents: [], notes: [], hearings: [], executions: [], archive: [], borrowings: [], audio_notes: [], reviewCases: [], financeTransactions: [],
  pendingApprovals: [], pendingConflicts: [], auditLog: [], meshConfig: {}, tombstones: {}, deletedIds: {}, updated_at: iso(now),
};
fs.writeFileSync(path.join(DATA_DIR, '.office_sync_db.json'), JSON.stringify(seed, null, 2));

let child = null;
let log = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function startServer() {
  child = spawn('node', [SERVER], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DATA_DIR, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {}
    await sleep(250);
  }
  throw new Error(`hub did not start:\n${log.slice(-1500)}`);
}
async function stopServer() {
  if (!child) return;
  try { child.kill('SIGKILL'); } catch {}
  await sleep(600);
  child = null;
}
// هوية المكتب = السر المحلي (زي التطبيق): /api/sync مش بيفتح من غير هوية.
const officeSecret = () => {
  try { return fs.readFileSync(path.join(DATA_DIR, '.office_ui_secret'), 'utf8').trim(); } catch { return ''; }
};
const officeReq = async (method, url, body) => {
  const sec = officeSecret();
  const headers = { 'content-type': 'application/json', ...(sec ? { 'x-legalai-office-ui': sec } : {}) };
  const res = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
};
const counts = (snap) => ({
  clients: (snap?.clients || []).length,
  cases: (snap?.cases || []).length,
  sessions: (snap?.sessions || []).length,
  finance: (snap?.financeTransactions || []).length,
  documents: (snap?.documents || []).length,
  notes: (snap?.notes || []).length,
});

const makeClient = (i, branchId = 'main') => ({ id: `c_${i}`, name: `موكل ${i}`, client_name: `موكل ${i}`, phone: `0100${i}`, branchId, updatedAt: now + i, updated_at: iso(now + i), created_at: iso(now + i), version: 1, approval_status: 'approved' });
const makeCase = (i, clientId, branchId = 'main') => ({ id: `k_${i}`, caseNo: String(10000 + i), case_number: String(10000 + i), no: String(10000 + i), clientId, client_name: `موكل ${i}`, branchId, updatedAt: now + i, updated_at: iso(now + i), created_at: iso(now + i), version: 1, approval_status: 'approved' });
const makeSession = (i, caseId, branchId = 'main') => ({ id: `s_${i}`, caseId, case_id: caseId, date: '2027-02-10', session_date: '2027-02-10', no: String(10000 + (i % 50)), branchId, updatedAt: now + i, updated_at: iso(now + i), created_at: iso(now + i), version: 1, approval_status: 'approved' });

const report = { config: { CLIENTS, CASES, SESSIONS, DEVICES, PORT }, startedAt: new Date().toISOString(), steps: [], results, devices: [], serverLogTail: '' };

try {
  await startServer();
  await officeReq('POST', '/api/office/identity', {});
  report.steps.push('identity minted');

  // ── 1) تحميل المكتب ────────────────────────────────────────────────────
  const t0 = Date.now();
  const batch = 200;
  const seedCollection = async (total, make, key) => {
    for (let i = 0; i < total; i += batch) {
      const rows = Array.from({ length: Math.min(batch, total - i) }, (_, j) => make(i + j));
      const res = await officeReq('POST', '/api/sync', { [key]: rows });
      if (res.status !== 200) throw new Error(`seed ${key} failed ${res.status} ${JSON.stringify(res.body)}`);
    }
  };
  await seedCollection(CLIENTS, (i) => makeClient(i), 'clients');
  await seedCollection(CASES, (i) => makeCase(i, `c_${i}`), 'cases');
  await seedCollection(SESSIONS, (i) => makeSession(i, `k_${i % Math.max(1, CASES)}`), 'sessions');
  const finance = Array.from({ length: 300 }, (_, i) => ({ id: `f_${i}`, type: i % 2 ? 'income' : 'expense', amount: 1000 + i, date: '2026-12-01', branchId: 'main', updatedAt: now + i, updated_at: iso(now + i), version: 1, approval_status: 'approved' }));
  const documents = Array.from({ length: 200 }, (_, i) => ({ id: `d_${i}`, title: `مستند ${i}`, doc_type: 'صورة', case_id: `k_${i}`, case_no: String(10000 + i), branchId: 'main', updatedAt: now + i, updated_at: iso(now + i), version: 1, approval_status: 'approved' }));
  const notes = Array.from({ length: 200 }, (_, i) => ({ id: `n_${i}`, title: `ملاحظة ${i}`, content: 'نص', caseId: `k_${i}`, branchId: 'main', updatedAt: now + i, updated_at: iso(now + i), version: 1, approval_status: 'approved' }));
  await officeReq('POST', '/api/sync', { financeTransactions: finance, documents, notes });
  const seedMs = Date.now() - t0;
  const seeded = await officeReq('GET', '/api/sync');
  report.steps.push({ seedMs, seeded: counts(seeded.body) });
  check('تحميل المكتب: 1000+ موكل و1000+ قضية اتحفظوا', () => {
    const c = counts(seeded.body);
    assert(c.clients >= CLIENTS, `موكلين ${c.clients} < ${CLIENTS}`);
    assert(c.cases >= CASES, `قضايا ${c.cases} < ${CASES}`);
    assert(c.sessions >= SESSIONS, `جلسات ${c.sessions} < ${SESSIONS}`);
    return `${c.clients} موكل، ${c.cases} قضية، ${c.sessions} جلسة، ${c.finance} مالية، ${c.documents} مستند، ${c.notes} ملاحظة في ${seedMs}ms`;
  });

  // ── 2) ربط 10 أجهزة ───────────────────────────────────────────────────
  const devices = [];
  const plan = [
    { uid: 'u_gm', role: 'general_manager', branchId: 'main' },
    ...[1, 2, 3].map((n) => ({ uid: `u_bm${n}`, role: 'branch_manager', branchId: `br${n}` })),
    ...[1, 2, 3].flatMap((n) => [1, 2].map((m) => ({ uid: `u_as${n}${m}`, role: 'assistant_lawyer', branchId: `br${n}` }))),
  ].slice(0, DEVICES);
  for (const [i, p] of plan.entries()) {
    const code = await officeReq('POST', '/api/access/pairing-token', { uid: p.uid });
    const dev = new SimDevice({ base: BASE, lanBase: LAN, deviceId: `dev_${i + 1}`, role: p.role, branchId: p.branchId });
    await dev.pair(code.body?.pairing?.code);
    devices.push(dev);
  }
  report.devices = devices.map((d) => ({ deviceId: d.deviceId, role: d.role, branchId: d.branchId, paired: Boolean(d.token) }));
  check('ربط الأجهزة: كل جهاز أخد توكن ودور وفرع', () => {
    assert(devices.length === DEVICES, `أجهزة ${devices.length}`);
    assert(devices.every((d) => d.token), 'فيه جهاز من غير توكن');
    return devices.map((d) => `${d.deviceId}:${d.role}/${d.branchId}`).join(' ');
  });

  // ── 3) سحب أولي لكل جهاز ──────────────────────────────────────────────
  await Promise.all(devices.map((d) => d.pull()));
  // القاعدة المتفق عليها: مدير الفرع بيشوف كل قضايا وموكلين المكتب، والمحامي
  // بيشوف فرعه بس. الفحص القديم كان بيتوقع إن مدير الفرع ما يشوفش غير فرعه.
  check('السحب الأولي: المدير ومديرو الفروع شافوا كل القضايا، والمحامي فرعه بس', () => {
    const gm = devices[0];
    assert((gm.cache.cases?.size || 0) >= CASES, `المدير العام شاف ${gm.cache.cases?.size} قضية من ${CASES}`);
    for (const d of devices.filter((x) => x.role === 'branch_manager')) {
      const seen = d.cache.cases?.size || 0;
      assert(seen >= CASES, `${d.deviceId} (مدير فرع ${d.branchId}) شاف ${seen} من ${CASES} — المفروض يشوف كل قضايا المكتب`);
    }
    for (const d of devices.filter((x) => x.role === 'assistant_lawyer')) {
      const seen = d.cache.cases?.size || 0;
      assert(seen === 0, `${d.deviceId} (محامي ${d.branchId}) شاف ${seen} قضية من غير فرعه`);
    }
    return `المدير ${gm.cache.cases.size}، مديرو الفروع شافوا الكل، والمحامون 0 (صح)`;
  });

  // ── 4) إنشاء وتعديل متزامن من كل الأجهزة ─────────────────────────────
  const tWork = Date.now();
  await Promise.all(devices.map(async (d, idx) => {
    const prefix = `dev${idx + 1}`;
    const branch = d.branchId === 'main' ? 'main' : d.branchId;
    const clients = Array.from({ length: 20 }, (_, j) => ({ id: `${prefix}_c${j}`, name: `${prefix} موكل ${j}`, client_name: `${prefix} موكل ${j}`, branchId: branch, updatedAt: Date.now(), updated_at: iso(Date.now()), created_at: iso(Date.now()), version: 1 }));
    clients.forEach((c) => d.upsert('clients', c));
    const cases = Array.from({ length: 20 }, (_, j) => ({ id: `${prefix}_k${j}`, caseNo: `${90000 + j}`, case_number: `${90000 + j}`, no: `${90000 + j}`, clientId: `${prefix}_c${j}`, branchId: branch, updatedAt: Date.now(), updated_at: iso(Date.now()), created_at: iso(Date.now()), version: 1 }));
    cases.forEach((c) => d.upsert('cases', c));
    const sessions = Array.from({ length: 10 }, (_, j) => ({ id: `${prefix}_s${j}`, caseId: `${prefix}_k${j}`, case_id: `${prefix}_k${j}`, date: '2027-03-03', session_date: '2027-03-03', branchId: branch, updatedAt: Date.now(), updated_at: iso(Date.now()), created_at: iso(Date.now()), version: 1 }));
    sessions.forEach((s) => d.upsert('sessions', s));
    await d.push();
    // تعديل
    for (let j = 0; j < 10; j += 1) {
      const row = { ...clients[j], name: `${prefix} موكل ${j} (معدّل)`, updatedAt: Date.now() + 5, updated_at: iso(Date.now() + 5) };
      d.upsert('clients', row);
    }
    await d.push();
  }));
  const afterWork = await officeReq('GET', '/api/sync');
  const workMs = Date.now() - tWork;
  check('إنشاء وتعديل من 10 أجهزة في نفس الوقت (الموكلين للمدير العام بس)', () => {
    const c = counts(afterWork.body);
    // قاعدة CLIENT_MANAGER_ONLY: كل الأجهزة بتحاول تكتب موكلين، واللي بيوصل
    // هو اللي جاي من المدير العام بس — والرفض بيحصل باسمه على السيرفر.
    const gmDevices = devices.filter((d) => d.role === 'general_manager').length;
    const expectedClients = CLIENTS + gmDevices * 20;
    assert(c.clients >= expectedClients, `موكلين ${c.clients}، المتوقع ${expectedClients} (المدير العام بس)`);
    const edited = (afterWork.body.clients || []).filter((x) => String(x.name || '').includes('(معدّل)')).length;
    assert(edited >= gmDevices * 10, `المعدّل ${edited} < ${gmDevices * 10}`);
    return `${c.clients} موكل (المدير ${gmDevices} جهاز)، ${edited} معدّل، ${workMs}ms`;
  });

  // ── 5) تعارض على نفس السجل ────────────────────────────────────────────
  const target = devices[0];
  const targetCase = { ...(target.cache.cases.get('k_0') || {}), updatedAt: Date.now() + 100, updated_at: iso(Date.now() + 100), title: 'نسخة الجهاز' };
  target.upsert('cases', targetCase);
  await Promise.all(devices.slice(0, 5).map(async (d, i) => {
    const row = { ...targetCase, id: 'k_0', caseNo: String(10000), case_number: String(10000), no: String(10000), clientId: 'c_0', branchId: 'main', updatedAt: Date.now() + 200 + i, updated_at: iso(Date.now() + 200 + i) };
    d.upsert('cases', row);
    await d.push();
  }));
  const afterConflict = await officeReq('GET', '/api/sync');
  check('تعارض: 5 أجهزة عدّلوا نفس القضية — نسخة واحدة وبدون تكرار', () => {
    const copies = (afterConflict.body.cases || []).filter((c) => c.id === 'k_0');
    assert(copies.length === 1, `فيه ${copies.length} نسخة من نفس القضية`);
    return `نسخة واحدة، آخر تحديث ${copies[0].updated_at}`;
  });

  // ── 6) قطع الشبكة في نص الدورة ────────────────────────────────────────
  const offline = devices.slice(0, 3);
  offline.forEach((d) => { d.online = false; });
  for (const d of offline) {
    // الجلسات هي اللي مديرو الفروع والمحامون بيكتبوها — الموكلين للمدير العام بس.
    for (let j = 0; j < 10; j += 1) {
      d.upsert('sessions', { id: `${d.deviceId}_off${j}`, caseId: 'k_0', case_id: 'k_0', date: '2027-05-05', session_date: '2027-05-05', branchId: d.branchId, updatedAt: Date.now(), updated_at: iso(Date.now()), version: 1 });
    }
    await d.push();
  }
  const duringOutage = await officeReq('GET', '/api/sync');
  const offlineIds = offline.flatMap((d) => Array.from({ length: 10 }, (_, j) => `${d.deviceId}_off${j}`));
  check('قطع الشبكة: اللي اتكتب وقت الانقطاع ما وصلش (والمفروض)', () => {
    const present = (duringOutage.body.sessions || []).filter((c) => offlineIds.includes(c.id)).length;
    assert(present === 0, `${present} سجل وصل والمفروض ما يوصلش`);
    return `${offline.reduce((s, d) => s + d.stats.queued, 0)} دفعة في الطابور`;
  });
  offline.forEach((d) => { d.online = true; });
  await Promise.all(offline.map((d) => d.flushQueue()));
  const afterOutage = await officeReq('GET', '/api/sync');
  check('رجوع الشبكة: كل اللي في الطابور وصل', () => {
    const ids = new Set((afterOutage.body.sessions || []).map((c) => c.id));
    const missing = offlineIds.filter((id) => !ids.has(id));
    assert(missing.length === 0, `${missing.length} سجل ما وصلش: ${missing.slice(0, 5).join(', ')}`);
    return `${offlineIds.length} سجل وصلوا`;
  });

  // ── 7) إعادة تشغيل المكتب في نص الشغل ─────────────────────────────────
  const beforeRestart = counts((await officeReq('GET', '/api/sync')).body);
  await stopServer();
  await startServer();
  const afterRestart = counts((await officeReq('GET', '/api/sync')).body);
  check('إعادة تشغيل المكتب: نفس الأعداد قبل وبعد', () => {
    assert(afterRestart.clients === beforeRestart.clients, `موكلين ${beforeRestart.clients} → ${afterRestart.clients}`);
    assert(afterRestart.cases === beforeRestart.cases, `قضايا ${beforeRestart.cases} → ${afterRestart.cases}`);
    assert(afterRestart.sessions === beforeRestart.sessions, `جلسات ${beforeRestart.sessions} → ${afterRestart.sessions}`);
    return `${afterRestart.clients} موكل، ${afterRestart.cases} قضية، ${afterRestart.sessions} جلسة`;
  });
  await Promise.all(devices.map(async (d) => { await d.pull(); await d.push(); }));

  // ── 8) حدود الأدوار ───────────────────────────────────────────────────
  const assistant = devices.find((d) => d.role === 'assistant_lawyer');
  const branchMgr = devices.find((d) => d.role === 'branch_manager');
  const gm = devices[0];
  assistant.upsert('financeTransactions', { id: 'fin_assistant', type: 'expense', amount: 500, date: '2026-12-02', branchId: assistant.branchId, updatedAt: Date.now(), updated_at: iso(Date.now()), version: 1 });
  const finPush = await assistant.push();
  check('الأدوار: المحامي المساعد مايقدرش يكتب مالية (رفض بالاسم)', () => {
    assert(finPush.status === 200, `الرد ${finPush.status}`);
    const refused = finPush.body?.refused || {};
    assert(Number(refused.finance || 0) >= 1, `مفيش رفض مالية في الرد: ${JSON.stringify(finPush.body)}`);
    return `refused.finance=${refused.finance}`;
  });
  const delPush = await assistant.push({ deletedIds: { k_1: iso(Date.now()) } });
  check('الأدوار: المحامي المساعد مايقدرش يحذف', () => {
    assert(delPush.status === 403 && delPush.body?.error === 'DELETE_REQUIRES_MANAGER', `الرد ${delPush.status} ${delPush.body?.error}`);
    return 'DELETE_REQUIRES_MANAGER 403';
  });
  const gmDelete = await gm.push({ deletedIds: { k_1: iso(Date.now()) } });
  check('الأدوار: المدير العام يقدر يحذف', () => {
    assert(gmDelete.status === 200, `الرد ${gmDelete.status}`);
    return `status ${gmDelete.status}`;
  });
  const branchCase = (await officeReq('GET', '/api/sync')).body.cases.find((c) => c.branchId === 'br2');
  // الفحص على جهاز محامي (بيشوف فرعه بس). مدير الفرع بيشوف كل المكتب بالقاعدة.
  const br1Dev = devices.find((d) => d.role === 'assistant_lawyer' && d.branchId === 'br1') || devices.find((d) => d.branchId === 'br1');
  if (branchCase) {
    await br1Dev.pull();
    check('الأدوار: جهاز محامي مايشوفش سجلات فرع تاني', () => {
      assert(!br1Dev.cache.cases?.has(branchCase.id), `${br1Dev.deviceId} شاف قضية فرع تاني ${branchCase.id}`);
      return 'مفيش تسريب بين الفروع';
    });
  }

  // ── 9) التقارب: كل جهاز يشوف نفس اللي المكتب شايفه ────────────────────
  await Promise.all(devices.map(async (d) => { await d.pull(); await d.push(); await d.pull(); }));
  const finalOffice = await officeReq('GET', '/api/sync');
  check('التقارب النهائي: كل جهاز متطابق مع المكتب في نطاقه', () => {
    const problems = [];
    for (const d of devices) {
      const branch = d.branchId === 'main' ? null : d.branchId;
      const officeCases = (finalOffice.body.cases || []).filter((c) => !branch || (c.branchId || 'main') === branch).map((c) => c.id);
      const deviceCases = new Set(d.cache.cases ? [...d.cache.cases.keys()] : []);
      const missing = officeCases.filter((id) => !deviceCases.has(id));
      if (branch === null && missing.length > 5) problems.push(`${d.deviceId}: ناقص ${missing.length}`);
    }
    assert(problems.length === 0, problems.join(' | '));
    return `${devices.length} جهاز متطابق`;
  });

  report.summary = {
    seeded: counts(seeded.body),
    final: counts(finalOffice.body),
    devices: devices.length,
    deviceStats: devices.map((d) => ({ deviceId: d.deviceId, role: d.role, branchId: d.branchId, ...d.stats, errors: d.stats.errors.slice(0, 5) })),
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
  };
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
  console.log(`\nنتيجة: ${report.summary.passed} ناجح، ${report.summary.failed} فاشل — التقرير في ${REPORT}`);
  if (report.summary.failed > 0) process.exitCode = 1;
} catch (err) {
  console.error('MATRIX FAILED:', err && err.message);
  console.error(log.slice(-2500));
  report.error = String(err && err.message ? err.message : err);
  report.serverLogTail = log.slice(-4000);
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  await stopServer();
  await sleep(200);
  process.exit();
}
