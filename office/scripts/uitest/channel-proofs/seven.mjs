/**
 * إثباتات المرحلة ١.١ — سبع نقاط، كل واحدة بتدّعي السلوك المطلوب.
 * النتيجة الحمراء مش فشل للفحص، هي عطل في البرنامج.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { makeSeed, startSeededOffice } from '../harness.mjs';

const KEY = crypto.randomBytes(32).toString('hex');
const CH = { general_manager: 1, assistant_lawyer: 2 };
const devices = [
  { deviceId: 'pc_gm', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير', deviceName: 'كمبيوتر', isActive: true, status: 'active' },
  { deviceId: 'ph_l1', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l1', lawyerName: 'محامي ١', deviceName: 'تليفون ١', isActive: true, status: 'active' },
  { deviceId: 'ph_l2', uid: 'u_l2', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l2', lawyerName: 'محامي ٢', deviceName: 'تليفون ٢', isActive: true, status: 'active' },
];
const users = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_l1', username: 'l1', displayName: 'محامي ١', role: 'assistant_lawyer', branchId: 'main', isActive: true },
  { uid: 'u_l2', username: 'l2', displayName: 'محامي ٢', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];
const seed = makeSeed({
  role: 'general_manager',
  devices,
  extraUsers: users,
  clients: [
    { id: 'c_main', name: 'موكل الفرع الرئيسي', branchId: 'main', updated_at: new Date().toISOString(), updatedAt: Date.now() },
    { id: 'c_other', name: 'موكل فرع تاني', branchId: 'far', updated_at: new Date().toISOString(), updatedAt: Date.now() },
  ],
  cases: [
    { id: 'k_main', caseNumber: '1', title: 'قضية رئيسية', clientId: 'c_main', branchId: 'main', status: 'active', updated_at: new Date().toISOString(), updatedAt: Date.now() },
    { id: 'k_other', caseNumber: '2', title: 'قضية فرع تاني', clientId: 'c_other', branchId: 'far', status: 'active', updated_at: new Date().toISOString(), updatedAt: Date.now() },
  ],
});
seed.deviceTokenKey = KEY;
seed.reviewCases = [{ id: 'r_l1', title: 'قيد اطلاع لمحامي ١', assigned_to: [{ uid: 'u_l1', name: 'محامي ١' }], status: 'open', branchId: 'main', updated_at: new Date().toISOString(), updatedAt: Date.now() }];
seed.documents = [{ id: 'd_l1', name: 'مستند محامي ١', caseId: 'k_main', branchId: 'main', has_file: true, updated_at: new Date().toISOString(), updatedAt: Date.now() }];
const mint = (d) => {
  const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: CH[d.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url');
  return `lai1.${body}.${crypto.createHmac('sha256', KEY).update(body).digest('base64url')}`;
};
const tok = Object.fromEntries(devices.map((d) => [d.deviceId, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tok[d.deviceId] || d.authToken }));

const office = await startSeededOffice({ seed, port: 4881, dataDir: `/tmp/seven-${Date.now()}` });
// هارنس الحالة بيحط lanBase على 127.0.0.1، والسيرفر بيعامل اللوب‑باك كإنه
// المكتب نفسه. فبنكلمه من عنوان الشبكة الحقيقي، وإلا كل الفحوصات دي بتختبر
// مسار المكتب مش مسار الجهاز.
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const deviceBase = lanIp ? `http://${lanIp}:4881` : office.base;
console.log(`DEVICE_BASE ${deviceBase}${lanIp ? '' : ' (لوب-باك: مسار الجهاز مش هيبان)'}`);
const nowIso = () => new Date().toISOString();
const results = [];
const check = (point, name, ok, detail = '') => {
  results.push({ point, name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} P${point} ${name}${detail ? ' — ' + detail : ''}`);
};
const hdr = (id, extra = {}) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${tok[id]}`, 'x-legalai-device-id': id, ...extra });
const officeHdr = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
const pull = async (id, path = '/api/sync') => {
  const r = await fetch(`${deviceBase}${path}`, { headers: hdr(id) });
  let b = null; try { b = await r.json(); } catch {}
  return { status: r.status, body: b || {} };
};
const push = async (id, payload) => {
  const r = await fetch(`${deviceBase}/api/sync`, { method: 'POST', headers: hdr(id), body: JSON.stringify({ deviceId: id, ...payload }) });
  let b = null; try { b = await r.json(); } catch {}
  return { status: r.status, body: b || {} };
};
const officePush = async (payload) => (await (await fetch(`${office.base}/api/sync`, { method: 'POST', headers: officeHdr, body: JSON.stringify(payload) })).json()) || {};
const officePull = async () => (await (await fetch(`${office.base}/api/sync`, { headers: officeHdr })).json()) || {};
const ids = (rows) => (Array.isArray(rows) ? rows.map((r) => String(r.id)) : []);

// ١ قناة المدير العام: بياخد كل حاجة وبيبعت، ومفيش فلتر محامين عليه
{
  const gm = await pull('pc_gm');
  const gmIds = ids(gm.body.reviewCases);
  check(1, 'المدير بياخد قيد الاطلاع بتاع محامي (مفيش فلتر محامين عليه)', gmIds.includes('r_l1'), `reviewCases=${gmIds.join(',') || 'فاضي'}`);
  check(1, 'المدير بياخد المالية', Array.isArray(gm.body.financeTransactions));
  await push('pc_gm', { clients: [{ id: 'c_gm', name: 'من المدير', branchId: 'main', updated_at: nowIso(), updatedAt: Date.now() }] });
  const office1 = await officePull();
  check(1, 'دفع المدير وصل المكتب', ids(office1.clients).includes('c_gm'));
  await officePush({ cases: [{ id: 'k_gm', caseNumber: '3', title: 'من المكتب', clientId: 'c_gm', branchId: 'main', status: 'active', updated_at: nowIso(), updatedAt: Date.now() }] });
  const gm2 = await pull('pc_gm');
  check(1, 'المكتب بينزل للمدير', ids(gm2.body.cases).includes('k_gm'));
}

// ٢ قناة المحامي: بياخد ويبعت حسب صلاحياته
{
  const l1 = await pull('ph_l1');
  check(2, 'المحامي بياخد الموكلين والقضايا', ids(l1.body.clients).length > 0 && ids(l1.body.cases).length > 0);
  check(2, 'المحامي مابياخدش مالية', !Array.isArray(l1.body.financeTransactions));
  await push('ph_l1', { notes: [{ id: 'n_l1', text: 'من المحامي', branchId: 'main', updated_at: nowIso(), updatedAt: Date.now() }] });
  const office2 = await officePull();
  check(2, 'دفع المحامي وصل المكتب', ids(office2.notes).includes('n_l1'));
  const pushFinance = await push('ph_l1', { financeTransactions: [{ id: 'f_hack', type: 'income', amount: 1, date: nowIso().slice(0, 10), branchId: 'main', updated_at: nowIso(), updatedAt: Date.now() }] });
  check(2, 'المحامي ما يقدرش يدفع مالية', !ids((await officePull()).financeTransactions).includes('f_hack'), `status=${pushFinance.status}`);
}

// ٣ سياسة الإرسال لكل قناة: المسار الثاني ما يسرّبش
{
  const viaSecond = await pull('ph_l1', '/api/mesh/sync/pull');
  const docs = ids(viaSecond.body.documents);
  check(3, 'مسار السحب التاني ما يبعتش مستندات لمحامي', docs.length === 0, `status=${viaSecond.status} documents=${docs.join(',') || 'فاضي'}`);
  const gmViaSecond = await pull('pc_gm', '/api/mesh/sync/pull');
  check(3, 'نفس المسار بيرد للمدير', gmViaSecond.status === 200);
}

// ٤ كل المحامين بيشوفوا كل القضايا والموكلين، من غير قيد فرع
{
  const l1 = await pull('ph_l1');
  check(4, 'السيرفر بيبعت قضايا كل الفروع', ids(l1.body.cases).includes('k_other'), `cases=${ids(l1.body.cases).join(',')}`);
  check(4, 'السيرفر بيبعت موكلين كل الفروع', ids(l1.body.clients).includes('c_other'), `clients=${ids(l1.body.clients).join(',')}`);
  const app = fs.readFileSync('src/App.tsx', 'utf-8');
  const scoped = /visibleCases\s*=\s*React\.useMemo\(\(\)\s*=>\s*scopeToBranch\(store\.cases/.test(app);
  check(4, 'الواجهة مابتقيّدش القضايا بالفرع', !scoped, scoped ? 'App.tsx:314 لسه بينادي scopeToBranch' : '');
}

// ٥ قيد الاطلاع: للمخصص له بس، على كل مسار
{
  const paths = ['/api/sync', '/api/mesh/sync/pull', '/api/sync/reviews', '/api/mesh/approvals', '/api/notifications/feed'];
  for (const path of paths) {
    const other = await pull('ph_l2', path);
    const text = JSON.stringify(other.body || {});
    const leaked = text.includes('r_l1') || text.includes('قيد اطلاع لمحامي ١');
    check(5, `قيد الاطلاع ما بيوصلش لمحامي تاني عبر ${path}`, !leaked, `status=${other.status}`);
  }
  const own = await pull('ph_l1');
  check(5, 'قيد الاطلاع بيوصل لصاحبه', ids(own.body.reviewCases).includes('r_l1'));
}

// ٦ مصروف ميداني: لصاحبه بس
{
  await push('ph_l1', { financeTransactions: [{ id: 'fe_l1', type: 'expense', amount: 120, note: 'مواصلات', date: nowIso().slice(0, 10), scope: 'field', device_type: 'mobile', branchId: 'main', created_by_uid: 'u_l1', updated_at: nowIso(), updatedAt: Date.now() }] });
  const own = await pull('ph_l1');
  const other = await pull('ph_l2');
  const officeAfterFe = await officePull(); console.log('P6 OFFICE_FE', (officeAfterFe.financeTransactions||[]).length, (officeAfterFe.financeTransactions||[]).map(r=>r.id).join(','));
  console.log('P6 KEYS', Object.keys(own.body).filter(k=>/expens|finance/i.test(k)).join(','), 'n=', (own.body.fieldExpenses||[]).length);
  check(6, 'المحامي بيشوف مصروفه هو', ids(own.body.fieldExpenses).includes('fe_l1'), `fieldExpenses=${ids(own.body.fieldExpenses).join(',') || 'فاضي'}`);
  check(6, 'المحامي التاني ما بيشوفش مصروفه', !ids(other.body.fieldExpenses).includes('fe_l1'));
}

// ٧ كل مسار بيرجّع صفوف: لازم يطبق فلاتر قناته
{
  const endpoints = ['/api/sync', '/api/mesh/sync/pull', '/api/sync/reviews', '/api/sync/my-reviews', '/api/mesh/approvals', '/api/notifications/feed', '/api/mesh/files/x/0'];
  for (const path of endpoints) {
    const res = await fetch(`${deviceBase}${path}`, { headers: hdr('ph_l2') });
    let body = null; try { body = await res.json(); } catch {}
    const text = JSON.stringify(body || {});
    const financeRows = Array.isArray(body?.financeTransactions) ? body.financeTransactions.length : 0;
    // المفتاح الفاضي مش تسريب: الغياب معناه محجوب، والصفوف هي اللي تهم.
    const forbidden = text.includes('r_l1') || text.includes('f_hack') || financeRows > 0;
    check(7, `${path} ما بيرجّعش بيانات مش من حق المحامي`, !forbidden, `status=${res.status}`);
  }
}

office.stop();
const failed = results.filter((r) => !r.ok);
console.log(`\nCHANNEL_PROOFS ${results.length - failed.length}/${results.length} passing`);
if (failed.length) {
  console.log('CHANNEL_PROOFS_RED ' + failed.length);
  console.log(failed.map((f) => `  P${f.point} ${f.name}${f.detail ? ' — ' + f.detail : ''}`).join('\n'));
  process.exit(1);
}
console.log('CHANNEL_PROOFS_OK');
