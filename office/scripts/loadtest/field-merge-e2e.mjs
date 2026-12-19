/**
 * الدمج على مستوى الحقل من جهاز حقيقي على الشبكة (مش loopback):
 * جهازين عدّلوا حقلين مختلفين في نفس الجلسة → الاتنين بيتطبقوا،
 * وجهاز تالت يحاول نفس الحقل → تعارض على الحقل ده وحده وباقي الحقول سليمة.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const officeRoot = path.resolve(new URL('../..', import.meta.url).pathname);
const DATA_DIR = `/tmp/fieldmerge-e2e-${Date.now()}`;
fs.mkdirSync(DATA_DIR, { recursive: true });
const iso = (t) => new Date(t).toISOString();
const baseSession = {
  id: 's1', caseId: 'k1', case_id: 'k1', subject: 'موضوع أصلي', notes: 'ملاحظات أصلية', date: '2027-01-10',
  branchId: 'main', lawyerId: 'u_a', lawyer_id: 'u_a', lawyerName: 'محامي أ', created_by_uid: 'u_a', created_by: 'محامي أ', version: 1,
  updatedAt: Date.now() - 86400000, updated_at: iso(Date.now() - 86400000), created_at: iso(Date.now() - 86400000),
};
const seed = {
  users: [
    { uid: 'u_owner', email: 'owner@office.example', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] },
    { uid: 'u_a', email: 'a@office.example', username: 'a', displayName: 'محامي أ', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
  ],
  lawyerDevices: [{ deviceId: 'pc_local', uid: 'u_owner', role: 'general_manager', branchId: 'main', lawyerId: 'u_owner', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', isActive: true, status: 'active', pairedAt: iso(Date.now() - 8e7) }],
  clients: [{ id: 'c1', name: 'موكل', client_name: 'موكل', branchId: 'main', updatedAt: Date.now(), updated_at: iso(Date.now()), version: 1 }],
  cases: [{ id: 'k1', caseNo: '100', case_number: '100', no: '100', clientId: 'c1', branchId: 'main', lawyerId: 'u_a', assigned_to: 'u_a', updatedAt: Date.now(), updated_at: iso(Date.now()), version: 1 }],
  sessions: [baseSession], documents: [], notes: [], hearings: [], executions: [], archive: [], borrowings: [], audio_notes: [], reviewCases: [], financeTransactions: [],
  pendingApprovals: [], pendingConflicts: [], reviews: [], editBases: {}, auditLog: [], meshConfig: { officeId: 'legalai_master_office' }, officeId: 'legalai_master_office', tombstones: {}, deletedIds: {}, updated_at: iso(Date.now()),
};
fs.writeFileSync(path.join(DATA_DIR, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4811;
const BASE = `http://127.0.0.1:${PORT}`;
const lanIp = (() => { for (const l of Object.values(os.networkInterfaces())) for (const i of l || []) if (!i.internal && i.family === 'IPv4') return i.address; return '127.0.0.1'; })();
const LAN = `http://${lanIp}:${PORT}`;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DATA_DIR, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 140; i += 1) { try { const r = await fetch(`${BASE}/api/health`); if (r.ok) break; } catch {} await sleep(250); }
const secret = (() => { try { return fs.readFileSync(path.join(DATA_DIR, '.office_ui_secret'), 'utf8').trim(); } catch { return ''; } })();
const hdr = secret ? { 'x-legalai-office-ui': secret } : {};
const office = async (m, url, body) => {
  const r = await fetch(BASE + url, { method: m, headers: { 'content-type': 'application/json', ...hdr }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j };
};
const dev = async (m, url, deviceId, token, body) => {
  const r = await fetch(LAN + url, { method: m, headers: { 'content-type': 'application/json', 'x-legalai-device-id': deviceId, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j };
};
const pair = async (deviceId, uid) => {
  const code = (await office('POST', '/api/access/pairing-token', { uid })).body?.pairing?.code;
  const r = await dev('POST', '/api/access/pair-device', deviceId, '', { deviceId, code, deviceName: deviceId });
  return r.body?.deviceToken || '';
};
let failed = 0;
const check = (name, fn) => { try { const n = fn(); console.log(`PASS  ${name}${n ? ' — ' + n : ''}`); } catch (e) { failed += 1; console.log(`FAIL  ${name} — ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const readStore = () => JSON.parse(fs.readFileSync(path.join(DATA_DIR, '.office_sync_db.json'), 'utf8'));
const row = () => (readStore().sessions || []).find((s) => s.id === 's1') || {};

try {
  const tokenA = await pair('dev_a', 'u_a');
  const tokenB = await pair('dev_b', 'u_a');
  check('٠) جهازين اتربطوا وتوكنهم موقّع', () => {
    assert(tokenA.startsWith('lai1.') && tokenB.startsWith('lai1.'), 'توكن مش موقّع');
    return 'dev_a, dev_b';
  });

  const openItems = () => (readStore().reviews || []).filter((r) => r.collection === 'sessions' && r.id === 's1' && r.status === 'open');

  const pushA = await dev('POST', '/api/sync', 'dev_a', tokenA, { device_id: 'dev_a', sessions: [{ ...baseSession, subject: 'موضوع عدّله أ', version: 2, updatedAt: Date.now(), updated_at: iso(Date.now()), __base: baseSession }] });
  check('١) جهاز أ غيّر «الموضوع» → بيتسجل في القائمة ومش بيتطبق', () => {
    assert(pushA.status === 200, `status ${pushA.status}`);
    assert(String(row().subject) === 'موضوع أصلي', `المخزن اتغيّر: ${row().subject}`);
    const items = openItems();
    assert(items.length === 1, `عدد بنود الاعتماد: ${items.length}`);
    const fields = (items[0].candidates?.[0]?.fields || []).map((f) => f.field);
    assert(fields.includes('subject'), `حقول المرشح: ${JSON.stringify(fields)}`);
    return 'queued, office served its copy';
  });

  const pushB = await dev('POST', '/api/sync', 'dev_b', tokenB, { device_id: 'dev_b', sessions: [{ ...baseSession, notes: 'ملاحظات عدّلها ب', version: 2, updatedAt: Date.now(), updated_at: iso(Date.now()), __base: baseSession }] });
  check('٢) جهاز ب غيّر «الملاحظات» → مرشح تاني في نفس البند، وبرضه مفيش تطبيق', () => {
    assert(pushB.status === 200, `status ${pushB.status}`);
    const s = row();
    assert(String(s.notes) === 'ملاحظات أصلية', `الملاحظات اتطبقت: ${s.notes}`);
    assert(String(s.subject) === 'موضوع أصلي', `الموضوع اتغيّر: ${s.subject}`);
    const items = openItems();
    assert(items.length === 1, `بنود الاعتماد: ${items.length}`);
    assert((items[0].candidates || []).length === 2, `المرشحين: ${(items[0].candidates || []).length}`);
    return 'two candidates side by side';
  });

  const pushC = await dev('POST', '/api/sync', 'dev_b', tokenB, { device_id: 'dev_b', sessions: [{ ...baseSession, subject: 'موضوع عدّله ب', version: 2, updatedAt: Date.now(), updated_at: iso(Date.now()), __base: baseSession }] });
  check('٣) نفس الحقل من جهاز تاني → الحقل بيبان عند الاتنين والمكتب بيختار', () => {
    assert(pushC.status === 200, `status ${pushC.status}`);
    const items = openItems();
    assert(items.length === 1, `بنود الاعتماد: ${items.length}`);
    const withSubject = (items[0].candidates || []).filter((c) => (c.fields || []).some((f) => f.field === 'subject'));
    assert(withSubject.length >= 1, 'مفيش مرشح على الموضوع');
    assert(String(row().subject) === 'موضوع أصلي', `المكتب ما خدمش نسخته: ${row().subject}`);
    return `candidates=${(items[0].candidates || []).length}`;
  });

  const approve = await office('POST', '/api/sync/reviews/decide', { collection: 'sessions', id: 's1', approveDeviceId: 'dev_a' });
  check('٤) المكتب يعتمد مرشح أ → بيتطبق هو، والباقي مرفوض', () => {
    assert(approve.status === 200, `status ${approve.status} ${JSON.stringify(approve.body || {})}`);
    assert(approve.body?.status === 'approved', `القرار: ${approve.body?.status}`);
    const s = row();
    assert(String(s.subject) === 'موضوع عدّله أ', `المعتمد مش هو اللي اتطبق: ${s.subject}`);
    assert(String(s.notes) === 'ملاحظات أصلية', `حقل تاني اتغيّر: ${s.notes}`);
    return 'approved candidate applied alone';
  });

  const mine = await dev('GET', '/api/sync/my-reviews', 'dev_b', tokenB);
  check('٥) الجهاز ب يعرف إن بنده اتحسم → يمسح نسخته وياخد المعتمد', () => {
    assert(mine.status === 200, `status ${mine.status}`);
    const decided = Array.isArray(mine.body?.decided) ? mine.body.decided : [];
    assert(decided.includes('s1'), `المحسوم: ${JSON.stringify(decided)}`);
    return 'device learns the decision';
  });
} finally {
  try { child.kill('SIGKILL'); } catch {}
}
console.log(failed === 0 ? 'FIELD_MERGE_E2E_OK' : `FIELD_MERGE_E2E_FAILED ${failed}`);
process.exit(failed === 0 ? 0 : 1);
