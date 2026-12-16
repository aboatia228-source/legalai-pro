// إثبات إن المكتب كيان ثابت: بيشتغل من غير أي حساب ولا كاش، وفصل جهاز ما بيوقفوش،
// وحذف حسابات المدير العام شغال، والمالية بتوصل تليفون من مخزن بدأ فاضي.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.PROOF_PORT || 3112);
const DIR = '/tmp/officeAuthorityProof';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
fs.writeFileSync(path.join(DIR, '.office_sync_db.json'), JSON.stringify({}));

const base = `http://127.0.0.1:${PORT}`;
const child = spawn('npx', ['tsx', 'server.ts'], {
  cwd: process.cwd(), detached: true,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DIR, NODE_ENV: 'production', LEGALAI_APP_VERSION: '1.2.20' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (n, ok, d) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };
const get = async (p, headers) => { const r = await fetch(base + p, { headers }); return { status: r.status, body: await r.json().catch(() => null) }; };
const post = async (p, body, headers) => { const r = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(headers || {}) }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const del = async (p, headers) => { const r = await fetch(base + p, { method: 'DELETE', headers }); return { status: r.status, body: await r.json().catch(() => null) }; };

let up = false;
for (let i = 0; i < 60; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) { up = true; break; } } catch {} await sleep(300); }
check('the office starts', up);
if (!up) { try { process.kill(-child.pid, 'SIGKILL'); } catch {} process.exit(1); }

// 1) من غير أي حساب ومن غير أي كاش: المكتب بيتكلم باسم نفسه
const health = await get('/api/health');
check('the office states its version', /^\d+\.\d+\.\d+/.test(String(health.body?.hub?.version || '')), health.body?.hub);
const who0 = await get('/api/access/whoami');
check('with no accounts at all, the office is still the authority', who0.body?.authenticated === true && who0.body?.source === 'office', who0.body);
check('and it is not a user row', who0.body?.role === 'general_manager' && who0.body?.uid === 'office', who0.body);

