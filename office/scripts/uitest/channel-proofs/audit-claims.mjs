/**
 * إثبات أو نفي ادعاءات المراجعة المستقلة: تسريب بيانات الأجهزة، والهوية من
 * معرّف الجهاز بس، وتسريب المستندات.
 */
import crypto from 'node:crypto';
import os from 'node:os';
import { makeSeed, startSeededOffice } from '../harness.mjs';

const KEY = crypto.randomBytes(32).toString('hex');
const CH = { general_manager: 1, assistant_lawyer: 2 };
const devices = [
  { deviceId: 'pc_gm', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير', deviceName: 'كمبيوتر', authToken: 'GM_SECRET_TOKEN', isActive: true, status: 'active' },
  { deviceId: 'ph_l1', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l1', lawyerName: 'محامي ١', deviceName: 'ت١', authToken: 'L1_SECRET_TOKEN', isActive: true, status: 'active' },
  { deviceId: 'ph_l2', uid: 'u_l2', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l2', lawyerName: 'محامي ٢', deviceName: 'ت٢', authToken: 'L2_SECRET_TOKEN', isActive: true, status: 'active' },
];
const users = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_l1', username: 'l1', displayName: 'محامي ١', role: 'assistant_lawyer', branchId: 'main', isActive: true },
  { uid: 'u_l2', username: 'l2', displayName: 'محامي ٢', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];
const now = new Date().toISOString();
const seed = makeSeed({ role: 'general_manager', devices, extraUsers: users, cases: [
  { id: 'k_l1', caseNumber: '11', title: 'قضية محامي ١', clientId: 'c1', branchId: 'main', status: 'active', assigned_to: 'u_l1', updated_at: now, updatedAt: Date.now() },
] });
seed.deviceTokenKey = KEY;
seed.reviewCases = [{ id: 'r_l1', title: 'قيد اطلاع لمحامي ١', assigned_to: [{ uid: 'u_l1' }], status: 'open', branchId: 'main', updated_at: now, updatedAt: Date.now() }];
seed.documents = [
  { id: 'd_l1', name: 'مستند محامي ١', caseId: 'k_l1', branchId: 'main', has_file: true, mime_type: 'text/plain', compressed_base64: Buffer.from('سري جدا').toString('base64'), updated_at: now, updatedAt: Date.now() },
];
const mint = (d) => {
  const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: CH[d.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const b = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url');
  return `lai1.${b}.${crypto.createHmac('sha256', KEY).update(b).digest('base64url')}`;
};
const tok = Object.fromEntries(devices.map((d) => [d.deviceId, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tok[d.deviceId] || d.authToken }));
const office = await startSeededOffice({ seed, port: 4895, dataDir: `/tmp/audit-${Date.now()}` });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const base = lanIp ? `http://${lanIp}:4895` : office.base;
let failures = 0;
const report = (name, holds, detail = '') => {
  console.log(`${holds ? 'HOLDS' : 'REFUTED'} ${name}${detail ? ' — ' + detail : ''}`);
};

// A: قائمة الأجهزة من غير أي هوية
const anon = await fetch(`${base}/api/mesh/devices`);
const anonBody = await anon.json().catch(() => ({}));
const anonText = JSON.stringify(anonBody);
const leaksToken = /"authToken"\s*:\s*"[^"]+"/.test(anonText) || anonText.includes('GM_SECRET_TOKEN');
report('A قائمة الأجهزة بترد من غير هوية', anon.status === 200, `HTTP ${anon.status} scope=${anonBody.scope || ''} devices=${(anonBody.devices || []).length}`);
report('A التوكنات ظاهرة في الرد', leaksToken, leaksToken ? 'الرد فيه authToken' : 'مفيش توكن');

// B: هوية المدير من معرّف الجهاز بس، من غير توكن
const forgedReviews = await fetch(`${base}/api/sync/reviews`, { headers: { 'x-legalai-device-id': 'pc_gm' } });
const forgedBody = await forgedReviews.json().catch(() => ({}));
report('B مسار إداري بيقبل معرّف جهاز من غير توكن', forgedReviews.status === 200, `HTTP ${forgedReviews.status} reviews=${(forgedBody.reviews || []).length}`);

// B2: نفس الشيء على مسار إدارة المستخدمين
const forgedUsers = await fetch(`${base}/api/access/users`, { headers: { 'x-legalai-device-id': 'pc_gm' } });
const forgedUsersBody = await forgedUsers.json().catch(() => ({}));
report('B2 إدارة المستخدمين بمعرّف جهاز من غير توكن', forgedUsers.status === 200 && Array.isArray(forgedUsersBody.users) && forgedUsersBody.users.length >= 3, `HTTP ${forgedUsers.status} users=${(forgedUsersBody.users || []).length}`);

// E: مستندات محامي ١ في سحب محامي ٢
const l2 = await (await fetch(`${base}/api/sync`, { headers: { Authorization: `Bearer ${tok.ph_l2}`, 'x-legalai-device-id': 'ph_l2' } })).json();
const docs = Array.isArray(l2.documents) ? l2.documents : [];
const seesDoc = docs.some((d) => String(d.id) === 'd_l1');
const inlineBytes = JSON.stringify(docs).includes(Buffer.from('سري جدا').toString('base64'));
report('E محامي تاني بيشوف بيانات مستند زميله', seesDoc, `documents=${docs.length}`);
report('E2 محامي تاني بياخد بايتات المستند جوّه السحب', inlineBytes);

// A2: مسار تاني بيطلع بيانات الأجهزة من غير أي حارس
const p2p = await fetch(`${base}/api/p2p/devices`);
const p2pBody = await p2p.json().catch(() => ({}));
const p2pText = JSON.stringify(p2pBody);
report('A2 /api/p2p/devices من غير هوية', p2p.status === 200, `HTTP ${p2p.status} devices=${(p2pBody.devices || []).length}`);
console.log('A2 TOKEN_LEN', String(((p2pBody.devices||[])[0]||{}).authToken || '').length);
report('A2 بيسرّب التوكنات', /"authToken"\s*:\s*"[^"]+"/.test(p2pText) || p2pText.includes('GM_SECRET_TOKEN'), p2pText.includes('GM_SECRET_TOKEN') ? 'التوكن ظاهر' : 'مفيش توكن');

office.stop();
process.exit(0);
