// إثبات على hub حقيقي: مكتب عنده ١١ سند قبض و٢ سند صرف، وتليفون مدير عام
// ما شافهمش قبل كده، بيعمل سحب تغييرات — لازم يستلم الـ١٣ بالاتجاه وال totals.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.PROOF_PORT || 3111);
const DIR = '/tmp/financeDeltaProof';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });

const stamp = '2026-12-01T09:00:00.000Z';
const income = Array.from({ length: 11 }, (_, i) => ({
  id: `rec${i + 1}`, type: 'income', category: 'أتعاب محصلة',
  amount: i === 0 ? 19000 : 6000, description: `سند قبض ${i + 1}`,
  updated_at: stamp, updatedAt: stamp, isDeleted: false,
}));
const expense = Array.from({ length: 2 }, (_, i) => ({
  id: `pay${i + 1}`, type: 'expense', category: 'مصروفات مكتب عمومية',
  amount: i === 0 ? 3500 : 2000, description: `سند صرف ${i + 1}`,
  updated_at: stamp, updatedAt: stamp, isDeleted: false,
}));

const store = {
  users: [
    { uid: 'u-gm', id: 'u-gm', email: 'gm@office', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['dev-gm'] },
    { uid: 'u-as', id: 'u-as', email: 'as@office', displayName: 'محامي مساعد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: ['dev-as'] },
  ],
  lawyerDevices: [
    { deviceId: 'dev-gm', uid: 'u-gm', lawyerId: 'u-gm', lawyerName: 'المدير العام', authToken: 'tok-gm', sessionToken: 'tok-gm', status: 'active', isActive: true },
    { deviceId: 'dev-as', uid: 'u-as', lawyerId: 'u-as', lawyerName: 'محامي مساعد', authToken: 'tok-as', sessionToken: 'tok-as', status: 'active', isActive: true },
    { deviceId: 'dev-unbound', authToken: 'tok-un', sessionToken: 'tok-un', status: 'active', isActive: true },
  ],
  clients: [{ id: 'c1', name: 'موكل', updated_at: stamp, updatedAt: stamp }],
  cases: [{ id: 'k1', title: 'قضية', updated_at: stamp, updatedAt: stamp }],
  sessions: [],
  // المخزن بيبدأ من غير مالية: الـ١٣ لازم يدخلوا من دفع المكتب نفسه.
  financeTransactions: [],
  meshConfig: { meshIp: '100.64.0.1', port: 5050, bindMode: 'all', allowNewPairing: true, autoBackupHours: 6, officeName: 'مكتب' },
  updated_at: stamp,
};
fs.writeFileSync(path.join(DIR, '.office_sync_db.json'), JSON.stringify(store));

const lan = Object.values(os.networkInterfaces()).flat().find((n) => n && n.family === 'IPv4' && !n.internal)?.address || '127.0.0.1';
const child = spawn('npx', ['tsx', 'server.ts'], {
  cwd: process.cwd(), detached: true,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DIR, NODE_ENV: 'production', LEGALAI_APP_VERSION: '1.2.19' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let up = false;
for (let i = 0; i < 60; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`); if (r.ok) { up = true; break; } } catch {}
  await sleep(300);
}
let failures = 0;
const check = (n, ok, d) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };
check('the office is running', up);
if (!up) { try { process.kill(-child.pid, 'SIGKILL'); } catch {} process.exit(1); }

// المكتب بيدفع ماليته لمخزنه (زي ما الديسكتوب بيعمل من نفس الجهاز)
const push = await fetch(`http://127.0.0.1:${PORT}/api/sync`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ financeTransactions: [...income, ...expense], updated_at: stamp }),
});
check('the office push is accepted', push.status === 200, push.status);

const health = await (await fetch(`http://${lan}:${PORT}/api/health`)).json();
check('the office states its version', /^\d+\.\d+\.\d+/.test(String(health?.hub?.version || '')), health?.hub);

async function pull(token, deviceId, since) {
  const url = `http://${lan}:${PORT}/api/sync${since ? `?since=${encodeURIComponent(since)}` : ''}`;
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, 'x-legalai-device-id': deviceId, 'x-device-id': deviceId } });
  return { status: r.status, body: await r.json().catch(() => null) };
}

// ١) مدير عام مربوط، سحب تغييرات من نقطة قبل السجلات
const gm = await pull('tok-gm', 'dev-gm', '2026-11-01T00:00:00.000Z');
check('the general manager pull succeeds', gm.status === 200, gm.status);
const rows = Array.isArray(gm.body?.financeTransactions) ? gm.body.financeTransactions : null;
check('the delta response carries the finance key at all', rows !== null, Object.keys(gm.body || {}).slice(0, 8));
check('and all 13 records arrive', rows?.length === 13, rows?.length);
const inc = (rows || []).filter((r) => String(r.type) === 'income');
const exp = (rows || []).filter((r) => String(r.type) === 'expense');
check('11 receipts', inc.length === 11, inc.length);
check('2 payments', exp.length === 2, exp.length);
check('receipts total 79,000', inc.reduce((t, r) => t + Number(r.amount || 0), 0) === 79000, inc.reduce((t, r) => t + Number(r.amount || 0), 0));
check('payments total 5,500', exp.reduce((t, r) => t + Number(r.amount || 0), 0) === 5500, exp.reduce((t, r) => t + Number(r.amount || 0), 0));
check('net 73,500', inc.reduce((t, r) => t + Number(r.amount || 0), 0) - exp.reduce((t, r) => t + Number(r.amount || 0), 0) === 73500);

// ٢) سحب تاني بنفس المؤشر: لازم يفضل يبعت المالية (المالية مش متقسمة بالمؤشر)
const again = await pull('tok-gm', 'dev-gm', new Date().toISOString());
check('a second delta still carries the finance', Array.isArray(again.body?.financeTransactions) && again.body.financeTransactions.length === 13, again.body?.financeTransactions?.length);

// ٣) محامي مساعد: المالية محجوبة، ولازم يقول السبب مش يسكت
const asst = await pull('tok-as', 'dev-as', '');
check('an assistant does not get the finance', !Array.isArray(asst.body?.financeTransactions), Object.keys(asst.body || {}).length);

// ٤) جهاز مربوط من غير حساب، والمكتب عنده مدير عام واحد: المكتب بيربطه بيه (إصلاح المكتب)
const unbound = await pull('tok-un', 'dev-unbound', '');
check('an unlinked device on a one-manager office is treated as his', Array.isArray(unbound.body?.financeTransactions) && unbound.body.financeTransactions.length === 13, unbound.body?.financeTransactions?.length);

// ٥) الحالة بتتقال في الرد في الحالتين
check('the manager response says finance is included', gm.body?.financeStatus?.included === true, gm.body?.financeStatus);
check('the assistant response says finance was not included', asst.body?.financeStatus?.included === false, asst.body?.financeStatus);
check('and names a reason instead of staying silent', Boolean(asst.body?.financeStatus?.reason), asst.body?.financeStatus);
console.log('  assistant status:', JSON.stringify(asst.body?.financeStatus));
console.log('  manager status  :', JSON.stringify(gm.body?.financeStatus));
console.log('  unlinked status :', JSON.stringify(unbound.body?.financeStatus));

try { process.kill(-child.pid, 'SIGKILL'); } catch {}
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
