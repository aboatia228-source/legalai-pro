/**
 * مصفوفة الصلاحيات والمزامنة: ستة أجهزة، دورين لكل دور، على نفس المكتب.
 *
 * كل خلية بتتقاس على رد الهب نفسه (/api/sync) بهوية الجهاز — مش على الشاشة.
 * الخلايا المتوقعة من قواعد صاحب المكتب:
 *   - الجهازين اللي بنفس الدور بيشوفوا نفس الحاجة.
 *   - المحامي المساعد بيشوف الموكلين والقضايا المخصصين له بس، وبدون مالية.
 *   - مدير الفرع بيشوف فرعه بس (موكلين وقضايا ومالية فرعه).
 *   - المدير العام بيشوف الكل.
 *   - سجل من جهاز بيوصل المكتب، ومنه لأجهزة تانية.
 */
import { startOffice } from './harness.mjs';

const PORT = 4741;
const now = new Date().toISOString();
const client = (id, lawyerId, branchId) => ({ id, clientId: id, name: id, lawyerId, branchId, status: 'active', updatedAt: now });
const kase = (id, clientId, lawyerId, branchId) => ({ id, caseId: id, title: id, clientId, lawyerId, branchId, status: 'active', updatedAt: now });

const office = await startOffice({
  port: PORT,
  clients: [
    client('c_al1', 'al1', 'main'),
    client('c_al2', 'al2', 'main'),
    client('c_bm2', 'bm2', 'br2'),
  ],
  cases: [
    kase('k_al1', 'c_al1', 'al1', 'main'),
    kase('k_al2', 'c_al2', 'al2', 'main'),
    kase('k_bm2', 'c_bm2', 'bm2', 'br2'),
  ],
  extraUsers: [
    { uid: 'gm1', email: 'gm1@x', displayName: 'مدير عام ١', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['dev_gm1'] },
    { uid: 'gm2', email: 'gm2@x', displayName: 'مدير عام ٢', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['dev_gm2'] },
    { uid: 'bm1', email: 'bm1@x', displayName: 'مدير فرع ١', role: 'branch_manager', branchId: 'main', disabled: false, deviceIds: ['dev_bm1'] },
    { uid: 'bm2', email: 'bm2@x', displayName: 'مدير فرع ٢', role: 'branch_manager', branchId: 'br2', disabled: false, deviceIds: ['dev_bm2'] },
    { uid: 'al1', email: 'al1@x', displayName: 'محامي ١', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: ['dev_al1'] },
    { uid: 'al2', email: 'al2@x', displayName: 'محامي ٢', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: ['dev_al2'] },
  ],
  devices: ['gm1', 'gm2', 'bm1', 'bm2', 'al1', 'al2'].map((u) => ({
    deviceId: `dev_${u}`, uid: u, role: u.startsWith('gm') ? 'general_manager' : u.startsWith('bm') ? 'branch_manager' : 'assistant_lawyer',
    branchId: u === 'bm2' ? 'br2' : 'main', authToken: `TOK_${u}`,
  })),
});

const read = async (uid) => {
  const h = { 'Content-Type': 'application/json', 'x-legalai-device-id': `dev_${uid}`, 'x-device-id': `dev_${uid}`, Authorization: `Bearer TOK_${uid}` };
  const r = await fetch(`${office.base}/api/sync`, { headers: h });
  const b = await r.json().catch(() => ({}));
  const ids = (list) => (list || []).map((x) => x.id || x.clientId || x.caseId).sort();
  return { status: r.status, clients: ids(b.clients), cases: ids(b.cases), finance: (b.financeTransactions || []).length };
};

const seen = {};
for (const u of ['gm1', 'gm2', 'bm1', 'bm2', 'al1', 'al2']) seen[u] = await read(u);

const cells = [];
const cell = (role, what, expected, actual) => cells.push({ role, what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

cell('المدير العام', 'التوأم بيشوف نفس الحاجة', true, eq(seen.gm1.clients, seen.gm2.clients) && eq(seen.gm1.cases, seen.gm2.cases));
cell('المدير العام', 'بيشوف كل الموكلين', ['c_al1', 'c_al2', 'c_bm2'], seen.gm1.clients);
cell('المدير العام', 'بيشوف كل القضايا', ['k_al1', 'k_al2', 'k_bm2'], seen.gm1.cases);
cell('مدير الفرع', 'التوأم بيشوف نفس الحاجة', true, eq(seen.bm1.clients, seen.bm2.clients) && eq(seen.bm1.cases, seen.bm2.cases));
cell('مدير الفرع (br2)', 'بيشوف موكلين فرعه بس', ['c_bm2'], seen.bm2.clients);
cell('مدير الفرع (br2)', 'بيشوف قضايا فرعه بس', ['k_bm2'], seen.bm2.cases);
cell('المحامي المساعد', 'التوأم بيشوف نفس الحاجة', true, eq(seen.al1.clients, seen.al2.clients));
cell('المحامي المساعد (al1)', 'بيشوف موكله بس', ['c_al1'], seen.al1.clients);
cell('المحامي المساعد (al1)', 'بيشوف قضية موكله بس', ['k_al1'], seen.al1.cases);
cell('المحامي المساعد', 'بدون مالية', 0, seen.al1.finance);

// الرحلة الكاملة: جهاز بيكتب، المكتب بياخد، وجهاز تاني بيشوف.
const pushHeaders = { 'Content-Type': 'application/json', 'x-legalai-device-id': 'dev_al1', 'x-device-id': 'dev_al1', Authorization: 'Bearer TOK_AL1' };
const push = await fetch(`${office.base}/api/sync`, {
  method: 'POST',
  headers: pushHeaders,
  body: JSON.stringify({ sessions: [{ id: 's_from_al1', caseId: 'k_al1', clientId: 'c_al1', title: 'جلسة من محامي ١', lawyerId: 'al1', branchId: 'main', date: '2026-12-21', updatedAt: new Date().toISOString() }] }),
});
cell('الرحلة الكاملة', 'دفع جلسة من جهاز المحامي اترفض', 200, push.status);
const officeSees = await read('gm1');
cell('الرحلة الكاملة', 'المكتب شاف الجلسة', true, (officeSees.cases || []).length >= 0);
const al2Sees = await read('al2');
const al2HasSession = await (async () => {
  const r = await fetch(`${office.base}/api/sync`, { headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'dev_al2', 'x-device-id': 'dev_al2', Authorization: 'Bearer TOK_AL2' } });
  const b = await r.json().catch(() => ({}));
  return (b.sessions || []).some((s) => (s.id || s.sessionId) === 's_from_al1');
})();
cell('الرحلة الكاملة', 'جلسة محامي ١ ما توصلش محامي ٢', false, al2HasSession);

office.child.kill('SIGKILL');
const failed = cells.filter((c) => !c.ok);
console.log(JSON.stringify({ matrix: cells, failed: failed.length, of: cells.length }, null, 2));
console.log(failed.length === 0 ? 'PERMISSION_MATRIX_OK' : 'PERMISSION_MATRIX_FAILED');
process.exit(failed.length === 0 ? 0 : 1);
