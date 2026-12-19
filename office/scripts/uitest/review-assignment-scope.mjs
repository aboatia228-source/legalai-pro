/**
 * قضايا قيد الاطلاع بتتوزّع بالاسم: الدليل من رد السيرفر نفسه، مش من الشاشة.
 * بنبعت طلب مزامنة بتوكن محامي، وبنقرأ قايمة reviewCases اللي رجعت له:
 * لازم تحتوي المخصصة له بس، ومفيش أي قضية مخصصة لزميله.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

const lanIp = Object.values(os.networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address || '';
const clients = [{ id: 'c_asg', name: 'موكل التوزيع', phone: '01000009888', status: 'active', branchId: 'main' }];
const reviewCases = [
  { id: 'rv_law', caseId: 'k1', caseNo: 'قضية مخصصة للمحامي', clientName: 'موكل التوزيع', requiredAction: 'مطلوب', decision: '', assigned_to: [{ uid: 'u_law', name: 'محامي مساعد' }], branchId: 'main' },
  { id: 'rv_other', caseId: 'k2', caseNo: 'قضية مخصصة لزميل', clientName: 'موكل التوزيع', requiredAction: 'مطلوب', decision: '', assigned_to: [{ uid: 'u_other', name: 'زميل تاني' }], branchId: 'main' },
  { id: 'rv_none', caseId: 'k3', caseNo: 'قضية مش مخصصة', clientName: 'موكل التوزيع', requiredAction: 'مطلوب', decision: '', assigned_to: [], branchId: 'main' },
];
const devices = [
  { deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', isActive: true, status: 'active' },
  { deviceId: 'ph_law', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي مساعد', deviceName: 'تليفون المحامي', isActive: true, status: 'active' },
  { deviceId: 'ph_other', uid: 'u_other', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_other', lawyerName: 'زميل تاني', deviceName: 'تليفون الزميل', isActive: true, status: 'active' },
];
const extraUsers = devices.map(d => ({ uid: d.uid, username: d.uid, displayName: d.lawyerName, role: d.role, branchId: 'main', isActive: true }));
const channelOfRole = { general_manager: 1, branch_manager: 2, assistant_lawyer: 3 };
function mintToken(store, device) {
  const key = String(store.deviceTokenKey || '');
  const payload = { v: 1, d: device.deviceId, u: device.uid, r: device.role, b: device.branchId, c: channelOfRole[device.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `lai1.${body}.${crypto.createHmac('sha256', key).update(body).digest('base64url')}`;
}
const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', clients, cases: [], sessions: [], devices, extraUsers });
seed.reviewCases = reviewCases;
seed.deviceTokenKey = TOKEN_KEY;
const tokens = Object.fromEntries(devices.map(d => [d.deviceId, mintToken(seed, d)]));
seed.lawyerDevices = seed.lawyerDevices.map(d => ({ ...d, authToken: tokens[d.deviceId] || d.authToken }));
const dir = `/tmp/asg-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4531;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch {} await sleep(250); }
const pull = async (deviceId) => {
  const res = await fetch((lanIp ? `http://${lanIp}:${PORT}` : base) + '/api/sync', {
    method: 'GET',
    headers: { Authorization: `Bearer ${tokens[deviceId]}`, 'x-legalai-device-id': deviceId },
  });
  const json = await res.json().catch(() => ({}));
  const cand = [json.core?.reviewCases, json.reviewCases, json.delta?.reviewCases, json.payload?.reviewCases, json.data?.reviewCases].find(Array.isArray);
  const rows = cand || [];
  if (!cand) console.log('CORE_KEYS=' + JSON.stringify(Object.keys(json.core || {})).slice(0, 400));
  return { status: res.status, ids: rows.map(r => String(r.id)) };
};
const law = await pull('ph_law');
const other = await pull('ph_other');
const gm = await pull('pc_local');
console.log('LAWYER_PAYLOAD=' + JSON.stringify(law));
console.log('COLLEAGUE_PAYLOAD=' + JSON.stringify(other));
console.log('MANAGER_PAYLOAD=' + JSON.stringify(gm));
const ok = law.ids.includes('rv_law') && !law.ids.includes('rv_other') && !law.ids.includes('rv_none')
  && other.ids.includes('rv_other') && !other.ids.includes('rv_law')
  && gm.ids.includes('rv_law') && gm.ids.includes('rv_other') && gm.ids.includes('rv_none');
console.log(ok ? 'REVIEW_ASSIGNMENT_SCOPE_OK' : 'REVIEW_ASSIGNMENT_SCOPE_FAILED');
child.kill('SIGKILL');
process.exit(ok ? 0 : 1);
