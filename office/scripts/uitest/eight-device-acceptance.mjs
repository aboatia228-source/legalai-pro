/**
 * قبول التسليم: جهاز المكتب + ثمانية أجهزة مربوطة (تلاتة مكتب، تلاتة رئيس،
 * اتنين محامي) على نفس المكتب، وكل خلية بتتقاس على رد الهب نفسه.
 *
 * اللي بيتقاس: الربط لكل دور، القراءة لكل جهاز، رفض المحامي بالاسم وتعديله
 * لنفسه، سلسلة الاعتماد بجهازين على نفس الحقل، ملف جاي من تليفون، حذف المكتب
 * ووصوله للتليفون، ومصروف ميداني جاي من تليفون محامي. وبعدهم مسح انحدار:
 * ورقة الموكل المطبوعة (بجدول الجلسات)، مسار الإشعارات، ومسار المتصفح الحكومي.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { startOffice } from './harness.mjs';

const PORT = 4797;
const now = new Date().toISOString();
const later = new Date(Date.now() + 60_000).toISOString();
const old = new Date(Date.now() - 3600_000).toISOString();

const client = (id, lawyerId, branchId = 'main') => ({ id, clientId: id, name: id, lawyerId, branchId, status: 'active', updatedAt: now });
const kase = (id, clientId, lawyerId) => ({
  id, caseId: id, title: id, clientId, lawyerId, branchId: 'main', court: 'محكمة أ', status: 'active', updatedAt: now,
  assigned_to: [{ uid: lawyerId, name: lawyerId, assignedAt: now }],
});

const office = await startOffice({
  port: PORT,
  clients: [client('c_off', 'off1'), client('c_al1', 'al1'), client('c_al2', 'al2'), client('c_del', 'al1')],
  cases: [kase('k_al1', 'c_al1', 'al1'), kase('k_al2', 'c_al2', 'al2')],
  extraUsers: ['off1', 'off2', 'off3', 'gm1', 'gm2', 'gm3', 'al1', 'al2'].map((uid) => ({
    uid, email: `${uid}@x`, displayName: uid,
    role: uid.startsWith('off') ? 'office' : uid.startsWith('gm') ? 'general_manager' : 'assistant_lawyer',
    branchId: 'main', disabled: false, deviceIds: [],
  })),
});

const OFFICE = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
const cells = [];
const cell = (what, expected, actual) => cells.push({ what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });

// ---- ١) الربط: كل جهاز بيمشي مسار التليفون الحقيقي (رمز ربط → pair-device)
const pair = async (uid, role) => {
  const t = await fetch(`${office.base}/api/access/pairing-token`, { method: 'POST', headers: OFFICE, body: JSON.stringify({ uid, role, branchId: 'main', displayName: uid }) });
  const tb = await t.json().catch(() => ({}));
  const deviceId = `dev_${uid}`;
  const code = String(tb.pairing?.code || tb.code || '');
  const p = await fetch(`${office.base}/api/access/pair-device`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId, code, token: tb.payload?.token, deviceName: uid }) });
  const pb = await p.json().catch(() => ({}));
  return { uid, deviceId, token: String(pb.deviceToken || ''), pairStatus: p.status, pairError: pb.error || '' };
};
const ROLES = { off1: 'office', off2: 'office', off3: 'office', gm1: 'general_manager', gm2: 'general_manager', gm3: 'general_manager', al1: 'assistant_lawyer', al2: 'assistant_lawyer' };
const fleet = {};
for (const [uid, role] of Object.entries(ROLES)) fleet[uid] = await pair(uid, role);

const H = (uid) => ({ 'Content-Type': 'application/json', 'x-legalai-device-id': fleet[uid].deviceId, 'x-device-id': fleet[uid].deviceId, Authorization: `Bearer ${fleet[uid].token}` });
const ids = (list) => (list || []).map((x) => x.id || x.clientId || x.caseId).sort();
const read = async (uid) => {
  const r = await fetch(`${office.base}/api/sync`, { headers: H(uid) });
  const b = await r.json().catch(() => ({}));
  return { status: r.status, clients: ids(b.clients), cases: ids(b.cases), finance: (b.financeTransactions || []).length, field: (b.fieldExpenses || []).length, body: b };
};
const push = async (uid, body) => {
  const r = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: H(uid), body: JSON.stringify(body) });
  const b = await r.json().catch(() => ({}));
  return { status: r.status, refused: b.refused || {}, rejectedReasons: b.rejectedReasons || [], body: b };
};

cell('ربط: الثمانية أجهزة كلهم خدوا توكن', 8, Object.values(fleet).filter((f) => f.token.length > 20).length);
cell('ربط: تلاتة مكتب', 3, ['off1', 'off2', 'off3'].filter((u) => fleet[u].token.length > 20).length);
cell('ربط: تلاتة رئيس', 3, ['gm1', 'gm2', 'gm3'].filter((u) => fleet[u].token.length > 20).length);
cell('ربط: اتنين محامي', 2, ['al1', 'al2'].filter((u) => fleet[u].token.length > 20).length);

// ---- ٢) القراءة: كل جهاز بيقرا بنجاح، والقوائم كاملة زي قاعدة المكتب
const seen = {};
for (const uid of Object.keys(fleet)) seen[uid] = await read(uid);
cell('قراءة: كل الأجهزة الثمانية رجعوا 200', 8, Object.values(seen).filter((s) => s.status === 200).length);
cell('قراءة: جهاز المكتب شايف كل الموكلين', ['c_al1', 'c_al2', 'c_del', 'c_off'], seen.off1.clients);
cell('قراءة: جهاز الرئيس شايف كل الموكلين', ['c_al1', 'c_al2', 'c_del', 'c_off'], seen.gm2.clients);
cell('قراءة: جهاز المحامي شايف كل الموكلين', ['c_al1', 'c_al2', 'c_del', 'c_off'], seen.al2.clients);
cell('قراءة: المحامي بدون مالية', 0, seen.al1.finance);
cell('قراءة: جهاز المكتب بدون تكرار في القوائم', true, new Set(seen.off1.clients).size === seen.off1.clients.length);

// ---- ٣) كتابة المحامي: الرفض بالاسم، وتعديله لنفسه مقبول
const refuseClient = await push('al1', { clients: [{ ...client('c_al1', 'al1'), name: 'اسم متغيّر', updatedAt: later }] });
cell('كتابة: تعديل موكّل مرفوض بالاسم', true, (refuseClient.refused.clientData || 0) >= 1);
const refuseCore = await push('al1', { cases: [{ ...kase('k_al1', 'c_al1', 'al1'), court: 'محكمة تانية', updatedAt: later }] });
cell('كتابة: تعديل محكمة القضية مرفوض بالاسم', true, (refuseCore.refused.caseCore || 0) >= 1);
const refuseDelete = await push('al1', { cases: [{ id: 'k_al1', isDeleted: true, deletedAt: now, updatedAt: later }] });
cell('كتابة: حذف قضية مرفوض بالاسم', true, (refuseDelete.refused.delete || 0) >= 1);
const ownSession = await push('al1', { sessions: [{ id: 's_al1', caseId: 'k_al1', clientId: 'c_al1', title: 'جلسة محامي ١', lawyerId: 'al1', branchId: 'main', date: '2026-12-22', updatedAt: now }] });
cell('كتابة: المحامي يضيف جلسته — مقبول', 200, ownSession.status);
cell('كتابة: المحامي يضيف جلسته — مفيش رفض', 0, Object.values(ownSession.refused).filter((v) => typeof v === 'number' && v > 0).length);
const otherSees = await read('al2');
cell('كتابة: جلسة محامي ١ وصلت محامي ٢', true, (otherSees.body.sessions || []).some((s) => (s.id || s.sessionId) === 's_al1'));

// ---- ٤) مصروف ميداني جاي من تليفون محامي
// التليفون بيبعته حركة مالية بعلامة جهاز تليفون، والمكتب هو اللي بيقراها في
// قائمة المصروفات (server.ts:3070)؛ والتليفون ما بيستقبلهاش رجع (قرار المكتب:
// قائمة المصروفات على التليفون محلية، والمكتب هو اللي بيقرا الكل).
const expense = await push('al1', { financeTransactions: [{ id: 'fe_al1', type: 'expense', scope: 'field', created_by_uid: 'al1', device_type: 'mobile', amount: 120, branchId: 'main', note: 'مواصلات', date: '2026-12-20', updatedAt: now }] });
cell('مصروف ميداني: الدفع من التليفون ما كسرش', 200, expense.status);
const officeAfterExpense = await (await fetch(`${office.base}/api/sync`, { headers: OFFICE })).json();
cell('مصروف ميداني: وصل المكتب', true, (officeAfterExpense.fieldExpenses || []).some((e) => String(e.id) === 'fe_al1'));
const al1AfterExpense = await read('al1');
cell('مصروف ميداني: التليفون ما بيستقبلش المصروفات رجع (قرار المكتب)', false, (al1AfterExpense.body.fieldExpenses || []).some((e) => String(e.id) === 'fe_al1'));
const al2AfterExpense = await read('al2');
cell('مصروف ميداني: محامي تاني ما بيشوفهوش', false, (al2AfterExpense.body.fieldExpenses || []).some((e) => String(e.id) === 'fe_al1'));

// ---- ٥) سلسلة الاعتماد: جهازين على نفس الحقل
await fetch(`${office.base}/api/sync`, { method: 'POST', headers: OFFICE, body: JSON.stringify({ cases: [{ ...kase('k_al2', 'c_al2', 'al2'), title: 'نسخة المكتب', updatedAt: new Date().toISOString() }] }) });
const stale1 = await push('al1', { cases: [{ ...kase('k_al2', 'c_al2', 'al2'), title: 'عنوان من جهاز ١', updatedAt: old }] });
const stale2 = await push('al2', { cases: [{ ...kase('k_al2', 'c_al2', 'al2'), title: 'عنوان من جهاز ٢', updatedAt: old }] });
cell('اعتماد: النسختين اترفضوا كتعارض مع المكتب', true,
  stale1.rejectedReasons.filter((x) => x.error === 'OFFICE_IS_MASTER').length >= 1 &&
  stale2.rejectedReasons.filter((x) => x.error === 'OFFICE_IS_MASTER').length >= 1);
const reviews = await (await fetch(`${office.base}/api/sync/reviews`, { headers: { 'x-legalai-office-ui': office.officeUiSecret } })).json();
const openReview = (reviews.reviews || []).find((r) => r.id === 'k_al2');
cell('اعتماد: مراجعة واحدة للسجل', true, Boolean(openReview));
cell('اعتماد: النسختين مع أجهزتهم', 2, (openReview?.candidates || []).length);
cell('اعتماد: كل نسخة معاها جهازها', true, (openReview?.candidates || []).every((c) => String(c.deviceId || '').startsWith('dev_')));
const decide = await fetch(`${office.base}/api/sync/reviews/decide`, {
  method: 'POST', headers: OFFICE, body: JSON.stringify({ collection: 'cases', id: 'k_al2', decision: 'approve', approveDeviceId: fleet.al1.deviceId }),
});
cell('اعتماد: المكتب اعتمد نسخة جهاز ١', 200, decide.status);
const mine1 = await (await fetch(`${office.base}/api/sync/my-reviews`, { headers: H('al1') })).json();
const mine2 = await (await fetch(`${office.base}/api/sync/my-reviews`, { headers: H('al2') })).json();
cell('اعتماد: الجهازين عرفوا القرار', true, (mine1.decided || []).length >= 1 && (mine2.decided || []).length >= 1);

// ---- ٦) ملف جاي من تليفون: نقل مجزّأ ثم سجل مستند
const bytes = Buffer.from('مستند قبول التسليم\n', 'utf8');
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
const transferId = crypto.randomUUID();
const docId = 'doc_accept_1';
const authAl2 = { ...H('al2') };
await fetch(`${office.base}/api/mesh/files/start`, { method: 'POST', headers: { ...authAl2, 'Content-Type': 'application/json' }, body: JSON.stringify({ transfer_id: transferId, size_bytes: bytes.length, chunk_size: 4 * 1024 * 1024, chunk_count: 1, sha256, record_uuid: docId, name: 'accept.txt', mime_type: 'text/plain' }) });
await fetch(`${office.base}/api/mesh/files/${transferId}/0`, { method: 'PUT', headers: { ...authAl2, 'Content-Type': 'application/octet-stream', 'x-chunk-sha256': sha256 }, body: bytes });
const complete = await fetch(`${office.base}/api/mesh/files/${transferId}/complete`, { method: 'POST', headers: { ...authAl2, 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
cell('ملف وارد: النقل اكتمل', 200, complete.status);
const docOk = await push('al2', { documents: [{ id: docId, uuid: docId, name: 'accept.txt', caseId: '', branchId: 'main', file_transfer_id: transferId, updatedAt: now }] });
cell('ملف وارد: سجل بمرجع مكتمل مقبول', 200, docOk.status);
const docBad = await push('al2', { documents: [{ id: 'doc_accept_2', uuid: 'doc_accept_2', name: 'x.txt', caseId: '', branchId: 'main', file_transfer_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', updatedAt: now }] });
cell('ملف وارد: مرجع ناقص مرفوض بالاسم', 'FILE_TRANSFER_NOT_COMMITTED', docBad.body.error || '');
const officeDocs = await (await fetch(`${office.base}/api/sync`, { headers: OFFICE })).json();
const storedDoc = (officeDocs.documents || []).find((d) => String(d.id || d.uuid) === docId);
cell('ملف وارد: المكتب شاف المستند ومساره', true, Boolean(storedDoc && String(storedDoc.file_path || '').length > 0));

// ---- ٧) حذف المكتب ووصوله للتليفون
const del = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: OFFICE, body: JSON.stringify({ clients: [{ id: 'c_del', isDeleted: true, deletedAt: now, updatedAt: now }] }) });
cell('حذف: المكتب حذف موكل', 200, del.status);
const stalePush = await push('al1', { clients: [{ ...client('c_del', 'al1'), updatedAt: later }] });
cell('حذف: دفع نسخة قديمة ما كسرش', 200, stalePush.status);
const al1AfterDelete = await read('al1');
cell('حذف: السجل ما رجعش للتليفون', false, al1AfterDelete.clients.includes('c_del'));
cell('حذف: التليفون عرف بالحذف', true,
  Boolean((al1AfterDelete.body.tombstones || {}).c_del) || Boolean((al1AfterDelete.body.deletedIds || {}).c_del) || Boolean((al1AfterDelete.body.deleted_clients || []).length));

// ---- ٨) مسح الانحدار: الإشعارات، المتصفح الحكومي، ورقة الموكل المطبوعة
const feed = await fetch(`${office.base}/api/notifications/feed`, { headers: H('gm1') });
const feedBody = await feed.json().catch(() => null);
cell('انحدار: مسار الإشعارات بيرد لجهاز مربوط', 200, feed.status);
cell('انحدار: الإشعارات قائمة', true, Array.isArray(feedBody) || Array.isArray(feedBody?.notices) || Array.isArray(feedBody?.items));

const govPrivate = await fetch(`${office.base}/api/gov-proxy?url=${encodeURIComponent('http://127.0.0.1:9/x')}`);
cell('انحدار: المتصفح الحكومي بيرفض عنوان داخلي (SSRF)', true, govPrivate.status >= 400 && govPrivate.status < 500);
const govPublic = await fetch(`${office.base}/api/gov-proxy?url=${encodeURIComponent('https://moj.gov.eg')}`);
cell('انحدار: المتصفح الحكومي بيرد على موقع حكومي', true, govPublic.status < 500);

const prints = spawnSync(process.execPath, ['scripts/uitest/document-prints-proof.mjs'], { cwd: process.cwd(), encoding: 'utf8', timeout: 180_000 });
const printOut = `${prints.stdout || ''}${prints.stderr || ''}`;
const printTail = printOut.trim().split('\n').filter((l) => l.trim()).slice(-10).join(' | ').slice(0, 900);
cell('انحدار: ورقة الموكل المطبوعة فيها جدول الجلسات', 'DOC_PRINTS_OK', printOut.includes('DOC_PRINTS_OK') ? 'DOC_PRINTS_OK' : printTail);

const failed = cells.filter((c) => !c.ok);
const byRole = (prefix) => cells.filter((c) => c.what.startsWith(prefix));
const table = {
  devices: Object.fromEntries(Object.entries(fleet).map(([u, f]) => [u, { role: ROLES[u], deviceId: f.deviceId, tokenLen: f.token.length, pairStatus: f.pairStatus }])),
  groups: {
    'الربط': byRole('ربط'), 'القراءة': byRole('قراءة'), 'الكتابة': byRole('كتابة'),
    'المصروف الميداني': byRole('مصروف'), 'الاعتماد': byRole('اعتماد'), 'الملف الوارد': byRole('ملف'),
    'الحذف': byRole('حذف'), 'الانحدار': byRole('انحدار'),
  },
  cells, failed: failed.length, of: cells.length,
};
console.log(JSON.stringify(table, null, 2));
console.log(failed.length === 0 ? `EIGHT_DEVICE_ACCEPTANCE_OK ${cells.length}/${cells.length}` : `EIGHT_DEVICE_ACCEPTANCE_FAILED ${cells.length - failed.length}/${cells.length}`);
office.child.kill('SIGKILL');
process.exit(failed.length === 0 ? 0 : 1);
