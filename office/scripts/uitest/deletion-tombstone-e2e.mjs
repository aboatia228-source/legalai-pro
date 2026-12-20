/**
 * الحذف من التليفون: سجل المكتب ما شافهوش خالص واتحذف على التليفون — لازم
 * يتسجل طمبستون عند المكتب وما يرجعش. وحذف سجل المكتب عنده بيفضل زي ما هو.
 * وحذف بدون نوع لسجل مش موجود ما بيسجّلش طمبستون (مش باب تزوير).
 */
import { startOffice } from './harness.mjs';

const PORT = 4783;
const now = new Date().toISOString();
const office = await startOffice({ port: PORT,
  clients: [{ id: 'c1', clientId: 'c1', name: 'موكل', lawyerId: 'al1', branchId: 'main', status: 'active', updatedAt: now }],
  cases: [{ id: 'k1', caseId: 'k1', no: '1', title: 'قضية', clientId: 'c1', lawyerId: 'al1', branchId: 'main', status: 'active', updatedAt: now }],
  extraUsers: [
    { uid: 'gm1', email: 'gm1@x', displayName: 'الرئيس', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: [] },
    { uid: 'al1', email: 'al1@x', displayName: 'محامي', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
  ] });
const H = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
const pair = async (uid) => {
  const t = await fetch(`${office.base}/api/access/pairing-token`, { method: 'POST', headers: H, body: JSON.stringify({ uid }) });
  const tb = await t.json();
  const deviceId = `mob_${uid}`;
  const p = await fetch(`${office.base}/api/access/pair-device`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId, code: tb.pairing?.code, token: tb.payload?.token }) });
  return { deviceId, token: (await p.json()).deviceToken };
};
const al1 = await pair('al1');
const gm1 = await pair('gm1');
const auth = { ...H, Authorization: `Bearer ${al1.token}`, 'x-legalai-device-id': al1.deviceId, 'x-device-id': al1.deviceId };
const push = async (body) => {
  const r = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: auth, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const snapshot = async () => (await fetch(`${office.base}/api/sync`, { headers: H })).json();

const cells = [];
const cell = (what, expected, actual) => cells.push({ what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });

// 1) حذف مطبوع لسجل المكتب ما شافهوش
await push({ deleted_cases: [{ id: 'k_never', deletedAt: now }] });
let snap = await snapshot();
cell('طمبستون لسجل ما وصلش المكتب', true, Boolean((snap.tombstones || {}).k_never));
cell('السجل مش موجود في القضايا', false, (snap.cases || []).some((c) => String(c.id) === 'k_never'));

// 2) حذف عادي لسجل المكتب عنده — من المكتب، لأن المحامي ما بيحذفش (قاعدة صاحبه)
const gmAuth = { ...H, Authorization: `Bearer ${gm1.token}`, 'x-legalai-device-id': gm1.deviceId, 'x-device-id': gm1.deviceId };
const gmPush = async (body) => {
  const r = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: gmAuth, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
await gmPush({ cases: [{ id: 'k1', isDeleted: true, deletedAt: now, updatedAt: now }] });
snap = await snapshot();
cell('حذف سجل موجود: السجل مشي من القائمة', false, (snap.cases || []).some((c) => String(c.id) === 'k1'));

// 3) تزوير: حذف بدون نوع لسجل مش موجود ما بيسجّلش طمبستون
await push({ deletedIds: { k_forged: now } });
snap = await snapshot();
cell('حذف بدون نوع لسجل مجهول مرفوض', false, Boolean((snap.tombstones || {}).k_forged) || Boolean((snap.deletedIds || {}).k_forged));

console.log(JSON.stringify({ cells, failed: cells.filter((c) => !c.ok).length, of: cells.length }, null, 2));
office.child.kill();
process.exitCode = cells.some((c) => !c.ok) ? 1 : 0;
if (!cells.some((c) => !c.ok)) console.log('DELETION_TOMBSTONE_OK');
else console.log('DELETION_TOMBSTONE_FAILED');
