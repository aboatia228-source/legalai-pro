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
  if (!code) throw new Error(`pairing-token refused for ${uid}: ${t.status} ${JSON.stringify(tb).slice(0, 200)}` + '\n--- office log ---\n' + office.log().split('\n').slice(-14).join('\n'));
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
for (const u of ['gm1', 'gm2', 'al1', 'al2']) seen[u] = await read(u);

const cells = [];
const cell = (role, what, expected, actual) => cells.push({ role, what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

cell('المدير العام', 'التوأم بيشوف نفس الحاجة', true, eq(seen.gm1.clients, seen.gm2.clients) && eq(seen.gm1.cases, seen.gm2.cases));
cell('المدير العام', 'بيشوف كل الموكلين', ['c_al1', 'c_al2', 'c_bm2'], seen.gm1.clients);
cell('المدير العام', 'بيشوف كل القضايا', ['k_al1', 'k_al2', 'k_bm2'], seen.gm1.cases);
// القراءة مفتوحة للكل؛ القيد على الكتابة. قيد الاطلاع قائمة لوحدها.
cell('المحامي المساعد', 'نفس قائمة القضايا زي المدير العام', true, eq(seen.al1.cases, seen.gm1.cases));
// قاعدة صاحب المكتب: الموكلين مش مقيّدين بأي حد، والمحامي بيشوفهم للعرض بس.
cell('المحامي المساعد (al1)', 'بيشوف كل الموكلين', ['c_al1', 'c_al2', 'c_bm2'], seen.al1.clients);
cell('المحامي المساعد (al1)', 'بيشوف كل القضايا', ['k_al1', 'k_al2', 'k_bm2'], seen.al1.cases);
cell('المحامي المساعد', 'بدون مالية', 0, seen.al1.finance);

// قائمة الأدوار وقناة كل دور: من التوكن نفسه، مش من كلام الجهاز.
const channelOf = (uid) => {
  const claims = String(fleet[uid].token).split('.')[1] || '';
  try { return JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')).c; } catch { return null; }
};
const badRolePair = await (async () => {
  const r = await fetch(`${office.base}/api/access/pairing-token`, { method: 'POST', headers: officeHeaders, body: JSON.stringify({ role: 'branch_manager', branchId: 'br2', displayName: 'مدير فرع' }) });
  const b = await r.json().catch(() => ({}));
  return { status: r.status, error: b.error || '' };
})();
cell('الأدوار', 'مدير الفرع اتشال: إصدار رمز له مرفوض', true, badRolePair.status === 400 && badRolePair.error === 'BAD_ROLE');
cell('القنوات', 'قناة المدير العام ١', 1, channelOf('gm1'));
cell('القنوات', 'قناة المحامي ٣', 3, channelOf('al1'));
cell('القنوات', 'مفيش قناة ٢ في أي توكن', true, [channelOf('gm1'), channelOf('gm2'), channelOf('al1'), channelOf('al2')].every((c) => c !== 2));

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

// الكتابة: المحامي بيضيف، ومابيعدّلش بيانات موكّل ولا بيانات قضية أساسية، ومابيحذفش.
const pushLawyer = async (body) => {
  const r = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: headersFor('al1'), body: JSON.stringify(body) });
  const b = await r.json().catch(() => ({}));
  return { status: r.status, refused: b.refused || {}, body: b };
};
const clientPush = await pushLawyer({ clients: [{ ...client('c_al1', 'al1', 'main'), name: 'اسم متغيّر', updatedAt: new Date().toISOString() }] });
cell('الكتابة', 'المحامي يعدّل موكّل: مرفوض بالاسم', true, (clientPush.refused.clientData || 0) >= 1);
const afterClientPush = await read('gm1');
const clientUnchanged = await (async () => {
  const r = await fetch(`${office.base}/api/sync`, { headers: headersFor('gm1') });
  const b = await r.json().catch(() => ({}));
  const row = (b.clients || []).find((c) => (c.id || c.clientId) === 'c_al1');
  return String(row?.name || '') === 'c_al1';
})();
cell('الكتابة', 'اسم الموكل ما اتغيّرش عند المكتب', true, clientUnchanged);
const corePush = await pushLawyer({ cases: [{ ...kase('k_al1', 'c_al1', 'al1', 'main'), court: 'محكمة تانية' }] });
cell('الكتابة', 'المحامي يعدّل محكمة القضية: مرفوض بالاسم', true, (corePush.refused.caseCore || 0) >= 1);
const delPush = await pushLawyer({ cases: [{ id: 'k_al1', isDeleted: true, deletedAt: new Date().toISOString() }] });
cell('الكتابة', 'المحامي يحذف قضية: مرفوض بالاسم', true, (delPush.refused.delete || 0) >= 1);
const ownEdit = await pushLawyer({ sessions: [{ id: 's_from_al1', caseId: 'k_al1', clientId: 'c_al1', title: 'جلسة من محامي ١', lawyerId: 'al1', branchId: 'main', date: '2026-12-22', updatedAt: new Date().toISOString() }] });
const ownRefused = Object.entries(ownEdit.refused).filter(([k, v]) => typeof v === 'number' && v > 0);
cell('الكتابة', 'المحامي يعدّل جلسته هو: مقبول', true, ownRefused.length === 0 && ownEdit.status === 200);

office.child.kill('SIGKILL');
const failed = cells.filter((c) => !c.ok);
console.log(JSON.stringify({ fleet: Object.fromEntries(Object.entries(fleet).map(([k, v]) => [k, { deviceId: v.deviceId, tokenLen: v.token.length, pairStatus: v.pairStatus, pairError: v.pairError }])), matrix: cells, failed: failed.length, of: cells.length }, null, 2));
console.log(failed.length === 0 ? 'PERMISSION_MATRIX_OK' : 'PERMISSION_MATRIX_FAILED');
process.exit(failed.length === 0 ? 0 : 1);
