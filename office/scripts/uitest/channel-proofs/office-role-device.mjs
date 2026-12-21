/**
 * الستة اللي طلبها صاحب المكتب لدور «المكتب» على جهاز:
 * ١ جهاز مكتب بتوكن صحيح بيشتغل في المسارات المسموح بها
 * ٢ جهاز مكتب بدون توكن بيترفض
 * ٣ جهاز مكتب بتوكن غلط أو ملغي بيترفض
 * ٤ جهاز محامي ما بياخدش صلاحيات المكتب
 * ٥ جهاز مدير عام بيحتفظ بصلاحياته
 * ٦ واجهة المكتب بتفضل شغالة بهويتها الحالية
 * القياس من عنوان الشبكة مش اللوب-باك، وإلا كل ده بيختبر مسار المكتب.
 */
import crypto from 'node:crypto';
import os from 'node:os';
import { makeSeed, startSeededOffice } from '../harness.mjs';

const KEY = crypto.randomBytes(32).toString('hex');
const CH = { general_manager: 1, assistant_lawyer: 2, office: 0 };
const nowIso = new Date().toISOString();
const devices = [
  { deviceId: 'ph_office', uid: 'u_office', role: 'office', branchId: 'main', lawyerId: 'u_office', lawyerName: 'المكتب', deviceName: 'ت المكتب', isActive: true, status: 'active' },
  { deviceId: 'ph_l1', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l1', lawyerName: 'محامي ١', deviceName: 'ت١', isActive: true, status: 'active' },
  { deviceId: 'ph_l2', uid: 'u_l2', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l2', lawyerName: 'محامي ٢', deviceName: 'ت٢', isActive: true, status: 'active' },
  { deviceId: 'pc_gm', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير', deviceName: 'كمبيوتر', isActive: true, status: 'active' },
];
const users = [
  { uid: 'u_office', username: 'office', displayName: 'المكتب', role: 'office', branchId: 'main', isActive: true },
  { uid: 'u_l1', username: 'l1', displayName: 'محامي ١', role: 'assistant_lawyer', branchId: 'main', isActive: true },
  { uid: 'u_l2', username: 'l2', displayName: 'محامي ٢', role: 'assistant_lawyer', branchId: 'main', isActive: true },
  { uid: 'u_gm', username: 'gm', displayName: 'المدير', role: 'general_manager', branchId: 'main', isActive: true },
];
const seed = makeSeed({
  role: 'general_manager',
  devices,
  extraUsers: users,
  clients: [
    { id: 'c_main', name: 'موكل رئيسي', branchId: 'main', updated_at: nowIso, updatedAt: Date.now() },
    { id: 'c_far', name: 'موكل فرع', branchId: 'far', updated_at: nowIso, updatedAt: Date.now() },
  ],
  cases: [
    { id: 'k_main', caseNumber: '1', title: 'قضية رئيسية', clientId: 'c_main', branchId: 'main', status: 'active', assigned_to: 'u_l1', updated_at: nowIso, updatedAt: Date.now() },
    { id: 'k_far', caseNumber: '2', title: 'قضية فرع', clientId: 'c_far', branchId: 'far', status: 'active', updated_at: nowIso, updatedAt: Date.now() },
  ],
});
seed.deviceTokenKey = KEY;
seed.documents = [{ id: 'd_l1', name: 'مستند محامي ١', caseId: 'k_main', branchId: 'main', has_file: true, updated_at: nowIso, updatedAt: Date.now() }];
seed.reviewCases = [{ id: 'r_l1', title: 'قيد اطلاع', assigned_to: [{ uid: 'u_l1' }], status: 'open', branchId: 'main', updated_at: nowIso, updatedAt: Date.now() }];
const mint = (d, ch = CH[d.role], key = KEY) => {
  const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: ch, iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const b = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url');
  return `lai1.${b}.${crypto.createHmac('sha256', key).update(b).digest('base64url')}`;
};
const tok = Object.fromEntries(devices.map((d) => [d.deviceId, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tok[d.deviceId] || d.authToken }));

const office = await startSeededOffice({ seed, port: 4897, dataDir: `/tmp/offrole-${Date.now()}` });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const deviceBase = lanIp ? `http://${lanIp}:4897` : office.base;
console.log(`DEVICE_BASE ${deviceBase}${lanIp ? '' : ' (لوب-باك: مسار الجهاز مش هيبان)'}`);
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
const hdr = (id) => ({ Authorization: `Bearer ${tok[id]}`, 'x-legalai-device-id': id });
const get = async (base, path, headers) => { const r = await fetch(`${base}${path}`, { headers }); let b = {}; try { b = await r.json(); } catch {} return { status: r.status, body: b }; };

// ١ جهاز مكتب بتوكن صحيح
const oSync = await get(deviceBase, '/api/sync', hdr('ph_office'));
const oCases = (oSync.body.cases || []).map((c) => c.id).sort().join(',');
check('١ جهاز المكتب بتوكنه بيسحب', oSync.status === 200, `HTTP ${oSync.status}`);
check('١ب جهاز المكتب بيشوف قضايا كل الفروع', oCases.includes('k_main') && oCases.includes('k_far'), `cases=${oCases || 'فاضي'}`);
const oPush = await fetch(`${deviceBase}/api/sync`, { method: 'POST', headers: { ...hdr('ph_office'), 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: 'ph_office', cases: [], clients: [] }) });
check('١ج جهاز المكتب بيرفع مزامنة', oPush.status === 200, `HTTP ${oPush.status}`);

// ٢ جهاز مكتب بدون توكن
const oNoTok = await fetch(`${deviceBase}/api/sync`, { headers: { 'x-legalai-device-id': 'ph_office' } });
check('٢ جهاز المكتب بدون توكن بيترفض', oNoTok.status === 401 || oNoTok.status === 403, `HTTP ${oNoTok.status}`);

// ٣ توكن غلط وتوكن ملغي
const wrongTok = mint({ deviceId: 'ph_office', uid: 'u_office', role: 'office', branchId: 'main' }, 0, crypto.randomBytes(32).toString('hex'));
const oWrong = await fetch(`${deviceBase}/api/sync`, { headers: { Authorization: `Bearer ${wrongTok}`, 'x-legalai-device-id': 'ph_office' } });
check('٣ جهاز المكتب بتوكن غلط بيترفض', oWrong.status === 401 || oWrong.status === 403, `HTTP ${oWrong.status}`);
const revoke = await fetch(`${office.base}/api/mesh/devices/ph_office`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret }, body: JSON.stringify({ reason: 'proof' }) });
const oRevoked = await fetch(`${deviceBase}/api/sync`, { headers: hdr('ph_office') });
check('٣ب جهاز المكتب بتوكن ملغي بيترفض', oRevoked.status === 401 || oRevoked.status === 403, `HTTP ${oRevoked.status} revoke=${revoke.status}`);

