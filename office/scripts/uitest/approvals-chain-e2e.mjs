/**
 * سلسلة الاعتماد من الآخر: جهازين بيعدّلوا نفس السجل، الاتنين بيتسجلوا كمقترحين،
 * القائمة بتفتح مراجعة واحدة بالنسختين مع اسم صاحبها وجهازها، المكتب بيعتمد
 * واحدة، والجهاز التاني بيعرف القرار من my-reviews وبياخد نسخة المكتب.
 */
import { startOffice, pairDevice } from './harness.mjs';

const PORT = 4765;
const now = new Date().toISOString();
const old = new Date(Date.now() - 3600_000).toISOString();
const kase = { id: 'k1', caseId: 'k1', title: 'قضية', clientId: 'c1', lawyerId: 'al1', branchId: 'main', court: 'محكمة أ', status: 'active', updatedAt: now };

const office = await startOffice({ port: PORT,
  clients: [{ id: 'c1', clientId: 'c1', name: 'موكل', lawyerId: 'al1', branchId: 'main', status: 'active', updatedAt: now }],
  cases: [kase],
  extraUsers: [
    { uid: 'gm1', email: 'gm1@x', displayName: 'الرئيس', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: [] },
    { uid: 'al1', email: 'al1@x', displayName: 'محامي ١', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
    { uid: 'al2', email: 'al2@x', displayName: 'محامي ٢', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
  ] });

const H = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
const al1 = await pairDevice(office, { uid: 'al1', deviceId: 'mob_al1' });
const al2 = await pairDevice(office, { uid: 'al2', deviceId: 'mob_al2' });
const headers = (d) => ({ 'Content-Type': 'application/json', 'x-legalai-device-id': d.deviceId, 'x-device-id': d.deviceId, Authorization: `Bearer ${d.token}` });

// جهازين بيبعتوا نفس السجل بنسخة أقدم من نسخة المكتب: تعارض
const pushConflict = async (d, title) => {
  // تعديل على حقل مش أساسي: المحامي مسموح يعدّله، والتعارض بييجي من النسخة الأقدم.
  const r = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: headers(d), body: JSON.stringify({ cases: [{ ...kase, title, updatedAt: old }] }) });
  const b = await r.json().catch(() => ({}));
  console.log('PUSH', JSON.stringify({ status: r.status, refused: b.refused, rejected: b.rejected, reasons: b.rejectedReasons, applied: b.applied, underReview: b.underReview, conflicts: b.conflicts }));
  return { status: r.status, rejected: b.rejected || 0, conflicts: (b.rejectedReasons || []).filter((x) => x.error === 'OFFICE_IS_MASTER').length };
};
// المكتب بيثبّت نسخته الأول (بدون هوية جهاز) عشان النسختين الجايين من
// الجهازين يبقوا أقدم منها، والاتنين يتعارضوا مع المكتب.
const officeHeaders = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
await fetch(`${office.base}/api/sync`, { method: 'POST', headers: officeHeaders, body: JSON.stringify({ cases: [{ ...kase, title: 'نسخة المكتب', updatedAt: new Date().toISOString() }] }) });

const p1 = await pushConflict(al1, 'عنوان من جهاز ١');
const p2 = await pushConflict(al2, 'عنوان من جهاز ٢');

const cells = [];
const cell = (what, expected, actual) => cells.push({ what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });

cell('الدفع ما اترفضش بسبب التعارض', true, p1.status === 200 && p2.status === 200);
cell('التعارض رجع للجهاز باسمه', true, p1.conflicts >= 1 && p2.conflicts >= 1);

const reviews = await (await fetch(`${office.base}/api/sync/reviews`, { headers: { 'x-legalai-office-ui': office.officeUiSecret } })).json();
const open = (reviews.reviews || []).find((r) => r.id === 'k1');
cell('مراجعة واحدة اتفتحت للسجل', true, Boolean(open));
cell('النسختين الاتنين موجودين', 2, (open?.candidates || []).length);
cell('كل نسخة معاها جهازها', true, (open?.candidates || []).every((c) => String(c.deviceId || '').startsWith('mob_')));

const approve = await fetch(`${office.base}/api/sync/reviews/decide`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret },
  body: JSON.stringify({ collection: 'cases', id: 'k1', decision: 'approve', approveDeviceId: al1.deviceId }),
});
cell('المكتب اعتمد نسخة جهاز ١', 200, approve.status);

const mine1 = await (await fetch(`${office.base}/api/sync/my-reviews`, { headers: headers(al1) })).json();
const mine2 = await (await fetch(`${office.base}/api/sync/my-reviews`, { headers: headers(al2) })).json();
cell('جهاز ١ عرف إن تعديله اتحسم', true, (mine1.decided || []).length >= 1);
cell('جهاز ٢ عرف إن تعديله اتحسم', true, (mine2.decided || []).length >= 1);

// إعادة نفس التعديل من نفس الجهاز ما تفتحش مراجعة تانية
await pushConflict(al2, 'عنوان من جهاز ٢');
const after = await (await fetch(`${office.base}/api/sync/reviews`, { headers: { 'x-legalai-office-ui': office.officeUiSecret } })).json();
cell('إعادة الإرسال ما عملتش مراجعة جديدة', 0, (after.reviews || []).filter((r) => r.id === 'k1').length);

console.log(JSON.stringify({ cells, failed: cells.filter((c) => !c.ok).length, of: cells.length }, null, 2));
office.child.kill();
process.exitCode = cells.some((c) => !c.ok) ? 1 : 0;
if (!cells.some((c) => !c.ok)) console.log('APPROVALS_CHAIN_OK');
else console.log('APPROVALS_CHAIN_FAILED');
