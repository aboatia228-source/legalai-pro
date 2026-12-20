/**
 * الحذف من المكتب وسجل لسه على التليفون: المكتب بيحذف موكل، والتليفون اللي لسه
 * معاه نسخة قديمة بيعمل مزامنة — السجل ما يرجعش، والتليفون بيعرف إنه اتحذف.
 */
import { startOffice, pairDevice } from './harness.mjs';

const PORT = 4789;
const now = new Date().toISOString();
const later = new Date(Date.now() + 60_000).toISOString();
const office = await startOffice({ port: PORT,
  clients: [{ id: 'c1', clientId: 'c1', name: 'موكل', lawyerId: 'al1', branchId: 'main', status: 'active', updatedAt: now }],
  cases: [],
  extraUsers: [
    { uid: 'gm1', email: 'gm1@x', displayName: 'الرئيس', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: [] },
    { uid: 'al1', email: 'al1@x', displayName: 'محامي', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
  ] });
const H = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
const gm = await pairDevice(office, { uid: 'gm1', role: 'general_manager', deviceId: 'mob_gm1' });
const al = await pairDevice(office, { uid: 'al1', role: 'assistant_lawyer', deviceId: 'mob_al1' });
const auth = (d) => d.headers;

const cells = [];
const cell = (what, expected, actual) => cells.push({ what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });

// المكتب بيحذف الموكل
const del = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: auth(gm), body: JSON.stringify({ clients: [{ id: 'c1', isDeleted: true, deletedAt: now, updatedAt: now }] }) });
cell('حذف المكتب نجح', 200, del.status);

// التليفون اللي لسه معاه نسخة قديمة (بوقت أحدث) بيحاول يرفعها
const stale = await fetch(`${office.base}/api/sync`, { method: 'POST', headers: auth(al), body: JSON.stringify({ clients: [{ id: 'c1', clientId: 'c1', name: 'موكل', lawyerId: 'al1', branchId: 'main', status: 'active', updatedAt: later }] }) });
const staleBody = await stale.json().catch(() => ({}));
cell('الدفع ما كسرش', 200, stale.status);

const snap = await (await fetch(`${office.base}/api/sync`, { headers: auth(al) })).json();
cell('الموكل ما رجعش', false, (snap.clients || []).some((c) => String(c.id) === 'c1'));
const knowsDeleted = Boolean((snap.deletedIds || {}).c1) || Boolean((snap.tombstones || {}).c1) || Boolean((snap.deleted_clients || []).length);
cell('التليفون عرف إنه اتحذف', true, knowsDeleted);

console.log(JSON.stringify({ cells, failed: cells.filter((c) => !c.ok).length, of: cells.length, staleRefused: staleBody.refused || null, echoed: staleBody.echoedDeletions }, null, 2));
office.child.kill();
process.exitCode = cells.some((c) => !c.ok) ? 1 : 0;
if (!cells.some((c) => !c.ok)) console.log('DELETE_ROUNDTRIP_OK');
else console.log('DELETE_ROUNDTRIP_FAILED');
