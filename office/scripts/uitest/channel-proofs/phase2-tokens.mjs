/**
 * إثباتات المرحلة ٢ — التوكنات: لا هوية بدون توكن متحقق، والتوكن الملغي
 * ما بيفتحش، والتوكن الصح بيفتح. سلبي وإيجابي لكل مسار إداري.
 */
import crypto from 'node:crypto';
import os from 'node:os';
import { makeSeed, startSeededOffice } from '../harness.mjs';

const KEY = crypto.randomBytes(32).toString('hex');
const CH = { general_manager: 1, assistant_lawyer: 2 };
const devices = [
  { deviceId: 'pc_gm', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير', deviceName: 'كمبيوتر', isActive: true, status: 'active' },
  { deviceId: 'ph_l1', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l1', lawyerName: 'م١', deviceName: 'ت١', isActive: true, status: 'active' },
];
const users = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_l1', username: 'l1', displayName: 'م١', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];
const seed = makeSeed({ role: 'general_manager', devices, extraUsers: users });
seed.deviceTokenKey = KEY;
const mint = (d, over = {}) => {
  const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: CH[d.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex'), ...over };
  const b = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url');
  return `lai1.${b}.${crypto.createHmac('sha256', KEY).update(b).digest('base64url')}`;
};
const gmTok = mint(devices[0]);
const l1Tok = mint(devices[1]);
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: d.deviceId === 'pc_gm' ? gmTok : d.deviceId === 'ph_l1' ? l1Tok : d.authToken }));
const office = await startSeededOffice({ seed, port: 4897, dataDir: `/tmp/p2-${Date.now()}` });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const base = lanIp ? `http://${lanIp}:4897` : office.base;
let failures = 0;
const check = (name, ok, detail = '') => { if (ok) console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`); else { failures += 1; console.log(`FAIL ${name} — ${detail}`); } };

const paths = ['/api/sync/reviews', '/api/access/users', '/api/mesh/devices', '/api/p2p/devices', '/api/mesh/approvals'];
for (const path of paths) {
  const noToken = await fetch(`${base}${path}`, { headers: { 'x-legalai-device-id': 'pc_gm' } });
  check(`بدون توكن: ${path}`, noToken.status === 401 || noToken.status === 403, `HTTP ${noToken.status}`);
  const wrong = await fetch(`${base}${path}`, { headers: { 'x-legalai-device-id': 'pc_gm', Authorization: 'Bearer lai1.bad.sig' } });
  check(`توكن غلط: ${path}`, wrong.status === 401 || wrong.status === 403, `HTTP ${wrong.status}`);
  const good = await fetch(`${base}${path}`, { headers: { 'x-legalai-device-id': 'pc_gm', Authorization: `Bearer ${gmTok}` } });
  check(`توكن صح: ${path}`, good.status === 200, `HTTP ${good.status}`);
}

// توكن ملغي: نفس التوكن بعد إلغاء الجهاز
const revoke = await fetch(`${office.base}/api/mesh/devices/ph_l1`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret }, body: JSON.stringify({ reason: 'proof' }) });
const afterRevoke = await fetch(`${base}/api/sync`, { headers: { 'x-legalai-device-id': 'ph_l1', Authorization: `Bearer ${l1Tok}` } });
check('جهاز ملغي ما بيفتحش المزامنة', afterRevoke.status === 401 || afterRevoke.status === 403, `HTTP ${afterRevoke.status} revoke=${revoke.status}`);

// التوكن مربوط بالجهاز: توكن جهاز على معرّف جهاز تاني
const cross = await fetch(`${base}/api/sync`, { headers: { 'x-legalai-device-id': 'ph_l1', Authorization: `Bearer ${gmTok}` } });
check('توكن جهاز على معرّف جهاز تاني بيترفض', cross.status === 401 || cross.status === 403, `HTTP ${cross.status}`);

office.stop();
if (failures) { console.log(`PHASE2_TOKENS_FAILED ${failures}`); process.exit(1); }
console.log('PHASE2_TOKENS_OK');
