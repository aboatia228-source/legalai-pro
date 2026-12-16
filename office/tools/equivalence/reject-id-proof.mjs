// إثبات من خلال السيرفر الحقيقي: السجل اللي مالوش معرّف بيترفض وبيرجع في الرد،
// ومابيتخزنش، والسجل السليم في نفس الطلب بيتخزن.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const DIR = '/tmp/hubRejectId';
const PORT = 3200 + (process.pid % 500);
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const seed = {
  users: [{ uid: 'u', email: 'a@b', displayName: 'o', role: 'general_manager', branchId: 'main', deviceIds: ['pc_local'] }],
  lawyerDevices: [{ deviceId: 'pc_local', uid: 'u', role: 'general_manager', branchId: 'main', lawyerId: 'u', authToken: 'PCTOKEN', sessionToken: 'PCTOKEN', isActive: true, status: 'active' }],
  clients: [], cases: [], sessions: [], hearings: [], documents: [], notes: [], executions: [], borrowings: [],
  archive: [], audio_notes: [], reviewCases: [], financeTransactions: [],
  pendingConflicts: [], tombstones: {}, deletedIds: {}, pendingApprovals: [], auditLog: [],
  meshConfig: { officeName: 'o', requireApproval: true }, updated_at: '2026-12-15T20:00:00.000Z',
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
const child = spawn('npx', ['tsx', 'server.ts'], {
  cwd: process.cwd(), detached: true,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DIR, LEGALAI_ACCESS_MODE: 'enforce', LEGALAI_CORE: 'new', NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = ''; child.stdout.on('data', (d) => (log += d)); child.stderr.on('data', (d) => (log += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} } };
try {
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`); if (r.status === 200) break; } catch {} await sleep(500); }
  const res = await fetch(`http://127.0.0.1:${PORT}/api/sync`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-legalai-device-id': 'pc_local', authorization: `Bearer ${TOKENS['pc_local'] || 'PCTOKEN'}` },
    body: JSON.stringify({ deviceId: 'pc_local', payload: { clients: [{ id: 'c_ok', name: 'good' }, { name: 'no id at all' }, { id: '', name: 'empty id' }] } }),
  });
  const body = await res.json();
  const db = JSON.parse(fs.readFileSync(path.join(DIR, '.office_sync_db.json'), 'utf8'));
  const storedClients = (db.clients || []).map((c) => c.id);
  const badRowStored = (db.clients || []).some((c) => !c.id || String(c.id).trim() === '');
  let failures = 0;
  const check = (name, ok, detail) => {
    if (!ok) failures += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : '  -> ' + JSON.stringify(detail)}`);
  };
  check('the request is accepted as a whole', res.status === 200, res.status);
  check('both rows without an id are rejected', body.rejected === 2, body.rejected);
  check('every rejection carries its reason', Array.isArray(body.rejectedReasons) && body.rejectedReasons.length === 2, body.rejectedReasons);
  check('the row with an id is stored', storedClients.includes('c_ok'), storedClients);
  check('no row without an id reaches the store', badRowStored === false, storedClients);
  console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
} catch (error) { console.log('FAIL  the server proof could not run ->', String(error)); process.exitCode = 1; } finally { stop(); }
