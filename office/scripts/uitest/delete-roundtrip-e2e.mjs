/**
 * الحذف من المكتب وسجل لسه على التليفون: المكتب بيحذف موكل، والتليفون اللي لسه
 * معاه نسخة قديمة بيعمل مزامنة — السجل ما يرجعش، والتليفون بيعرف إنه اتحذف.
 */
import { startOffice } from './harness.mjs';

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
const pair = async (uid) => {
  const t = await fetch(`${office.base}/api/access/pairing-token`, { method: 'POST', headers: H, body: JSON.stringify({ uid }) });
  const tb = await t.json();
  const deviceId = `mob_${uid}`;
  const p = await fetch(`${office.base}/api/access/pair-device`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId, code: tb.pairing?.code, token: tb.payload?.token }) });
  return { deviceId, token: (await p.json()).deviceToken };
};
const gm = await pair('gm1');
const al = await pair('al1');
const auth = (d) => ({ ...H, Authorization: `Bearer ${d.token}`, 'x-legalai-device-id': d.deviceId, 'x-device-id': d.deviceId });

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
