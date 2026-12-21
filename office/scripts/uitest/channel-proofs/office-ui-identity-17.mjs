/**
 * إثباتات هوية واجهة المكتب (fix/sec-17):
 * - السر الصحيح على اتصال محلي = المكتب، حتى لو الطلب شايل x-legalai-device-id
 *   أو Bearer token (واجهة المكتب بتبعت معرّفها المخزّن).
 * - معرّف الجهاز لوحده ما يثبتش المكتب، وما بيتجاوزش التحقق من السر.
 * - لو إثبات المكتب غلط أو ناقص، الطلب بيرجع للتحقق المعتاد (جهاز/توكن/دور).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { makeSeed, startSeededOffice, sleep } from '../harness.mjs';

const home = `/tmp/oui17-${Date.now()}`;
fs.mkdirSync(home, { recursive: true });
const caseDir = path.join(home, 'قضية ١٧');
fs.mkdirSync(caseDir, { recursive: true });
delete process.env.LEGALAI_GENERAL_DOCS_DIR;
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [] });
const KEY = crypto.randomBytes(32).toString('hex');
seed.deviceTokenKey = KEY;
const mint = (payload) => {
  const body = Buffer.from(JSON.stringify({ v: 1, b: 'main', iat: Date.now(), n: crypto.randomBytes(9).toString('hex'), ...payload }), 'utf8').toString('base64url');
  return `lai1.${body}.${crypto.createHmac('sha256', KEY).update(body).digest('base64url')}`;
};
const officeDeviceToken = mint({ d: 'pc_local', u: 'u_ui', r: 'general_manager', c: 1 });
seed.lawyerDevices = seed.lawyerDevices.map((d) => (d.deviceId === 'pc_local' ? { ...d, authToken: officeDeviceToken } : d));
seed.cases = [{ id: 'c17', caseNumber: '1717', title: 'قضية ١٧', dir: caseDir, branchId: 'main', status: 'active', updated_at: new Date().toISOString(), updatedAt: Date.now() }];
const dataDir = `/tmp/oui17-data-${Date.now()}`;
const office = await startSeededOffice({ seed, port: 4965, dataDir });
await fetch(`${office.base}/api/access/whoami`).catch(() => {});
let secret = '';
for (let i = 0; i < 40; i += 1) {
  const f = path.join(dataDir, '.office_ui_secret');
  if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; }
  await sleep(250);
}
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const lan = lanIp ? `http://${lanIp}:4965` : office.base;
const readStore = () => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, '.office_sync_db.json'), 'utf8')); } catch { return {}; } };
const docAt = (p) => (Array.isArray(readStore().documents) ? readStore().documents : []).find((d) => String(d.file_path || '') === p);
const log = [];
const check = (name, ok, detail = '') => { log.push({ name, ok, detail, at: new Date().toISOString() }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
const bytes = Buffer.from('هوية المكتب ١٧', 'utf8');
const b64 = `data:application/pdf;base64,${bytes.toString('base64')}`;
const save = async (base, headers, id) => {
  const r = await fetch(`${base}/api/documents/save-file`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ id, fileName: `${id}.pdf`, contentBase64: b64, caseDir }),
  });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, body: j };
};
const cat = path.join('1 - مستندات وأدلة الدعوى', 'مستندات عامة');

try {
  const a = await save(office.base, { 'x-legalai-office-ui': secret }, 'oui1');
  check('١ السر لوحده = المكتب', a.status === 200 && docAt(path.join(caseDir, cat, 'oui1_oui1.pdf'))?.saved_by_source === 'office', `HTTP ${a.status} src=${docAt(path.join(caseDir, cat, 'oui1_oui1.pdf'))?.saved_by_source || '-'}`);
  const b = await save(office.base, { 'x-legalai-office-ui': secret, 'x-legalai-device-id': 'pc_local' }, 'oui2');
  check('٢ السر + معرّف جهاز مربوط = المكتب', b.status === 200 && docAt(path.join(caseDir, cat, 'oui2_oui2.pdf'))?.saved_by_source === 'office', `HTTP ${b.status} src=${docAt(path.join(caseDir, cat, 'oui2_oui2.pdf'))?.saved_by_source || '-'}`);
  const c = await save(office.base, { 'x-legalai-office-ui': secret, Authorization: `Bearer ${officeDeviceToken}` }, 'oui3');
  check('٣ السر + Bearer = المكتب', c.status === 200 && docAt(path.join(caseDir, cat, 'oui3_oui3.pdf'))?.saved_by_source === 'office', `HTTP ${c.status} src=${docAt(path.join(caseDir, cat, 'oui3_oui3.pdf'))?.saved_by_source || '-'}`);
  const d = await save(office.base, { 'x-legalai-office-ui': secret, 'x-legalai-device-id': 'pc_local', Authorization: `Bearer ${officeDeviceToken}` }, 'oui4');
  check('٤ السر + معرّف جهاز + Bearer = المكتب', d.status === 200 && docAt(path.join(caseDir, cat, 'oui4_oui4.pdf'))?.saved_by_source === 'office', `HTTP ${d.status} src=${docAt(path.join(caseDir, cat, 'oui4_oui4.pdf'))?.saved_by_source || '-'}`);
  const e = await save(office.base, { 'x-legalai-device-id': 'pc_local' }, 'oui5');
  check('٥ معرّف جهاز لوحده مش إثبات مكتب', e.status === 403 && e.body.error === 'DOCUMENT_SAVE_OFFICE_ONLY' && !fs.existsSync(path.join(caseDir, cat, 'oui5_oui5.pdf')), `HTTP ${e.status} ${e.body.error || ''}`);
  const f = await save(office.base, { 'x-legalai-office-ui': 'f'.repeat(48), 'x-legalai-device-id': 'pc_local' }, 'oui6');
  check('٦ سر غلط ما بيتجاوزش التحقق', f.status === 403 && !fs.existsSync(path.join(caseDir, cat, 'oui6_oui6.pdf')), `HTTP ${f.status} ${f.body.error || ''}`);
  const g = await save(office.base, { Authorization: `Bearer ${officeDeviceToken}`, 'x-legalai-device-id': 'pc_local' }, 'oui7');
  const gRec = docAt(path.join(caseDir, cat, 'oui7_oui7.pdf'));
  check('٧ من غير سر: بيرجع للتحقق المعتاد (جهاز) مش مكتب', g.status === 200 && gRec?.saved_by_source === 'device', `HTTP ${g.status} src=${gRec?.saved_by_source || '-'}`);
  const h = await save(lan, { Authorization: `Bearer ${officeDeviceToken}`, 'x-legalai-device-id': 'pc_local' }, 'oui8');
  const hRec = docAt(path.join(caseDir, cat, 'oui8_oui8.pdf'));
  check('٨ نفس التوكن من الشبكة جهاز مش مكتب', h.status === 200 && hRec?.saved_by_source === 'device', `HTTP ${h.status} src=${hRec?.saved_by_source || '-'}`);
} finally {
  office.stop();
}
const failed = log.filter((r) => r.ok === false).length;
fs.writeFileSync('/tmp/office-ui-identity-17.log.json', JSON.stringify(log, null, 2));
console.log(failed === 0 ? 'OFFICE_UI_IDENTITY_17_OK' : `OFFICE_UI_IDENTITY_17_FAILED ${failed}`);
try { fs.rmSync(home, { recursive: true, force: true }); } catch {}
process.exit(failed === 0 ? 0 : 1);
