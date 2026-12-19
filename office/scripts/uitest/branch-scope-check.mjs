/**
 * سؤال واحد: مدير الفرع بياخد موكلين وقضايا المكتب الرئيسي في السحب ولا لأ؟
 * المخزن فيه موكل وقضية في المكتب الرئيسي وموكل وقضية في فرع تاني،
 * والسحب بيتعمل بتوكن مدير الفرع التاني.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

const lanIp = Object.values(os.networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address || '';

const branches = [{ id: 'main', name: 'المكتب الرئيسي' }, { id: 'f2', name: 'فرع المنصورة' }];
const clients = [
  { id: 'c_main', name: 'موكل المكتب 97001', phone: '01000009701', status: 'active', branchId: 'main' },
  { id: 'c_f2', name: 'موكل الفرع 97002', phone: '01000009702', status: 'active', branchId: 'f2' },
];
const cases = [
  { id: 'k_main', no: 'قضية المكتب 97003', client: 'موكل المكتب 97001', court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' },
  { id: 'k_f2', no: 'قضية الفرع 97004', client: 'موكل الفرع 97002', court: 'محكمة المنصورة', status: 'متداولة', branchId: 'f2' },
];
const devices = [
  { deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', isActive: true, status: 'active' },
  { deviceId: 'ph_branch2', uid: 'u_bm2', role: 'branch_manager', branchId: 'f2', lawyerId: 'u_bm2', lawyerName: 'مدير فرع المنصورة', isActive: true, status: 'active' },
  { deviceId: 'ph_lawyer', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي مساعد', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_bm2', username: 'bm2', displayName: 'مدير فرع المنصورة', role: 'branch_manager', branchId: 'f2', isActive: true },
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
const seed = makeSeed({ role: 'general_manager', clients, cases, devices, extraUsers, branches });
seed.deviceTokenKey = TOKEN_KEY;
const tokens = Object.fromEntries(devices.map(d => [d.deviceId, mintToken(seed, d)]));
seed.lawyerDevices = seed.lawyerDevices.map(d => ({ ...d, authToken: tokens[d.deviceId] || d.authToken }));

const dir = `/tmp/scopeOffice-${Date.now()}`;
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4521;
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

const pull = async (token, deviceId) => {
  const res = await fetch(lanBase + '/api/sync', { headers: { Authorization: `Bearer ${token}`, 'x-legalai-device-id': deviceId } });
  return res.json().catch(() => ({}));
};

let failures = 0;
try {
  const bm = await pull(tokens.ph_branch2, 'ph_branch2');
  const bmClients = (bm.clients || []).map(c => c.id);
  const bmCases = (bm.cases || []).map(c => c.id);
  console.log('BRANCH_MANAGER clients=' + JSON.stringify(bmClients) + ' cases=' + JSON.stringify(bmCases));
  const seesMain = bmClients.includes('c_main') || bmCases.includes('k_main');
  console.log('BRANCH_MANAGER_SEES_MAIN_OFFICE=' + (seesMain ? 'yes' : 'no'));

  const gm = await pull(tokens.pc_local, 'pc_local');
  const gmClients = (gm.clients || []).map(c => c.id);
  const gmCases = (gm.cases || []).map(c => c.id);
  console.log('GENERAL_MANAGER clients=' + JSON.stringify(gmClients) + ' cases=' + JSON.stringify(gmCases));

  // الشرط اللي عنوان القاعدة بيقوله: مدير الفرع شايف كل الموكلين والقضايا،
  // والمدير العام شايفهم برضه. القاعدة كانت بتطبع الأرقام وتقع على متغير
  // مش معرّف، يعني ما كانتش بتفشل ولا بتنجح — بتكسر.
  if (!seesMain) {
    console.log('BRANCH_MANAGER_MAIN_OFFICE_HIDDEN');
    failures += 1;
  }
  if (!gmClients.includes('c_main') || !gmCases.includes('k_main')) {
    console.log('GENERAL_MANAGER_MAIN_OFFICE_HIDDEN');
    failures += 1;
  }
} finally {
  try { child.kill('SIGKILL'); } catch {}
}
// دليل إن القاعدة عدّت بنفسها، مش مجرد خروج بكود صفر.
console.log(failures === 0 ? 'BRANCH_SCOPE_OK' : `BRANCH_SCOPE_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
