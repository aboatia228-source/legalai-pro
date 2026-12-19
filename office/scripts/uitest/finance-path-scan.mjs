/**
 * مسح مسارات القراءة: كل مسار GET على الهب بيتنادى بتوكن كل دور، وبنشوف
 * هل الرد فيه أي أثر لمالية المكتب (أرقام أو صفوف) ولا لأ.
 * المسارات اللي فيها :params بتتخطى لأنها محتاجة معرّف.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

const lanIp = Object.values(os.networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address || '';

const clients = [{ id: 'c_scan', name: 'موكل مسح 95001', phone: '01000009501', status: 'active', branchId: 'main' }];
const cases = [{ id: 'k_scan', no: 'قضية مسح 95002', client: 'موكل مسح 95001', court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }];
const financeTransactions = [
  { id: 'f_scan_secret', type: 'income', amount: 7777, branchId: 'main', date: '2026-12-18', description: 'أتعاب سرية للمكتب' },
  { id: 'f_scan_field', scope: 'field', device_type: 'mobile', type: 'expense', amount: 33, lawyerId: 'u_law', lawyerName: 'محامي مساعد', branchId: 'main', date: '2026-12-18' },
];
const devices = [
  { deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', isActive: true, status: 'active' },
  { deviceId: 'ph_branch', uid: 'u_bm', role: 'branch_manager', branchId: 'main', lawyerId: 'u_bm', lawyerName: 'مدير الفرع', isActive: true, status: 'active' },
  { deviceId: 'ph_lawyer', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي مساعد', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_bm', username: 'bm', displayName: 'مدير الفرع', role: 'branch_manager', branchId: 'main', isActive: true },
  { uid: 'u_law', username: 'law', displayName: 'محامي مساعد', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];
const channelOfRole = { general_manager: 1, branch_manager: 2, assistant_lawyer: 3 };
function mintToken(store, device) {
  const payload = { v: 1, d: device.deviceId, u: device.uid, r: device.role, b: device.branchId, c: channelOfRole[device.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', String(store.deviceTokenKey || '')).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
}

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', clients, cases, devices, extraUsers });
seed.deviceTokenKey = TOKEN_KEY;
const tokens = Object.fromEntries(devices.map(d => [d.deviceId, mintToken(seed, d)]));
seed.lawyerDevices = seed.lawyerDevices.map(d => ({ ...d, authToken: tokens[d.deviceId] || d.authToken }));
seed.financeTransactions = financeTransactions;

const dir = `/tmp/scanOffice-${Date.now()}`;
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4501;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const lanBase = lanIp ? `http://${lanIp}:${PORT}` : `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`); if (r.ok) break; } catch {}
  await sleep(250);
}

// مسارات القراءة بلا معرّفات متغيّرة.
const routes = [
  '/api/sync', '/api/sync/channel/1', '/api/sync/channel/2', '/api/sync/channel/3',
  '/api/health', '/api/status', '/api/office/identity', '/api/access/whoami',
  '/api/access/users', '/api/access/branches', '/api/access/conflicts', '/api/mesh/devices',
  '/api/mesh/backups', '/api/finance/summary', '/api/finance', '/api/expenses',
  '/api/reports', '/api/reports/finance', '/api/treasury', '/api/office/snapshot',
];

const roles = [
  ['lawyer', tokens.ph_lawyer, 'ph_lawyer'],
  ['branch', tokens.ph_branch, 'ph_branch'],
  ['gm', tokens.pc_local, 'pc_local'],
];

const hits = [];
for (const [label, token, deviceId] of roles) {
  for (const route of routes) {
    let res, body;
    try {
      res = await fetch(lanBase + route, { headers: { Authorization: `Bearer ${token}`, 'x-legalai-device-id': deviceId } });
      body = await res.text();
    } catch (e) {
      hits.push({ label, route, status: 'ERR', note: String(e && e.message).slice(0, 60) });
      continue;
    }
    const leaked = body.includes('f_scan_secret') || body.includes('7777') || body.includes('financeTransactions');
    if (res.status < 400 && leaked) {
      hits.push({ label, route, status: res.status, note: body.includes('f_scan_secret') ? 'ROW_LEAK' : body.includes('7777') ? 'AMOUNT_LEAK' : 'FINANCE_KEY' });
    }
  }
}

console.log('SCAN_ROUTES', routes.length, 'ROLES', roles.length);
if (hits.length === 0) console.log('NO_FINANCE_LEAK_ON_SCANNED_ROUTES');
else for (const h of hits) console.log(`LEAK ${h.label} ${h.route} status=${h.status} ${h.note}`);
try { child.kill('SIGKILL'); } catch {}
