/**
 * الدور من سجلات المكتب، مش من التوكن.
 *
 * جهاز اتربط والمكتب حاطه «مدير عام» (فالتوكن بيقول مدير عام)، وبعدها المكتب
 * غيّر دور صاحبه لمحامي مساعد. الجهاز يرفع موكل بتوكنه القديم: لازم يترفض
 * بالاسم، وصفّه عند المكتب يفضل «محامي مساعد» — التوكن مابيغيّرش سجلات المكتب.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const officeRoot = path.resolve(new URL('../..', import.meta.url).pathname);
const DATA_DIR = `/tmp/roleclaim-${Date.now()}`;
fs.mkdirSync(DATA_DIR, { recursive: true });
const now = Date.now();
const iso = (t) => new Date(t).toISOString();
const seed = {
  users: [
    { uid: 'u_owner', email: 'owner@office.example', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] },
    { uid: 'u_claim', email: 'claim@office.example', username: 'claim', displayName: 'صاحب الجهاز', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: [] },
    { uid: 'u_law_ok', email: 'lawok@office.example', username: 'lawok', displayName: 'محامي سليم', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
  ],
  lawyerDevices: [{ deviceId: 'pc_local', uid: 'u_owner', role: 'general_manager', branchId: 'main', lawyerId: 'u_owner', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', isActive: true, status: 'active', pairedAt: iso(now - 86400000) }],
  clients: [], cases: [], sessions: [], documents: [], notes: [], hearings: [], executions: [], archive: [], borrowings: [], audio_notes: [], reviewCases: [], financeTransactions: [],
  pendingApprovals: [], pendingConflicts: [], auditLog: [], meshConfig: { officeId: 'legalai_master_office', officeName: 'المكتب القانوني الرئيسي' }, officeId: 'legalai_master_office', tombstones: {}, deletedIds: {}, updated_at: iso(now),
};
fs.writeFileSync(path.join(DATA_DIR, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4733;
const BASE = `http://127.0.0.1:${PORT}`;
const LAN = `http://${process.env.LEGALAI_TEST_LAN_IP || '127.0.0.1'}:${PORT}`;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DATA_DIR, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`${BASE}/api/health`); if (r.ok) break; } catch {} await sleep(250); }
const secret = (() => { try { return fs.readFileSync(path.join(DATA_DIR, '.office_ui_secret'), 'utf8').trim(); } catch { return ''; } })();
const office = async (method, url, body) => {
  const res = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await res.json(); } catch {}
  return { status: res.status, body: j };
};
const devReq = async (method, url, deviceId, token, body) => {
  const res = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', 'x-legalai-device-id': deviceId, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await res.json(); } catch {}
  return { status: res.status, body: j };
};
let failed = 0;
const check = (name, fn) => { try { const note = fn(); console.log(`PASS  ${name}${note ? ' — ' + note : ''}`); } catch (e) { failed += 1; console.log(`FAIL  ${name} — ${e.message}`); } };
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

try {
  // ١) ربط جهاز بصاحب دور «مدير عام» — التوكن بيتولد وفيه الدور ده.
  const codeRes = await office('POST', '/api/access/pairing-token', { uid: 'u_claim' });
  const code = codeRes.body?.pairing?.code;
  const paired = await devReq('POST', '/api/access/pair-device', 'dev_claim', '', { deviceId: 'dev_claim', code, deviceName: 'جهاز صاحب الدور' });
  const token = paired.body?.deviceToken || '';
  check('١) الجهاز اتربط والتوكن صادر من المكتب', () => {
    assert(paired.status === 200 && token.startsWith('lai1.'), `pair ${paired.status} ${JSON.stringify(paired.body).slice(0, 160)}`);
    return `role=${paired.body?.profile?.role}`;
  });

  // ٢) المكتب غيّر دور صاحبه لمحامي مساعد (التوكن لسه بيقول مدير عام).
  const changed = await office('POST', '/api/access/users', { uid: 'u_claim', username: 'claim', displayName: 'صاحب الجهاز', role: 'assistant_lawyer' });
  check('٢) المكتب غيّر الدور في سجلاته', () => {
    assert(changed.status === 200, `users ${changed.status} ${JSON.stringify(changed.body).slice(0, 160)}`);
    return `status ${changed.status}`;
  });

  // ٣) الجهاز يرفع موكل بتوكنه القديم: لازم يترفض بالاسم.
  const push = await devReq('POST', '/api/sync', 'dev_claim', token, {
    device_id: 'dev_claim',
    clients: [{ id: 'c_claim_1', name: 'موكل بالتوكن', client_name: 'موكل بالتوكن', branchId: 'main', updatedAt: Date.now(), updated_at: iso(Date.now()), created_at: iso(Date.now()), version: 1 }],
  });
  check('٣) موكل من جهاز دوره عند المكتب محامي مساعد → مرفوض بالاسم', () => {
    const rejected = JSON.stringify(push.body || {});
    const refused = /ROLE_MISMATCH|TOKEN_CHANNEL_MISMATCH|CLIENT_MANAGER_ONLY/.test(rejected);
    assert(refused, `الموكل ما اترفضش: ${push.status} ${rejected.slice(0, 240)}`);
    return String(push.body?.error || 'CLIENT_MANAGER_ONLY');
  });

  // ٤) سجلات المكتب ما اتغيّرتش بالتوكن: الجهاز لسه محامي مساعد.
  const onDisk = JSON.parse(fs.readFileSync(path.join(DATA_DIR, '.office_sync_db.json'), 'utf8'));
  check('٤) سجلات المكتب على القرص: الحساب والجهاز «محامي مساعد» — التوكن مابيغيّرش السجلات', () => {
    const user = (onDisk.users || []).find((u) => String(u.uid) === 'u_claim');
    const device = (onDisk.lawyerDevices || []).find((d) => String(d.deviceId) === 'dev_claim');
    assert(user && String(user.role) === 'assistant_lawyer', `دور الحساب اتغيّر: ${user && user.role}`);
    assert(device && String(device.role) === 'assistant_lawyer', `دور الجهاز اتغيّر: ${device && device.role}`);
    return 'account+device = assistant_lawyer';
  });

  // ٥) الجهاز اللي بيقول دوره الصح بيتقبل.
  const codeOk = await office('POST', '/api/access/pairing-token', { uid: 'u_law_ok' });
  const pairedOk = await devReq('POST', '/api/access/pair-device', 'dev_ok', '', { deviceId: 'dev_ok', code: codeOk.body?.pairing?.code, deviceName: 'جهاز محامي' });
  const okToken = pairedOk.body?.deviceToken || '';
  const okPush = await devReq('POST', '/api/sync', 'dev_ok', okToken, {
    device_id: 'dev_ok',
    sessions: [{ id: 's_ok_1', caseId: 'k1', case_id: 'k1', date: '2027-05-05', session_date: '2027-05-05', branchId: 'main', updatedAt: Date.now(), updated_at: iso(Date.now()), created_at: iso(Date.now()), version: 1 }],
  });
  check('٥) جهاز بيقول دوره الصح (محامي مساعد) — جلسته بتتقبل', () => {
    assert(okPush.status === 200, `رفض جهاز دوره صح: ${okPush.status} ${JSON.stringify(okPush.body).slice(0, 200)}`);
    return `applied=${okPush.body?.applied}`;
  });
} finally {
  try { child.kill('SIGKILL'); } catch {}
}
console.log(failed === 0 ? 'ROLE_CLAIM_IGNORED_OK' : `ROLE_CLAIM_IGNORED_FAILED ${failed}`);
process.exit(failed === 0 ? 0 : 1);
