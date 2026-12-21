/**
 * إثباتات الملفات والتنبيهات وسبب عطل قيد الاطلاع.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { makeSeed, startSeededOffice } from '../harness.mjs';

const KEY = crypto.randomBytes(32).toString('hex');
const CH = { general_manager: 1, assistant_lawyer: 2 };
const devices = [
  { deviceId: 'pc_gm', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير', deviceName: 'كمبيوتر', isActive: true, status: 'active' },
  { deviceId: 'ph_l1', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l1', lawyerName: 'محامي ١', deviceName: 'ت١', isActive: true, status: 'active' },
  { deviceId: 'ph_l2', uid: 'u_l2', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l2', lawyerName: 'محامي ٢', deviceName: 'ت٢', isActive: true, status: 'active' },
];
const users = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_l1', username: 'l1', displayName: 'محامي ١', role: 'assistant_lawyer', branchId: 'main', isActive: true },
  { uid: 'u_l2', username: 'l2', displayName: 'محامي ٢', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];
const now = new Date().toISOString();
const seed = makeSeed({ role: 'general_manager', devices, extraUsers: users, clients: [], cases: [
  { id: 'k_l1', caseNumber: '11', title: 'قضية محامي ١', clientId: 'c1', branchId: 'main', status: 'active', assigned_to: 'u_l1', updated_at: now, updatedAt: Date.now() },
] });
seed.deviceTokenKey = KEY;
seed.reviewCases = [{ id: 'r_l1', title: 'قيد اطلاع لمحامي ١', assigned_to: [{ uid: 'u_l1' }], status: 'open', branchId: 'main', updated_at: now, updatedAt: Date.now() }];
seed.documents = [{ id: 'd_l1', name: 'مستند محامي ١', caseId: 'k_l1', branchId: 'main', has_file: true, updated_at: now, updatedAt: Date.now() }];
// ملف حقيقي على القرص أكبر من حد المزامنة المضمّنة (٨ ميجا)، عشان السيرفر
// يعرّضه كتحويل نزيل (file_transfer_id) بدل ما يبعته جوّه الحمولة.
const bigBytes = crypto.randomBytes(9 * 1024 * 1024);
const transferRoot = path.resolve(process.cwd(), '.p2p_file_transfers');
fs.mkdirSync(transferRoot, { recursive: true });
const docFile = path.join(transferRoot, `uitest-${Date.now()}.pdf`);
fs.writeFileSync(docFile, bigBytes);
seed.documents[0].file_path = docFile;
seed.documents[0].mime_type = 'application/pdf';
seed.documents[0].size_bytes = bigBytes.length;
seed.documents[0].file_size_bytes = bigBytes.length;

const mint = (d) => {
  const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: CH[d.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const b = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url');
  return `lai1.${b}.${crypto.createHmac('sha256', KEY).update(b).digest('base64url')}`;
};
const tok = Object.fromEntries(devices.map((d) => [d.deviceId, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tok[d.deviceId] || d.authToken }));
const office = await startSeededOffice({ seed, port: 4893, dataDir: `/tmp/fn-${Date.now()}` });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const deviceBase = lanIp ? `http://${lanIp}:4893` : office.base;
let failures = 0;
const check = (name, ok, detail = '') => { if (ok) console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`); else { failures += 1; console.log(`FAIL ${name} — ${detail}`); } };
const hdr = (id) => ({ Authorization: `Bearer ${tok[id]}`, 'x-legalai-device-id': id });

// ١ ملف حقيقي: تحويل كامل ثم تحميل
const bytes = crypto.randomBytes(1024);
const chunkSize = 4 * 1024 * 1024; // WEB_FILE_TRANSFER_CHUNK_BYTES
const sha = crypto.createHash('sha256').update(bytes).digest('hex');
const transferId = crypto.randomBytes(16).toString('hex'); // 32 hex: safeWebTransferId
const start = await fetch(`${deviceBase}/api/mesh/files/start`, { method: 'POST', headers: { ...hdr('ph_l1'), 'Content-Type': 'application/json' }, body: JSON.stringify({ transfer_id: transferId, size_bytes: bytes.length, chunk_size: chunkSize, chunk_count: 1, sha256: sha, record_uuid: 'd_l1', file_name: 'proof.pdf', mime_type: 'application/pdf' }) });
check('١ بدء تحويل ملف', start.status === 200, `HTTP ${start.status}`);
const put = await fetch(`${deviceBase}/api/mesh/files/${transferId}/0`, { method: 'PUT', headers: { ...hdr('ph_l1'), 'Content-Type': 'application/octet-stream', 'x-chunk-sha256': sha }, body: bytes });
check('١ب رفع الجزء', put.status === 200, `HTTP ${put.status}`);
const done = await fetch(`${deviceBase}/api/mesh/files/${transferId}/complete`, { method: 'POST', headers: { ...hdr('ph_l1'), 'Content-Type': 'application/json' }, body: '{}' });
check('١ج إتمام التحويل', done.status === 200, `HTTP ${done.status}`);

// التحميل بيمشي على مسار تاني: السيرفر بيعرّض المستند اللي ملفه على القرص
// كتحويل نزيل (file_transfer_id) جوّه حمولة المزامنة، والتحميل بيمشي عليه.
const syncOwner = await fetch(`${deviceBase}/api/sync`, { headers: hdr('ph_l1') });
const ownerPayload = await syncOwner.json().catch(() => ({}));
const ownerDoc = (Array.isArray(ownerPayload.documents) ? ownerPayload.documents : []).find((d) => String(d?.id || '') === 'd_l1');
const downloadId = String(ownerDoc?.file_transfer_id || '');
check('٢ المكتب بيعرّض المستند كتحويل نزيل لصاحبه', syncOwner.status === 200 && Boolean(downloadId), `HTTP ${syncOwner.status} id=${downloadId ? 'موجود' : 'مفقود'}`);
const asOwner = await fetch(`${deviceBase}/api/mesh/files/${downloadId}/0`, { headers: hdr('ph_l1') });
const ownerChunk = Buffer.from(await asOwner.arrayBuffer());
const ownerShaOk = crypto.createHash('sha256').update(ownerChunk).digest('hex') === crypto.createHash('sha256').update(bigBytes.subarray(0, ownerChunk.length)).digest('hex');
check('٢ب صاحب المستند بيحمّل بايتات مطابقة', asOwner.status === 200 && ownerChunk.length > 0 && ownerShaOk, `HTTP ${asOwner.status} bytes=${ownerChunk.length}`);
const asOther = await fetch(`${deviceBase}/api/mesh/files/${downloadId}/0`, { headers: hdr('ph_l2') });
const otherBody = await asOther.json().catch(() => ({}));
check('٣ محامي تاني بيترفض', asOther.status === 403, `HTTP ${asOther.status} ${otherBody?.error || ''}`);
const syncOther = await fetch(`${deviceBase}/api/sync`, { headers: hdr('ph_l2') });
const otherPayload = await syncOther.json().catch(() => ({}));
const otherSeesDoc = (Array.isArray(otherPayload.documents) ? otherPayload.documents : []).some((d) => String(d?.id || '') === 'd_l1');
check('٣ب المستند مش ظاهر لمحامي تاني في المزامنة', !otherSeesDoc, `documents=${(otherPayload.documents || []).length}`);
const asGm = await fetch(`${deviceBase}/api/mesh/files/${downloadId}/0`, { headers: hdr('pc_gm') });
check('٤ المدير بيحمّل', asGm.status === 200, `HTTP ${asGm.status}`);
try { fs.unlinkSync(docFile); } catch {}

// ٥ تنبيهات: كل حساب بياخد تنبيهاته
const feedL1 = await (await fetch(`${deviceBase}/api/notifications/feed`, { headers: hdr('ph_l1') })).json();
const feedL2 = await (await fetch(`${deviceBase}/api/notifications/feed`, { headers: hdr('ph_l2') })).json();
const textL2 = JSON.stringify(feedL2.items || []);
check('٥ تنبيهات محامي ١ ما بتوصلش لمحامي ٢', !textL2.includes('r_l1') && !textL2.includes('k_l1'), `items=${(feedL2.items || []).length}`);
check('٥ب تنبيهات محامي ١ عنده هو', Array.isArray(feedL1.items));

// ٦ سبب عطل قيد الاطلاع: نفس التوكن من لوب-باك ومن الشبكة
const viaLoopback = await (await fetch(`${office.base}/api/sync`, { headers: hdr('ph_l2') })).json();
const viaLan = await (await fetch(`${deviceBase}/api/sync`, { headers: hdr('ph_l2') })).json();
const loopLeak = JSON.stringify(viaLoopback.reviewCases || []).includes('r_l1');
const lanLeak = JSON.stringify(viaLan.reviewCases || []).includes('r_l1');
check('٦ من اللوب-باك الطلب بيتعامل كإنه المكتب (وده سبب الفشل)', loopLeak === true, `leak=${loopLeak}`);
check('٦ب من الشبكة الفلتر بيشتغل', lanLeak === false, `leak=${lanLeak}`);

office.stop();
if (failures) { console.log(`FILES_NOTICES_FAILED ${failures}`); process.exit(1); }
console.log('FILES_NOTICES_OK');
