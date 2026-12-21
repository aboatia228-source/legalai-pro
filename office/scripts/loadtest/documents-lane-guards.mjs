/**
 * مستندات المكتب: البايتات ملك المكتب (بتفضل بعد إعادة التشغيل)، والجهاز
 * ماياخدش مستند مش من حقه، والمستند المحذوف بايتاته بتتشال.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const officeRoot = path.resolve(new URL('../..', import.meta.url).pathname);
const DATA_DIR = `/tmp/docguards-${Date.now()}`;
fs.mkdirSync(DATA_DIR, { recursive: true });
const TRANSFER_ROOT = path.join(officeRoot, '.p2p_file_transfers');
const iso = (t) => new Date(t).toISOString();
const now = Date.now();
// ملفين أكبر من حد التسليم المباشر (8MB) عشان يمشوا على قناة البايتات.
fs.mkdirSync(path.join(TRANSFER_ROOT, 'exports'), { recursive: true });
const bigA = path.join(TRANSFER_ROOT, 'exports', 'doc-a.bin');
const bigB = path.join(TRANSFER_ROOT, 'exports', 'doc-b.bin');
if (!fs.existsSync(bigA)) fs.writeFileSync(bigA, Buffer.alloc(9 * 1024 * 1024, 7));
if (!fs.existsSync(bigB)) fs.writeFileSync(bigB, Buffer.alloc(9 * 1024 * 1024, 9));

const seed = {
  users: [
    { uid: 'u_gm', email: 'gm@office.example', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] },
    { uid: 'u_law', email: 'law@office.example', username: 'law', displayName: 'المحامي المساعد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
    { uid: 'u_law2', email: 'law2@office.example', username: 'law2', displayName: 'محامي تاني', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
  ],
  lawyerDevices: [{ deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', authToken: 'PCTOKEN', isActive: true, status: 'active', pairedAt: iso(now - 8e7) }],
  clients: [], cases: [
    { id: 'k1', caseNo: '1', branchId: 'main', assigned_to: 'u_law', lawyerId: 'u_law', updatedAt: now, updated_at: iso(now), version: 1 },
    { id: 'k2', caseNo: '2', branchId: 'main', assigned_to: 'u_law2', lawyerId: 'u_law2', updatedAt: now, updated_at: iso(now), version: 1 },
  ],
  sessions: [], notes: [], hearings: [], executions: [], archive: [], borrowings: [], audio_notes: [], reviewCases: [], financeTransactions: [],
  documents: [
    { id: 'doc_a', name: 'مستند محامي أ.pdf', file_name: 'doc-a.bin', file_path: bigA, caseId: 'k1', branchId: 'main', created_by_uid: 'u_law', mime_type: 'application/pdf', updatedAt: now, updated_at: iso(now), version: 1 },
    { id: 'doc_b', name: 'مستند محامي ب.pdf', file_name: 'doc-b.bin', file_path: bigB, caseId: 'k2', branchId: 'main', created_by_uid: 'u_law2', mime_type: 'application/pdf', updatedAt: now, updated_at: iso(now), version: 1 },
  ],
  pendingApprovals: [], pendingConflicts: [], reviews: [], editBases: {}, auditLog: [], meshConfig: { officeId: 'legalai_master_office' }, officeId: 'legalai_master_office', tombstones: {}, deletedIds: {}, updated_at: iso(now),
};
fs.writeFileSync(path.join(DATA_DIR, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4841;
const BASE = `http://127.0.0.1:${PORT}`;
const lanIp = (() => { for (const l of Object.values(os.networkInterfaces())) for (const i of l || []) if (!i.internal && i.family === 'IPv4') return i.address; return '127.0.0.1'; })();
const LAN = `http://${lanIp}:${PORT}`;
let child = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function start() {
  child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DATA_DIR, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
  for (let i = 0; i < 160; i += 1) { try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {} await sleep(250); }
  throw new Error('server did not start');
}
const stop = () => { try { child.kill('SIGKILL'); } catch {} };
let secret = '';
const office = async (m, url, body) => {
  const r = await fetch(BASE + url, { method: m, headers: { 'content-type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) }, body: body ? JSON.stringify(body) : undefined });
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
  return (await dev('POST', '/api/access/pair-device', deviceId, '', { deviceId, code, deviceName: deviceId })).body?.deviceToken || '';
};
const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const want = (n) => !onlyArg || String(onlyArg.slice(7)).split(',').includes(String(n));
let failed = 0;
const check = (name, fn) => { try { const n = fn(); console.log(`PASS  ${name}${n ? ' — ' + n : ''}`); } catch (e) { failed += 1; console.log(`FAIL  ${name} — ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };

try {
  await start();
  secret = fs.readFileSync(path.join(DATA_DIR, '.office_ui_secret'), 'utf8').trim();
  const tokenLaw = await pair('phone_law', 'u_law');
  const pull = await dev('GET', '/api/sync', 'phone_law', tokenLaw);
  const docs = (pull.body?.documents || []);
  const mine = docs.find((d) => d.id === 'doc_a');
  const others = docs.find((d) => d.id === 'doc_b');
  if (want('١')) check('١) سحب المستندات بيرجّع صفوف بمرجع نقل للبايتات', () => {
    assert(mine && mine.file_transfer_id, `مرجع النقل ناقص: ${JSON.stringify(mine).slice(0, 160)}`);
    return `transfer=${String(mine.file_transfer_id).slice(0, 8)}…`;
  });

  const own = await fetch(`${LAN}/api/mesh/files/${mine.file_transfer_id}/0`, { headers: { 'x-legalai-device-id': 'phone_law', authorization: `Bearer ${tokenLaw}` } });
  if (want('٢')) check('٢) المحامي بيحمّل مستنده هو', () => {
    assert(own.status === 200, `status ${own.status}`);
    return '200';
  });

  if (others?.file_transfer_id) {
    const denied = await fetch(`${LAN}/api/mesh/files/${others.file_transfer_id}/0`, { headers: { 'x-legalai-device-id': 'phone_law', authorization: `Bearer ${tokenLaw}` } });
    const body = await denied.json().catch(() => ({}));
    if (want('٣')) check('٣) المحامي مرفوض بالاسم لمستند مش من حقه', () => {
      assert(denied.status === 403 && body?.error === 'DOCUMENT_NOT_YOURS', `status ${denied.status} ${JSON.stringify(body).slice(0, 120)}`);
      return body.error;
    });
  } else {
    if (want('٣')) check('٣) المحامي مرفوض بالاسم لمستند مش من حقه', () => { throw new Error('صف المستند التاني مش ظاهر للسحب'); });
  }

  // إعادة تشغيل المكتب: البايتات لازم تفضل ملك المكتب.
  stop();
  await sleep(800);
  await start();
  const again = await fetch(`${LAN}/api/mesh/files/${mine.file_transfer_id}/0`, { headers: { 'x-legalai-device-id': 'phone_law', authorization: `Bearer ${tokenLaw}` } });
  if (want('٤')) check('٤) بعد إعادة تشغيل المكتب: نفس الملف بيتحمّل تاني', () => {
    assert(again.status === 200, `status ${again.status}`);
    return '200 after restart';
  });

  // حذف المستند من المكتب: البايتات تتشال والتحميل يترفض.
  const before = fs.existsSync(bigA);
  const store = JSON.parse(fs.readFileSync(path.join(DATA_DIR, '.office_sync_db.json'), 'utf8'));
  store.documents = store.documents.map((d) => d.id === 'doc_a' ? { ...d, isDeleted: true, is_deleted: true, deletedAt: iso(now) } : d);
  store.tombstones = { ...(store.tombstones || {}), doc_a: { deletedAt: iso(now) } };
  fs.writeFileSync(path.join(DATA_DIR, '.office_sync_db.json'), JSON.stringify(store, null, 2));
  stop();
  await sleep(800);
  await start();
  const afterDelete = await fetch(`${LAN}/api/mesh/files/${mine.file_transfer_id}/0`, { headers: { 'x-legalai-device-id': 'phone_law', authorization: `Bearer ${tokenLaw}` } });
  const afterBody = await afterDelete.json().catch(() => ({}));
  if (want('٥')) check('٥) المستند المحذوف: التحميل مرفوض وبايتاته اتشالت', () => {
    assert(afterDelete.status === 410 || afterDelete.status === 404, `status ${afterDelete.status} ${JSON.stringify(afterBody).slice(0, 120)}`);
    assert(!fs.existsSync(bigA), 'الملف لسه على القرص');
    return `${afterDelete.status} ${afterBody?.error || ''}`;
  });
} finally {
  stop();
}
console.log(failed === 0 ? 'DOCUMENT_LANE_GUARDS_OK' : `DOCUMENT_LANE_GUARDS_FAILED ${failed}`);
process.exit(failed === 0 ? 0 : 1);
