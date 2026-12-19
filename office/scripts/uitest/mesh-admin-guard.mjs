/**
 * الربط والمزامنة والنسخ الاحتياطي: قرارات إدارية.
 * إخفاء الشاشة مش كفاية — المحامي لازم يترفض من المسار نفسه،
 * والقراءة العادية (حالة الشبكة) تفضل شغالة.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

const devices = [
  { deviceId: 'pc_gm2', uid: 'u_gm2', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm2', lawyerName: 'المدير', deviceName: 'كمبيوتر', authToken: 'T', isActive: true, status: 'active' },
  { deviceId: 'ph_law2', uid: 'u_law2', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law2', lawyerName: 'محامي', deviceName: 'تليفون', authToken: 'T', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm2', email: 'gm2@o.example', displayName: 'المدير', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_gm2'] },
  { uid: 'u_law2', email: 'law2@o.example', displayName: 'محامي', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: ['ph_law2'] },
];
const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', extraUsers, devices, clients: [], cases: [], sessions: [] });
seed.deviceTokenKey = TOKEN_KEY;
const channelOfRole = { general_manager: 1, branch_manager: 2, assistant_lawyer: 3 };
const mint = (d) => {
  const payload = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: channelOfRole[d.role] || 3, iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_KEY).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
};
const tokens = Object.fromEntries(devices.map((d) => [d.role, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tokens[d.role] || d.authToken }));

const dir = `/tmp/meshguard-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4719;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const base = lanIp ? `http://${lanIp}:${PORT}` : `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`); if (r.ok) break; } catch { /* لسه */ } await sleep(250); }

const call = async (token, deviceId, method, route, body) => {
  const res = await fetch(base + route, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-legalai-device-id': deviceId },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

let failures = 0;
const check = (name, ok, detail = '') => { if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`); else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); } };

const lawyerMesh = await call(tokens.assistant_lawyer, 'ph_law2', 'POST', '/api/mesh/config', { port: 5099 });
check('محامي: تغيير إعدادات الربط مرفوض', lawyerMesh.status === 403, `status=${lawyerMesh.status} error=${lawyerMesh.json.error || ''}`);

const lawyerRestore = await call(tokens.assistant_lawyer, 'ph_law2', 'POST', '/api/mesh/backups/x/restore', {});
check('محامي: استرجاع نسخة احتياطية مرفوض', lawyerRestore.status === 403, `status=${lawyerRestore.status}`);

const lawyerBackups = await call(tokens.assistant_lawyer, 'ph_law2', 'GET', '/api/mesh/backups');
check('محامي: قراءة قائمة النسخ مرفوضة', lawyerBackups.status === 403, `status=${lawyerBackups.status}`);

const lawyerStatus = await call(tokens.assistant_lawyer, 'ph_law2', 'GET', '/api/mesh/status');
check('محامي: حالة الشبكة العادية مسموحة', lawyerStatus.status !== 403, `status=${lawyerStatus.status}`);

const managerMesh = await call(tokens.general_manager, 'pc_gm2', 'POST', '/api/mesh/config', { port: 5098 });
check('مدير: تغيير إعدادات الربط بيعدّي', managerMesh.status !== 403, `status=${managerMesh.status}`);

console.log(failures === 0 ? 'MESH_ADMIN_GUARD_OK' : `MESH_ADMIN_GUARD_FAILED ${failures}`);
child.kill('SIGKILL');
process.exit(failures === 0 ? 0 : 1);
