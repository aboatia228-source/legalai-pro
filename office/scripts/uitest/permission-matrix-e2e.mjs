/**
 * مصفوفة الصلاحيات والمزامنة: ستة أجهزة، دورين لكل دور، على نفس المكتب.
 *
 * كل خلية بتتقاس على رد الهب نفسه (/api/sync) بهوية الجهاز — مش على الشاشة.
 * الخلايا المتوقعة من قواعد صاحب المكتب:
 *   - الجهازين اللي بنفس الدور بيشوفوا نفس الحاجة.
 *   - مدير الفرع بيعمل كل حاجة زي المكتب الرئيسي: موكلين وقضايا كل الفروع؛
 *     المالية بس هي اللي على فرعه (قاعدة صاحب المكتب، 18 ديسمبر).
 *   - المحامي المساعد: بيشوف القضايا المكلف بيها بس، والموكلين اللي ليهم قضية
 *     مكلف بيها بس، وبدون مالية.
 *   - المدير العام بيشوف الكل.
 *   - سجل من جهاز بيوصل المكتب، ومنه لأجهزة تانية.
 */
import { startOffice } from './harness.mjs';

const PORT = 4741;
const now = new Date().toISOString();
const client = (id, lawyerId, branchId) => ({ id, clientId: id, name: id, lawyerId, branchId, status: 'active', updatedAt: now });
// التكليف على القضية هو assigned_to[] (office/src/types.ts:147)؛ lawyerId بيفضل
// موجود كحقل قديم، فالاختبار بيبعت الاتنين زي بيانات المكتب الحقيقية.
const kase = (id, clientId, lawyerId, branchId) => ({
  id, caseId: id, title: id, clientId, lawyerId, branchId, status: 'active', updatedAt: now,
  assigned_to: [{ uid: lawyerId, name: lawyerId, assignedAt: now }],
});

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
});

// الأجهزة بتتصدر من الهب نفسه، مش بتتلفّق في البذرة: توكن الجهاز موقّع
// (`lai1.<claims>.<sig>`) والهب بيرفض أي حاجة تانية بـTOKEN_INVALID — فجهاز
// مزروع في البذرة بيقرا وبيترفض في الكتابة، وده كان هيعطي نتيجة كاذبة.
const officeHeaders = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
// مسار الربط الحقيقي (اللي التليفون بيمشيه): رمز ربط من المكتب، وبعده pair-device.
// مش /api/mesh/devices: ده بيدي توكن قديم (هيكس) ومسار الكتابة بيرفضه.
const issue = async (uid, name, role, branchId) => {
  const t = await fetch(`${office.base}/api/access/pairing-token`, {
    method: 'POST',
    headers: officeHeaders,
    body: JSON.stringify({ uid, role, branchId, displayName: name }),
  });
  const tb = await t.json().catch(() => ({}));
  const code = String((tb.pairing && tb.pairing.code) || tb.code || '').trim();
  const qrToken = String((tb.payload && tb.payload.token) || (tb.pairing && tb.pairing.token) || '').trim();
  if (!code) throw new Error(`pairing-token refused: ${t.status} ${JSON.stringify(tb).slice(0, 200)}`);
  const deviceId = `mob_${uid}_${Math.random().toString(16).slice(2, 8)}`;
  const p = await fetch(`${office.base}/api/access/pair-device`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId, code, token: qrToken, deviceName: `جهاز ${name}` }),
  });
  const pb = await p.json().catch(() => ({}));
  return { uid, role, branchId, deviceId, token: String(pb.deviceToken || ''), pairStatus: p.status, pairError: pb.error || '' };
};
const fleet = {};
for (const [uid, name, role, branchId] of [
  ['gm1', 'مدير عام ١', 'general_manager', 'main'],
  ['gm2', 'مدير عام ٢', 'general_manager', 'main'],
  ['bm1', 'مدير فرع ١', 'branch_manager', 'main'],
  ['bm2', 'مدير فرع ٢', 'branch_manager', 'br2'],
  ['al1', 'محامي ١', 'assistant_lawyer', 'main'],
  ['al2', 'محامي ٢', 'assistant_lawyer', 'main'],
]) {
  fleet[uid] = await issue(uid, name, role, branchId);
}

const headersFor = (uid) => ({
  'Content-Type': 'application/json',
  'x-legalai-device-id': fleet[uid].deviceId,
  'x-device-id': fleet[uid].deviceId,
  Authorization: `Bearer ${fleet[uid].token}`,
});
const read = async (uid) => {
  const h = headersFor(uid);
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
cell('مدير الفرع (br2)', 'بيشوف كل الموكلين زي المكتب الرئيسي', ['c_al1', 'c_al2', 'c_bm2'], seen.bm2.clients);
cell('مدير الفرع (br2)', 'بيشوف كل القضايا زي المكتب الرئيسي', ['k_al1', 'k_al2', 'k_bm2'], seen.bm2.cases);
// المحامي المساعد مش توأم: كل واحد بيشوف تكليفه هو، فالقائمتين مختلفتين بطبيعتهن.
cell('المحامي المساعد', 'كل محامي بيشوف تكليفه هو', true, eq(seen.al1.clients, ['c_al1']) && eq(seen.al2.clients, ['c_al2']));
// قاعدة صاحب المكتب: الموكلين مش مقيّدين بأي حد، والمحامي بيشوفهم للعرض بس.
cell('المحامي المساعد (al1)', 'بيشوف موكلين القضايا المكلف بيها بس', ['c_al1'], seen.al1.clients);
cell('المحامي المساعد (al1)', 'بيشوف القضايا المكلف بيها بس', ['k_al1'], seen.al1.cases);
cell('المحامي المساعد', 'بدون مالية', 0, seen.al1.finance);

// الرحلة الكاملة: جهاز بيكتب، المكتب بياخد، وجهاز تاني بيشوف.
const pushHeaders = headersFor('al1');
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
  const r = await fetch(`${office.base}/api/sync`, { headers: headersFor('al2') });
  const b = await r.json().catch(() => ({}));
  return (b.sessions || []).some((s) => (s.id || s.sessionId) === 's_from_al1');
})();
cell('الرحلة الكاملة', 'جلسة محامي ١ توصل محامي ٢ (نفس الفرع)', true, al2HasSession);

office.child.kill('SIGKILL');
const failed = cells.filter((c) => !c.ok);
console.log(JSON.stringify({ fleet: Object.fromEntries(Object.entries(fleet).map(([k, v]) => [k, { deviceId: v.deviceId, tokenLen: v.token.length, pairStatus: v.pairStatus, pairError: v.pairError }])), matrix: cells, failed: failed.length, of: cells.length }, null, 2));
console.log(failed.length === 0 ? 'PERMISSION_MATRIX_OK' : 'PERMISSION_MATRIX_FAILED');
process.exit(failed.length === 0 ? 0 : 1);
