/**
 * قائمة الاعتماد: قرار المكتب.
 *
 * المستخدم حدد: القائمة للمدير العام على جهاز المكتب. المكتب طرف في
 * الخلاف اللي بيتحسم، مش القاضي — فبيترفض من المسار نفسه مش من الشاشة بس.
 * والجهاز بيسأل عن تعديلاته هو بس (`/api/sync/my-reviews`) عشان يعرف
 * يمسح نسخته لما المكتب يحسم.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { makeSeed, startSeededOffice } from './harness.mjs';

const devices = [
  { deviceId: 'pc_gm3', uid: 'u_gm3', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm3', lawyerName: 'المدير', deviceName: 'كمبيوتر', authToken: 'T', isActive: true, status: 'active' },
  { deviceId: 'pc_off3', uid: 'u_bm3', role: 'office', branchId: 'main', lawyerId: 'u_bm3', lawyerName: 'المكتب', deviceName: 'كمبيوتر فرع', authToken: 'T', isActive: true, status: 'active' },
  { deviceId: 'ph_law3', uid: 'u_law3', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law3', lawyerName: 'محامي', deviceName: 'تليفون', authToken: 'T', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm3', email: 'gm3@o.example', displayName: 'المدير', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_gm3'] },
  { uid: 'u_bm3', email: 'bm3@o.example', displayName: 'المكتب', role: 'office', branchId: 'main', disabled: false, deviceIds: ['pc_off3'] },
  { uid: 'u_law3', email: 'law3@o.example', displayName: 'محامي', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: ['ph_law3'] },
];
const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', extraUsers, devices, clients: [], cases: [], sessions: [] });
seed.deviceTokenKey = TOKEN_KEY;
// بند اعتماد مفتوح: تعديل جهاز على قضية.
seed.reviews = [{
  collection: 'cases',
  id: 'case_rev_1',
  baseVersion: 1,
  baseRow: { id: 'case_rev_1', no: '1245', caseType: 'مدني', version: 1 },
  candidates: [{ deviceId: 'ph_law3', authorName: 'محامي', submittedAt: new Date().toISOString(), row: { id: 'case_rev_1', caseType: 'تجاري', version: 1 }, fields: [{ field: 'caseType', oldValue: 'مدني', newValue: 'تجاري' }] }],
  status: 'open',
  openedAt: new Date().toISOString(),
  changeKind: 'update',
}];
const channelOfRole = { general_manager: 1, office: 4, assistant_lawyer: 3 };
const mint = (d) => {
  const payload = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: channelOfRole[d.role] || 3, iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_KEY).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
};
const tokens = Object.fromEntries(devices.map((d) => [d.role, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tokens[d.role] || d.authToken }));

const dir = `/tmp/approvalsguard-${Date.now()}`;
const PORT = 4721;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const base = lanIp ? `http://${lanIp}:${PORT}` : office.base;

const call = async (token, deviceId, method, route, body) => {
  const res = await fetch(base + route, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-legalai-device-id': deviceId },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};

try {
  const bmRead = await call(tokens.office, 'pc_off3', 'GET', '/api/sync/reviews');
  check('المكتب: قراءة قائمة الاعتماد مرفوضة', bmRead.status === 403, `status=${bmRead.status} error=${bmRead.json.error || ''}`);

  const bmDecide = await call(tokens.office, 'pc_off3', 'POST', '/api/sync/reviews/decide', { collection: 'cases', id: 'case_rev_1', approveDeviceId: 'ph_law3' });
  check('المكتب: الاعتماد مرفوض', bmDecide.status === 403, `status=${bmDecide.status} error=${bmDecide.json.error || ''}`);

  const lawyerRead = await call(tokens.assistant_lawyer, 'ph_law3', 'GET', '/api/sync/reviews');
  check('المحامي: قراءة القائمة مرفوضة', lawyerRead.status === 403, `status=${lawyerRead.status}`);

  const gmRead = await call(tokens.general_manager, 'pc_gm3', 'GET', '/api/sync/reviews');
  check('المدير العام: بيقرأ القائمة', gmRead.status === 200 && Array.isArray(gmRead.json.reviews), `status=${gmRead.status} open=${gmRead.json.reviews?.length}`);

  const gmDecide = await call(tokens.general_manager, 'pc_gm3', 'POST', '/api/sync/reviews/decide', { collection: 'cases', id: 'case_rev_1', approveDeviceId: 'ph_law3' });
  check('المدير العام: بيعتمد', gmDecide.status === 200 && gmDecide.json.status === 'approved', `status=${gmDecide.status} decision=${gmDecide.json.status}`);

  const mine = await call(tokens.assistant_lawyer, 'ph_law3', 'GET', '/api/sync/my-reviews');
  const decidedList = Array.isArray(mine.json.decided) ? mine.json.decided : [];
  check('الجهاز: بيعرف إن بنده اتحسم', mine.status === 200 && decidedList.includes('case_rev_1'), `status=${mine.status} decided=${JSON.stringify(decidedList)}`);
} finally {
  office.stop();
}

if (failures > 0) {
  console.log(`APPROVALS_ROLE_GUARD_FAIL failures=${failures}`);
  process.exit(1);
}
console.log('APPROVALS_ROLE_GUARD_OK office=403 lawyer=403 gm=200 device_learns_decision=yes');
