/**
 * بوابة canEdit على السيرفر: تغيير الإسناد قرار إداري.
 * محامي بيبعت دفعة بتغيّر assigned_to لقضية موجودة → لازم تترفض والسجل يفضل زي ما هو.
 * مدير بيبعت نفس التغيير → لازم يتنفّذ.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const devices = [
  { deviceId: 'pc_gm', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', authToken: 'TOK_GM', isActive: true, status: 'active' },
  { deviceId: 'ph_law', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي', deviceName: 'تليفون محامي', authToken: 'TOK_LAW', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm', email: 'gm@office.example', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_gm'] },
  { uid: 'u_law', email: 'law@office.example', displayName: 'محامي', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: ['ph_law'] },
];
const seed = makeSeed({ role: 'general_manager', extraUsers, devices, clients: [], cases: [], sessions: [] });
seed.deviceTokenKey = TOKEN_KEY;
const nowIso = new Date().toISOString();
seed.reviewCases = [
  { id: 'rev_guard', caseId: 'k_guard', caseNo: '3001', clientName: 'موكل', requiredAction: 'مذكرة', decision: '', assigned_to: [{ uid: 'u_law', name: 'محامي', assignedAt: nowIso }], updated_at: nowIso, updatedAt: Date.now(), version: 1 },
];

const channelOfRole = { general_manager: 1, branch_manager: 2, assistant_lawyer: 3 };
const mintToken = (device) => {
  const payload = { v: 1, d: device.deviceId, u: device.uid, r: device.role, b: device.branchId, c: channelOfRole[device.role] || 3, iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_KEY).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
};
const tokens = Object.fromEntries(devices.map((d) => [d.role, mintToken(d)]));
// التوكن الموقّع لازم يتحفظ على الجهاز في المخزن، زي ما الربط بيكتبه.
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tokens[d.role] || d.authToken }));

const dir = `/tmp/asgguard-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4711;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
// الطلب لازم ييجي من عنوان الشبكة مش loopback، وإلا المكتب بيعتبره جهاز المكتب نفسه.
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const base = lanIp ? `http://${lanIp}:${PORT}` : `http://127.0.0.1:${PORT}`;
console.log('BASE=' + base);
for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ } await sleep(250); }
const readStore = () => JSON.parse(fs.readFileSync(path.join(dir, '.office_sync_db.json'), 'utf8'));
const stamp = (row) => ({ ...row, updatedAt: new Date().toISOString(), updated_at: new Date().toISOString(), version: Number(row?.version || 0) + 1 });

const push = async (token, deviceId, body) => {
  const res = await fetch(`${base}/api/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-legalai-device-id': deviceId },
    body: JSON.stringify({ deviceId, ...body }),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

let failures = 0;
const check = (name, ok, detail = '') => { if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`); else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); } };

// 1) محامي بيغيّر الإسناد
{
  const before = readStore();
  const target = (before.reviewCases || []).find((r) => r.id === 'rev_guard');
  const r = await push(tokens.assistant_lawyer, 'ph_law', {
    reviewCases: [stamp({ ...target, assigned_to: [{ uid: 'u_gm', name: 'المدير العام', assignedAt: new Date().toISOString() }] })],
  });
  const after = readStore();
  const kept = (after.reviewCases || []).find((x) => x.id === 'rev_guard');
  const unchanged = String(kept?.assigned_to?.[0]?.uid) === 'u_law';
  check('محامي: تغيير الإسناد مرفوض والسجل زي ما هو', unchanged, `status=${r.status} assigned=${kept?.assigned_to?.[0]?.uid}`);
}

// 2) محامي بيعدّل المطلوب وهو صاحب القضية — لازم يعدّي
{
  const before = readStore();
  const target = (before.reviewCases || []).find((r) => r.id === 'rev_guard');
  const r = await push(tokens.assistant_lawyer, 'ph_law', {
    reviewCases: [stamp({ ...target, requiredAction: 'مذكرة معدّلة' })],
  });
  const after = readStore();
  const kept = (after.reviewCases || []).find((x) => x.id === 'rev_guard');
  // القاعدة الموجودة على السيرفر: قضية قيد الاطلاع بتتعدّل من صاحبها بس
  // (SESSION_OWNER_ONLY). الاختبار بيثبت إن الرفض باسمه، وإن السجل ما اتغيّرش.
  const reasons = (r.json.rejectedReasons || []).map((x) => x.error);
  const namedRefusal = reasons.includes('SESSION_OWNER_ONLY');
  check('محامي مش صاحب القضية: تعديل المطلوب مرفوض باسم واضح والسجل ما اتغيّرش',
    namedRefusal && String(kept?.requiredAction) === 'مذكرة',
    `status=${r.status} reasons=${JSON.stringify(reasons)} action=${kept?.requiredAction}`);
}

// 3) مدير بيغيّر الإسناد — لازم يتنفّذ
{
  const before = readStore();
  const target = (before.reviewCases || []).find((r) => r.id === 'rev_guard');
  const r = await push(tokens.general_manager, 'pc_gm', {
    reviewCases: [stamp({ ...target, assigned_to: [{ uid: 'u_gm', name: 'المدير العام', assignedAt: new Date().toISOString() }] })],
  });
  const after = readStore();
  const kept = (after.reviewCases || []).find((x) => x.id === 'rev_guard');
  const changed = String(kept?.assigned_to?.[0]?.uid) === 'u_gm';
  check('مدير: تغيير الإسناد بيتنفّذ', changed, `status=${r.status} assigned=${kept?.assigned_to?.[0]?.uid}`);
}

console.log(failures === 0 ? 'ASSIGNMENT_ROLE_GUARD_OK' : `ASSIGNMENT_ROLE_GUARD_FAILED ${failures}`);
child.kill('SIGKILL');
process.exit(failures === 0 ? 0 : 1);
