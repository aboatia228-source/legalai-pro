// إثبات موديل الصلاحيات: المكتب هو الحاكم، والقرار واحد سواء الطلب جه من
// الكمبيوتر أو من التليفون. المدير تعديلاته بتتطبق على طول، والمساعد بيستنى
// اعتماد، والحذف مرفوض من المصدر لأي حد غير المدير العام/المكتب.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = '/tmp/hubPermModel';
const PORT = 3600 + (process.pid % 400);
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });

const seed = {
  users: [
    { uid: 'u_gm', email: 'gm@office', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', deviceIds: ['pc_local'] },
    { uid: 'u_bm', email: 'bm@office', displayName: 'مدير الفرع', role: 'branch_manager', branchId: 'main', deviceIds: ['mob_bm'] },
    // المكتب فاتح صلاحية المالية على حساب المساعد عمداً — عشان نثبت إنها لسه مقفولة.
    { uid: 'u_al', email: 'al@office', displayName: 'محامي مساعد', role: 'assistant_lawyer', branchId: 'main', deviceIds: ['mob_al'], modules: ['dashboard', 'clients', 'cases', 'sessions', 'notes', 'finance', 'field-expenses', 'execution-notices', 'borrowing'], modulesCustom: true },
  ],
  lawyerDevices: [
    { deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', authToken: 'PCTOKEN', sessionToken: 'PCTOKEN', isActive: true, status: 'active' },
    { deviceId: 'mob_bm', uid: 'u_bm', role: 'branch_manager', branchId: 'main', lawyerId: 'u_bm', authToken: 'BMTOKEN', sessionToken: 'BMTOKEN', isActive: true, status: 'active' },
    { deviceId: 'mob_al', uid: 'u_al', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_al', authToken: 'ALTOKEN', sessionToken: 'ALTOKEN', isActive: true, status: 'active' },
  ],
  clients: [
    { id: 'c1', name: 'موكل أساسي', branchId: 'main', updated_at: '2026-12-15T20:00:00.000Z' },
    { id: 'c2', name: 'موكل تاني', branchId: 'main', updated_at: '2026-12-15T20:00:00.000Z' },
    { id: 'c3', name: 'موكل للحذف', branchId: 'main', updated_at: '2026-12-15T20:00:00.000Z' },
  ],
  cases: [], sessions: [], hearings: [], documents: [], notes: [], executions: [], borrowings: [],
  archive: [], audio_notes: [], reviewCases: [], financeTransactions: [],
  pendingConflicts: [], tombstones: {}, deletedIds: {}, pendingApprovals: [], auditLog: [],
  meshConfig: { officeName: 'المكتب', requireApproval: true },
  updated_at: '2026-12-15T20:00:00.000Z',
};
// التوكن بيحمل الدور والفرع ورقم القناة: الإثبات بيوقّع توكنات بنفس مفتاح المكتب.
const PROOF_TOKEN_KEY = 'proof-token-key';
const CHANNEL_NUMBER = { general_manager: 1, branch_manager: 2, assistant_lawyer: 3 };
const mintToken = (deviceId, uid, role, branchId) => {
  const payload = { v: 1, d: String(deviceId || ''), u: String(uid || ''), r: String(role || ''), b: String(branchId || 'main'), c: CHANNEL_NUMBER[String(role || '')] || 0, iat: Date.now(), n: 'proof' };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return 'lai1.' + body + '.' + crypto.createHmac('sha256', PROOF_TOKEN_KEY).update(body).digest('base64url');
};
const TOKENS = {};
seed.deviceTokenKey = PROOF_TOKEN_KEY;
for (const dv of (seed.lawyerDevices || [])) {
  dv.authToken = mintToken(dv.deviceId, dv.uid, dv.role, dv.branchId);
  dv.sessionToken = dv.authToken;
  TOKENS[dv.deviceId] = dv.authToken;
}
fs.writeFileSync(path.join(DIR,'.office_sync_db.json'),JSON.stringify(seed,null,2));

const lan = (() => {
  for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4' && !i.internal) return i.address;
  return '';
})();

const child = spawn('npx', ['tsx', 'server.ts'], {
  cwd: process.cwd(), detached: true,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DIR, LEGALAI_ACCESS_MODE: 'enforce', LEGALAI_CORE: 'new', NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (d) => (log += d));
child.stderr.on('data', (d) => (log += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// قناة كل جهاز في الإثبات: الدفعة بقت لازم تعلنها (المكتب بيرفض دفعة ساكتة).
const CHANNEL_OF = { pc_local: 'general_manager', mob_g: 'general_manager', mob_b: 'branch_manager', mob_bm: 'branch_manager', mob_a: 'assistant', mob_al: 'assistant', mob_1: 'assistant', mob_2: 'assistant' };

const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} };
const db = () => JSON.parse(fs.readFileSync(path.join(DIR, '.office_sync_db.json'), 'utf8'));

const call = async (dev, token, body, { viaLan = true } = {}) => {
  const host = viaLan ? (lan || '127.0.0.1') : '127.0.0.1';
  const res = await fetch(`http://${host}:${PORT}/api/sync`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-legalai-device-id': dev, authorization: `Bearer ${TOKENS[dev] || token}`, 'x-client-type': 'mobile', ...(CHANNEL_OF[dev] ? { 'x-legalai-channel': CHANNEL_OF[dev] } : {}) },
    body: JSON.stringify({ deviceId: dev, payload: body }),
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
};
const decide = async (dev, token, approvalId) => {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/mesh/approvals/${encodeURIComponent(approvalId)}/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-legalai-device-id': dev, authorization: `Bearer ${TOKENS[dev] || token}`, ...(CHANNEL_OF[dev] ? { 'x-legalai-channel': CHANNEL_OF[dev] } : {}) },
    body: '{}',
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
};

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : '  -> ' + JSON.stringify(detail)}`);
};

try {
  for (let i = 0; i < 60; i += 1) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`); if (r.status === 200) break; } catch {}
    await sleep(500);
  }

  // ١) مدير الفرع: تعديله بيظهر على طول
  const bm = await call('mob_bm', 'BMTOKEN', { clients: [{ id: 'c1', name: 'تعديل مدير الفرع', branchId: 'main', updated_at: '2026-12-16T10:00:00.000Z' }] });
  let store = db();
  check('a branch-manager edit is accepted', bm.status === 200, bm.status);
  check('a branch-manager edit reaches the table immediately', store.clients.find((c) => c.id === 'c1').name === 'تعديل مدير الفرع', store.clients.find((c) => c.id === 'c1').name);
  check('and it opens no approval', (store.pendingApprovals || []).filter((p) => p.recordId === 'c1').length === 0, store.pendingApprovals?.length);

  // ٢) المحامي المساعد: تعديله بيستنى اعتماد
  const al = await call('mob_al', 'ALTOKEN', { clients: [{ id: 'c2', name: 'تعديل المحامي المساعد', branchId: 'main', updated_at: '2026-12-16T10:05:00.000Z' }] });
  store = db();
  check('an assistant edit is accepted as a proposal', al.status === 200, al.status);
  check('an assistant edit does NOT reach the table yet', store.clients.find((c) => c.id === 'c2').name === 'موكل تاني', store.clients.find((c) => c.id === 'c2').name);
  check('and it waits in the approval list', (store.pendingApprovals || []).some((p) => p.recordId === 'c2' && p.status === 'pending_review'), (store.pendingApprovals || []).map((p) => [p.recordId, p.status]));

  // ٣) المساعد ما يقدرش يعتمد
  const pendingForC2 = (store.pendingApprovals || []).find((p) => p.recordId === 'c2' && p.status === 'pending_review');
  const alDecide = await decide('mob_al', 'ALTOKEN', pendingForC2?.id || 'missing');
  check('an assistant cannot approve', alDecide.status === 403, alDecide.status);
  check('and the record still waits', db().clients.find((c) => c.id === 'c2').name === 'موكل تاني');

  // ٤) مدير الفرع بيعتمد
  const bmDecide = await decide('mob_bm', 'BMTOKEN', pendingForC2?.id || 'missing');
  store = db();
  check('a branch manager can approve', bmDecide.status === 200, bmDecide.status);
  check('the approved value lands', store.clients.find((c) => c.id === 'c2').name === 'تعديل المحامي المساعد', store.clients.find((c) => c.id === 'c2').name);

  // ٥) المساعد ما يقدرش يحذف — مرفوض من السيرفر
  const alDelete = await call('mob_al', 'ALTOKEN', { deletedIds: { c3: '2026-12-16T10:10:00.000Z' } });
  store = db();
  check('an assistant delete is refused by the server', alDelete.status === 403 && alDelete.body?.error === 'DELETE_REQUIRES_MANAGER', { status: alDelete.status, error: alDelete.body?.error });
  check('the refused delete changes nothing', store.clients.some((c) => c.id === 'c3'), store.clients.map((c) => c.id));

  // ٦) جهاز بيدّعي إنه مدير في الحمولة: المكتب بيقرا دوره من سجله، مش من كلامه
  const liar = await call('mob_al', 'ALTOKEN', { clients: [{ id: 'c1', name: 'كلام جهاز', branchId: 'main', role: 'general_manager', updated_at: new Date(Date.now() + 60_000).toISOString() }] });
  store = db();
  check('a device claiming a manager role in its payload is still a proposal', store.clients.find((c) => c.id === 'c1').name === 'تعديل مدير الفرع', store.clients.find((c) => c.id === 'c1').name);
  const pendingC1 = (store.pendingApprovals || []).some((p) => p.recordId === 'c1' && p.status === 'pending_review');
  const reviewC1 = (store.reviews || []).some((r) => r.id === 'c1' && r.status === 'open');
  check('and it waits for approval or an open review', pendingC1 || reviewC1, { pending: (store.pendingApprovals || []).map((p) => [p.recordId, p.status]), reviews: (store.reviews || []).map((r) => [r.id, r.status]) });

  // ٧) المدير العام يحذف من المكتب: الحذف بيعدّي
  const gmDelete = await call('pc_local', 'PCTOKEN', { deletedIds: { c3: '2026-12-16T10:30:00.000Z' } }, { viaLan: false });
  store = db();
  check('the office (general manager) may delete', gmDelete.status === 200, { status: gmDelete.status, error: gmDelete.body?.error });
  check('and the record is marked deleted (soft delete keeps the row)', store.clients.find((c) => c.id === 'c3')?.is_deleted === true, store.clients.find((c) => c.id === 'c3'));

  // سحب المكتب لجهاز المساعد: حساباته المالية ما بتتبعتش أصلاً، ولو المكتب فتح
// له صلاحية المالية على حسابه. المصروفات الميدانية بتفضل شغالة.
const pullRes = await fetch(`http://${lan || '127.0.0.1'}:${PORT}/api/sync`, {
  method: 'GET',
  headers: { 'x-legalai-device-id': 'mob_al', authorization: 'Bearer ALTOKEN', 'x-legalai-channel': 'assistant' },
});
const pullJson = await pullRes.json().catch(() => null);
check('حسابات المكتب المالية ما بتتبعتش لجهاز المساعد حتى بعد فتح الصلاحية',
  pullRes.status === 200 && !('financeTransactions' in (pullJson || {})), { status: pullRes.status, hasKey: 'financeTransactions' in (pullJson || {}) });

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
} catch (error) {
  console.log('FAIL  the permission proof could not run ->', String(error));
  console.log(log.slice(-600));
  process.exit(1);
} finally {
  stop();
}