const stamp = new Date().toISOString();
const push = await post('/api/sync', {
  clients: Array.from({ length: 53 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i}`, updated_at: stamp, updatedAt: stamp })),
  cases: Array.from({ length: 24 }, (_, i) => ({ id: `k${i}`, title: `قضية ${i}`, updated_at: stamp, updatedAt: stamp })),
  sessions: Array.from({ length: 43 }, (_, i) => ({ id: `s${i}`, title: `جلسة ${i}`, updated_at: stamp, updatedAt: stamp })),
  financeTransactions: [
    ...Array.from({ length: 11 }, (_, i) => ({ id: `r${i}`, type: 'income', amount: i === 0 ? 19000 : 6000, updated_at: stamp, updatedAt: stamp })),
    ...Array.from({ length: 2 }, (_, i) => ({ id: `p${i}`, type: 'expense', amount: i === 0 ? 3500 : 2000, updated_at: stamp, updatedAt: stamp })),
  ],
  updated_at: stamp,
});
check('the office accepts its own data with no account', push.status === 200, push.status);
const pull0 = await get('/api/sync');
check('and reads it back', pull0.body?.counts?.clients === 53 && pull0.body?.counts?.cases === 24, pull0.body?.counts);

// 2) فصل جهاز ما بيوقفش المكتب
const made = await post('/api/mesh/devices', { lawyerName: 'محامي', deviceName: 'تليفون', deviceId: 'dev-1' });
check('a device can be added', made.status === 200 && Boolean(made.body?.auth_token || made.body?.device?.authToken), made.status);
const token = made.body?.auth_token || made.body?.device?.authToken;
const unpaired = await del('/api/access/devices/dev-1');
check('the device can be disconnected', unpaired.status === 200, unpaired.body);
const who1 = await get('/api/access/whoami');
check('the office is still up after a device removal', who1.body?.authenticated === true && who1.body?.source === 'office', who1.body);
const pull1 = await get('/api/sync');
check('and still serves its data', pull1.body?.counts?.clients === 53, pull1.body?.counts?.clients);

// 3) حسابين مدير عام: حذف واحد ثم التاني، والمكتب شغال
const gm1 = await post('/api/access/users', { displayName: 'مدير أول', role: 'general_manager', email: 'gm1@office' });
const gm2 = await post('/api/access/users', { displayName: 'مدير تاني', role: 'general_manager', email: 'gm2@office' });
check('two general managers can be created', gm1.status === 200 && gm2.status === 200, [gm1.status, gm2.status]);
const d1 = await del(`/api/access/users/${gm1.body?.user?.uid}`);
check('the first can be deleted', d1.status === 200, d1.body);
const d2 = await del(`/api/access/users/${gm2.body?.user?.uid}`);
check('and the second can be deleted too — no last-manager trap', d2.status === 200, d2.body);
const who2 = await get('/api/access/whoami');
check('the office survives with zero accounts', who2.body?.authenticated === true && who2.body?.source === 'office', who2.body);
const pull2 = await get('/api/sync');
check('and still serves the 53 clients', pull2.body?.counts?.clients === 53, pull2.body?.counts?.clients);

// 4) المالية من مخزن بدأ فاضي.
// ملاحظة أمينة: أي اتصال من جهاز المكتب نفسه بيبقى «المكتب» حتى لو معاه توكن جهاز
// (ده تعريف السلطة المحلية في الكود). فالسطر ده بيثبت مسار المكتب كامل، وبوابة
// الجهاز البعيد متثبتة على مستوى القاعدة في finance-visibility.test.mts.
const gm3 = await post('/api/access/users', { displayName: 'مدير عام', role: 'general_manager', email: 'gm3@office', deviceId: 'dev-gm' });
const madeGm = await post('/api/mesh/devices', { lawyerName: 'المدير العام', deviceName: 'تليفونه', deviceId: 'dev-gm', lawyerId: gm3.body?.user?.uid });
const gmToken = madeGm.body?.auth_token || madeGm.body?.device?.authToken;
const phone = await get('/api/sync', { Authorization: `Bearer ${gmToken}`, 'x-legalai-device-id': 'dev-gm' });
const rows = Array.isArray(phone.body?.financeTransactions) ? phone.body.financeTransactions : null;
check('the pull carries finance from a store that started empty', rows?.length === 13, rows?.length);
const inc = (rows || []).filter((r) => r.type === 'income');
const exp = (rows || []).filter((r) => r.type === 'expense');
check('11 receipts / 2 payments', inc.length === 11 && exp.length === 2, [inc.length, exp.length]);
check('79,000 / 5,500 / net 73,500',
  inc.reduce((t, r) => t + Number(r.amount || 0), 0) === 79000 &&
  exp.reduce((t, r) => t + Number(r.amount || 0), 0) === 5500, [inc.reduce((t, r) => t + Number(r.amount || 0), 0), exp.reduce((t, r) => t + Number(r.amount || 0), 0)]);
check('and the response says finance was included', phone.body?.financeStatus?.included === true, phone.body?.financeStatus);

// 5) جهاز معاه توكن بيفضل جهاز حتى لو الطلب جاي من نفس الجهاز: بعد حذف حسابه بيترفض
await del(`/api/access/users/${gm3.body?.user?.uid}`);
const afterDelete = await get('/api/sync', { Authorization: `Bearer ${gmToken}`, 'x-legalai-device-id': 'dev-gm' });
check('a device whose account was deleted is refused, not served', afterDelete.status === 401 || afterDelete.status === 403, afterDelete.status);
const officeStill = await get('/api/sync');
check('and the office itself still syncs with no token at all', officeStill.status === 200 && officeStill.body?.counts?.clients === 53, officeStill.body?.counts?.clients);

// 6) المكتب الرئيسي فوق الحسابات: يغيّر الصلاحيات، يوقف، يرجّع، ويحذف
const asst = await post('/api/access/users', { displayName: 'محامي مساعد', role: 'assistant_lawyer', email: 'as@office' });
const asstUid = asst.body?.user?.uid;
const perms = await fetch(`${base}/api/access/users/${asstUid}/modules`, {
  method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modules: ['clients', 'cases'] }),
});
check('the office changes any account permissions', perms.status === 200, perms.status);
const off = await post('/api/access/users', { uid: asstUid, disabled: true });
check('the office disables an account', off.status === 200 && off.body?.user?.disabled === true, off.body?.user?.disabled);
const on = await post('/api/access/users', { uid: asstUid, disabled: false });
check('the office re-enables it', on.status === 200 && on.body?.user?.disabled === false, on.body?.user?.disabled);
const rm = await del(`/api/access/users/${asstUid}`);
check('the office deletes it', rm.status === 200, rm.body);
const who6 = await get('/api/access/whoami');
check('and the office is untouched by all of it', who6.body?.source === 'office' && who6.body?.authenticated === true, who6.body);

// 7) منفذ واحد للربط: الشاشة بتقرا نفس الرقم اللي السيرفر بيسمع عليه
const conn = (await get('/api/health')).body?.connection;
check('health states the real hub port', Number(conn?.hubPort) === PORT, conn);
check('the QR url carries that same port', String(conn?.hubUrl || '').endsWith(`:${PORT}`), conn?.hubUrl);
const newPort = await post('/api/mesh/hub-port', { port: 3222 });
check('the hub port can be saved', newPort.status === 200 && newPort.body?.port === 3222, newPort.body);
check('and it says a restart is needed instead of pretending', newPort.body?.restartRequired === true, newPort.body);
const badPort = await post('/api/mesh/hub-port', { port: 80 });
check('an invalid port is refused', badPort.status === 400, badPort.status);
const stillPort = (await get('/api/health')).body?.connection?.hubPort;
check('and the running hub is untouched until restart', Number(stillPort) === PORT, stillPort);

try { process.kill(-child.pid, 'SIGKILL'); } catch {}

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
