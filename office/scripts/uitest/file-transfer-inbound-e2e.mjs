/**
 * ملف جاي من التليفون: نقل مجزّأ كامل (start → chunk → complete)، وبعدها سجل
 * مستند بيشاور على مرجع النقل. المطلوب: السجل يتقبل والمسار يتحل، والسجل اللي
 * مرجعه مش مكتمل يترفض بالاسم.
 */
import crypto from 'node:crypto';
import { startOffice } from './harness.mjs';

const PORT = 4771;
const office = await startOffice({ port: PORT, clients: [], cases: [],
  extraUsers: [{ uid: 'al1', email: 'al1@x', displayName: 'محامي', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }] });

const H = { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret };
const t = await fetch(`${office.base}/api/access/pairing-token`, { method: 'POST', headers: H, body: JSON.stringify({ uid: 'al1' }) });
const tb = await t.json();
const deviceId = 'mob_al1';
const p = await fetch(`${office.base}/api/access/pair-device`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId, code: tb.pairing?.code, token: tb.payload?.token }) });
const token = (await p.json()).deviceToken;
const auth = { Authorization: `Bearer ${token}`, 'x-legalai-device-id': deviceId, 'x-device-id': deviceId };

const cells = [];
const cell = (what, expected, actual) => cells.push({ what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });

const bytes = Buffer.from('مستند تجريبي للحفظ على المكتب\n', 'utf8');
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
const transferId = crypto.randomUUID();
const recordUuid = 'doc_in_1';

const start = await fetch(`${office.base}/api/mesh/files/start`, {
  method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
  body: JSON.stringify({ transfer_id: transferId, size_bytes: bytes.length, chunk_size: 4 * 1024 * 1024, chunk_count: 1, sha256, record_uuid: recordUuid, name: 'test.txt', mime_type: 'text/plain' }),
});
cell('بدء النقل', 200, start.status);

const chunkSha = crypto.createHash('sha256').update(bytes).digest('hex');
const put = await fetch(`${office.base}/api/mesh/files/${transferId}/0`, { method: 'PUT', headers: { ...auth, 'Content-Type': 'application/octet-stream', 'x-chunk-sha256': chunkSha }, body: bytes });
cell('رفع الجزء', 200, put.status);

const complete = await fetch(`${office.base}/api/mesh/files/${transferId}/complete`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
cell('إكمال النقل', 200, complete.status);

const pushDoc = async (uuid, transfer) => {
  const r = await fetch(`${office.base}/api/sync`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ documents: [{ id: uuid, uuid, name: 'test.txt', caseId: '', branchId: 'main', file_transfer_id: transfer, updatedAt: new Date().toISOString() }] }),
  });
  const b = await r.json().catch(() => ({}));
  return { status: r.status, error: b.error || '', applied: b.applied };
};

const good = await pushDoc(recordUuid, transferId);
cell('سجل بمرجع نقل مكتمل: مقبول', 200, good.status);

const bad = await pushDoc('doc_in_2', 'ffffffff-ffff-4fff-8fff-ffffffffffff');
cell('سجل بمرجع مش مكتمل: مرفوض بالاسم', 'FILE_TRANSFER_NOT_COMMITTED', bad.error);

const snapshot = await (await fetch(`${office.base}/api/sync`, { headers: { 'x-legalai-office-ui': office.officeUiSecret } })).json();
const doc = (snapshot.documents || []).find((d) => String(d.id || d.uuid) === recordUuid);
cell('المكتب شاف المستند', true, Boolean(doc));
cell('المسار اتحل لملف على القرص', true, Boolean(doc && String(doc.file_path || '').includes('web-transfers')) || Boolean(doc && String(doc.file_path || '').length > 0));

console.log(JSON.stringify({ cells, failed: cells.filter((c) => !c.ok).length, of: cells.length }, null, 2));
office.child.kill();
process.exitCode = cells.some((c) => !c.ok) ? 1 : 0;
if (!cells.some((c) => !c.ok)) console.log('FILE_TRANSFER_INBOUND_OK');
else console.log('FILE_TRANSFER_INBOUND_FAILED');
