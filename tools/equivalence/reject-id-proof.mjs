// إثبات من خلال السيرفر الحقيقي: السجل اللي مالوش معرّف بيترفض وبيرجع في الرد،
// ومابيتخزنش، والسجل السليم في نفس الطلب بيتخزن.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const DIR = '/tmp/hubRejectId';
const PORT = 3091;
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
fs.writeFileSync(path.join(DIR, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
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
    headers: { 'content-type': 'application/json', 'x-legalai-device-id': 'pc_local', authorization: 'Bearer PCTOKEN' },
    body: JSON.stringify({ deviceId: 'pc_local', payload: { clients: [{ id: 'c_ok', name: 'good' }, { name: 'no id at all' }, { id: '', name: 'empty id' }] } }),
  });
  const body = await res.json();
  const db = JSON.parse(fs.readFileSync(path.join(DIR, '.office_sync_db.json'), 'utf8'));
  console.log(JSON.stringify({
    status: res.status,
    rejected: body.rejected,
    reasons: body.rejectedReasons,
    storedClients: (db.clients || []).map((c) => c.id),
    badRowStored: (db.clients || []).some((c) => !c.id || String(c.id).trim() === ''),
  }, null, 2));
} finally { stop(); }