// ٤ محامي ما بياخدش صلاحيات المكتب
// سياسة المكتب: المدير العام بيشوف كل الأجهزة، وأي حساب تاني بيشوف صفّه هو.
// فالفحص مش «يترفض»، الفحص إنه مايشوفش غير نفسه ومايشوفش توكنات حد.
const lDevices = await get(deviceBase, '/api/mesh/devices', hdr('ph_l1'));
const lRows = Array.isArray(lDevices.body.devices) ? lDevices.body.devices : [];
const lIds = lRows.map((d) => String(d.deviceId || '')).sort().join(',');
const lTokens = lRows.filter((d) => d && (d.authToken || d.sessionToken || d.revokedToken)).length;
check('٤ المحامي ما بيشوفش غير جهازه', lIds === 'ph_l1' && lDevices.body.scope === 'own', `scope=${lDevices.body.scope} devices=${lIds}`);
check('٤د قائمة الأجهزة للمحامي مافيهاش توكنات', lTokens === 0, `tokens=${lTokens}`);
const lReviews = await get(deviceBase, '/api/sync/reviews', hdr('ph_l1'));
check('٤ب المحامي ما بيفتحش قائمة الاعتماد', lReviews.status === 403, `HTTP ${lReviews.status}`);
const l2Sync = await get(deviceBase, '/api/sync', hdr('ph_l2'));
const l2Docs = (l2Sync.body.documents || []).map((d) => d.id);
check('٤ج محامي تاني ما بياخدش مستند زميله', !l2Docs.includes('d_l1'), `documents=${l2Docs.join(',') || 'فاضي'}`);

// ٥ مدير عام بيحتفظ بصلاحياته
const gmSync = await get(deviceBase, '/api/sync', hdr('pc_gm'));
const gmDocs = (gmSync.body.documents || []).map((d) => d.id);
check('٥ المدير العام بيسحب', gmSync.status === 200, `HTTP ${gmSync.status}`);
check('٥ب المدير العام بيشوف المستندات', gmDocs.includes('d_l1'), `documents=${gmDocs.join(',') || 'فاضي'}`);
const gmDevices = await get(deviceBase, '/api/mesh/devices', hdr('pc_gm'));
check('٥ج المدير العام بيفتح قائمة الأجهزة', gmDevices.status === 200, `HTTP ${gmDevices.status}`);

// ٦ واجهة المكتب بهويتها الحالية
const uiSync = await fetch(`${office.base}/api/sync`, { headers: { 'x-legalai-office-ui': office.officeUiSecret } });
check('٦ واجهة المكتب بتسحب بهويتها', uiSync.status === 200, `HTTP ${uiSync.status}`);
const uiDevices = await fetch(`${office.base}/api/mesh/devices`, { headers: { 'x-legalai-office-ui': office.officeUiSecret } });
check('٦ب واجهة المكتب بتفتح قائمة الأجهزة', uiDevices.status === 200, `HTTP ${uiDevices.status}`);

console.log(failed === 0 ? 'OFFICE_ROLE_DEVICE_OK' : `OFFICE_ROLE_DEVICE_FAILED ${failed}`);
office.stop();
process.exit(failed === 0 ? 0 : 1);
