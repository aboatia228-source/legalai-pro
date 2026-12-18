// التسلسل اللي عمله بالظبط: ربط، تعطيل الحساب، إعادة تفعيل أو حذف، رمز جديد،
// ربط تاني — والجهاز لازم يشتغل. والجار: جهاز مفصول عمدًا ما يرجعش من غير رمز.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.PROOF_PORT || 3113);
const DIR = '/tmp/pairingRecoveryProof';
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
const call = async (method, p, body, headers) => {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(headers || {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const deviceHeaders = (id, token) => ({ 'x-legalai-device-id': id, 'x-device-id': id, ...(token ? { Authorization: `Bearer ${token}` } : {}) });

let up = false;
for (let i = 0; i < 60; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) { up = true; break; } } catch {} await sleep(300); }
check('the office starts', up);
if (!up) { try { process.kill(-child.pid, 'SIGKILL'); } catch {} process.exit(1); }

// 1) حساب + أول ربط
const created = await call('POST', '/api/access/users', { displayName: 'محامي مساعد', role: 'assistant_lawyer', email: 'a@office' });
const uid = created.body?.user?.uid;
check('an account is created', Boolean(uid), created.body);
const issue = async (uidToUse) => (await call('POST', '/api/access/pairing-token', uidToUse ? { uid: uidToUse } : {})).body?.pairing?.code || (await call('POST', '/api/access/pairing-token', uidToUse ? { uid: uidToUse } : {})).body?.code;
let code = await issue(uid);
check('a pairing code is issued', Boolean(code), code);
const first = await call('POST', '/api/access/pair-device', { deviceId: 'dev-phone', code, deviceName: 'تليفونه' });
let token = first.body?.deviceToken;
check('the device pairs', first.status === 200 && Boolean(token), first.body?.error || first.status);
const who1 = await call('GET', '/api/access/whoami', null, deviceHeaders('dev-phone', token));
check('and is recognised', who1.body?.authenticated === true && who1.body?.revoked === false, who1.body);

// 1ب) لستة الأجهزة اللي الشاشة بتقراها: لازم تشوف الجهاز المربوط
const listed = await call('GET', '/api/mesh/devices', null, deviceHeaders('dev-phone', token));
const listedDevices = Array.isArray(listed.body?.devices) ? listed.body.devices : [];
const mine = listedDevices.find((d) => d && d.deviceId === 'dev-phone');
check('the devices list the screen reads shows the paired device', Boolean(mine), listedDevices.map((d) => d?.deviceId));
check('with its account and role', String(mine?.role || '') === 'assistant_lawyer' && Boolean(mine?.uid), mine && { role: mine.role, uid: mine.uid });
check('and a last-sync field that exists even before the first sync', 'lastSyncAt' in (mine || {}), mine?.lastSyncAt ?? null);

// 2) تعطيل الحساب
const disabled = await call('POST', '/api/access/users', { uid, disabled: true });
check('the account can be disabled', disabled.status === 200 && disabled.body?.user?.disabled === true, disabled.body?.user?.disabled);
const who2 = await call('GET', '/api/access/whoami', null, deviceHeaders('dev-phone', token));
check('the device reads as stopped because the account is stopped', who2.body?.authenticated === false && who2.body?.disabled === true, who2.body);

// 3) رمز جديد لوحده (من غير إعادة تفعيل يدوي) — لازم يرجّع الجهاز شغال
code = await issue(uid);
const second = await call('POST', '/api/access/pair-device', { deviceId: 'dev-phone', code, deviceName: 'تليفونه' });
token = second.body?.deviceToken;
check('re-pairing with a fresh code succeeds', second.status === 200 && Boolean(token), second.body?.error || second.status);
check('and the pairing re-enabled the stopped account it was issued for', second.body?.reenabled === true || second.body?.profile?.disabled === false, second.body);
const who3 = await call('GET', '/api/access/whoami', null, deviceHeaders('dev-phone', token));
check('the re-paired device is recognised again', who3.body?.authenticated === true && who3.body?.revoked === false, who3.body);
const sync3 = await call('POST', '/api/sync', { clients: [{ id: 'c1', name: 'موكل', updated_at: new Date().toISOString() }] }, deviceHeaders('dev-phone', token));
check('and it can sync', sync3.status === 200, sync3.status);

// 4) الجار: جهاز مفصول عمدًا ما يرجعش من غير رمز جديد
await call('DELETE', '/api/access/devices/dev-phone');
// 4ب) المكتب بيشوف اللستة كاملة، والجهاز المفصول ما يفضلش فيها نشط
const officeView = await call('GET', '/api/mesh/devices', null, {});
const stillListed = (Array.isArray(officeView.body?.devices) ? officeView.body.devices : []).filter(
  (d) => d && d.deviceId === 'dev-phone' && d.isActive !== false && d.status !== 'revoked'
);
check('a revoked device leaves the office active list', officeView.status === 200 && stillListed.length === 0, { status: officeView.status, stillListed: stillListed.length });
const who4 = await call('GET', '/api/access/whoami', null, deviceHeaders('dev-phone', token));
check('a deliberately disconnected device stays out', who4.body?.authenticated === false || who4.body?.revoked === true, who4.body);
const sync4 = await call('POST', '/api/sync', { clients: [] }, deviceHeaders('dev-phone', token));
check('and its old token cannot sync', sync4.status === 401 || sync4.status === 403, sync4.status);
console.log('  disconnect status:', sync4.status, JSON.stringify(sync4.body?.error || ''));

// 5) حذف الحساب ثم رمز جديد: جهاز جديد بحساب جديد، ويشتغل
await call('POST', '/api/access/users', { displayName: 'محامي تاني', role: 'assistant_lawyer', email: 'b@office' });
const issue2 = await call('POST', '/api/access/pairing-token', {});
const code2 = issue2.body?.code || issue2.body?.pairing?.code;
const third = await call('POST', '/api/access/pair-device', { deviceId: 'dev-phone', code: code2, deviceName: 'تليفونه' });
const token3 = third.body?.deviceToken;
check('a fresh code after a disconnect pairs the device again', third.status === 200 && Boolean(token3), third.body?.error || third.status);
const who5 = await call('GET', '/api/access/whoami', null, deviceHeaders('dev-phone', token3));
check('and it is recognised', who5.body?.authenticated === true && who5.body?.revoked === false, who5.body);

try { process.kill(-child.pid, 'SIGKILL'); } catch {}
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
