/**
 * إثباتات فرع fix/sec-16:
 * ١) سياسة الحفظ: قضية مسجّلة / موكل مسجّل / مجلد مستندات عامة، مع تسجيل بيانات
 *    الملف ومساره في المخزن، ورفض أي مسار مش مسجّل أو خارج الجذور أو لينك رمزي.
 * ٢) جهاز محامي عبر loopback مش بياخد سلطة المكتب.
 * ٣) جهاز مكتب مالوش قناة بيمزامن، والاستثناء مش بيتفتح لأي صف بيقول office.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { makeSeed, startSeededOffice } from '../harness.mjs';

const KEY = crypto.randomBytes(32).toString('hex');
const CH = { general_manager: 1, assistant_lawyer: 2, office: 0 };
const nowIso = new Date().toISOString();
const users = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_off', username: 'office', displayName: 'جهاز المكتب', role: 'office', branchId: 'main', isActive: true },
  { uid: 'u_l1', username: 'l1', displayName: 'محامي ١', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];
const devices = [
  { deviceId: 'pc_gm', uid: 'u_gm', role: 'general_manager', branchId: 'main', isActive: true, status: 'active' },
  { deviceId: 'ph_l1', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', isActive: true, status: 'active' },
  { deviceId: 'pc_office', uid: 'u_off', role: 'office', branchId: 'main', isActive: true, status: 'active' },
  { deviceId: 'pc_ghost', uid: 'u_ghost', role: 'office', branchId: 'main', isActive: true, status: 'active' },
  { deviceId: 'pc_revoked', uid: 'u_off', role: 'office', branchId: 'main', isActive: false, status: 'revoked' },
];
const seed = makeSeed({ role: 'general_manager', devices, extraUsers: users, clients: [], cases: [] });
seed.deviceTokenKey = KEY;

const mint = (d, over = {}) => {
  const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: CH[d.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex'), ...over };
  const b = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url');
  return `lai1.${b}.${crypto.createHmac('sha256', KEY).update(b).digest('base64url')}`;
};
const tok = Object.fromEntries(devices.map((d) => [d.deviceId, mint(d)]));
const ghostTok = mint({ deviceId: 'pc_ghost', uid: 'u_ghost', role: 'office', branchId: 'main' });
const wrongRoleTok = mint({ deviceId: 'pc_office', uid: 'u_off', role: 'office', branchId: 'main' }, { r: 'general_manager' });
const tamperedTok = `${tok.pc_office.slice(0, -4)}AAAA`;
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tok[d.deviceId] || d.authToken }));

const homeRoot = path.join(os.homedir(), `save16-${Date.now()}`);
fs.mkdirSync(homeRoot, { recursive: true });
const outsideRoot = `/tmp/save16-outside-${Date.now()}`;
fs.mkdirSync(outsideRoot, { recursive: true });
const generalRoot = path.join(homeRoot, 'General');
const caseDir = path.join(homeRoot, 'قضية ١٦');
const clientDir = path.join(homeRoot, 'موكل ١٦');
fs.mkdirSync(caseDir, { recursive: true });
fs.mkdirSync(clientDir, { recursive: true });
seed.cases = [{ id: 'c16', caseNumber: '1616', title: 'قضية ١٦', dir: caseDir, branchId: 'main', status: 'active', updated_at: nowIso, updatedAt: Date.now() }];
seed.clients = [{ id: 'cl16', name: 'موكل ١٦', folder_path: clientDir, branchId: 'main', updated_at: nowIso, updatedAt: Date.now() }];
process.env.LEGALAI_GENERAL_DOCS_DIR = generalRoot;

const dataDir = `/tmp/save16-data-${Date.now()}`;
const office = await startSeededOffice({ seed, port: 4956, dataDir });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const loop = office.base;
const lan = lanIp ? `http://${lanIp}:4956` : office.base;
const storePath = path.join(dataDir, '.office_sync_db.json');
const readStore = () => { try { return JSON.parse(fs.readFileSync(storePath, 'utf8')); } catch { return {}; } };
const docs = () => (Array.isArray(readStore().documents) ? readStore().documents : []);
const docAt = (p) => docs().find((d) => String(d.file_path || '') === p);
const log = [];
const check = (name, ok, detail = '') => { log.push({ name, ok, detail, at: new Date().toISOString() }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
const call = async (base, method, p, headers = {}, body) => {
  const r = await fetch(`${base}${p}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const text = await r.text(); let parsed = {}; try { parsed = JSON.parse(text); } catch {}
  log.push({ request: `${method} ${p}`, base: base === loop ? 'loop' : 'lan', status: r.status, body: text.slice(0, 300) });
  return { status: r.status, body: parsed, text };
};
const ui = { 'x-legalai-office-ui': office.officeUiSecret };
const hdr = (id, token) => ({ Authorization: `Bearer ${token || tok[id]}`, 'x-legalai-device-id': id });
const pdf = Buffer.from('%PDF-1.4\n% save-policy-16\n');
const b64 = `data:application/pdf;base64,${pdf.toString('base64')}`;
const cat = path.join('1 - مستندات وأدلة الدعوى', 'محاضر الجلسات والخبراء');

// ١-٣ واجهة المكتب تحفظ في مجلد القضية، والملف والبيانات بيتسجلوا
const casePath = path.join(caseDir, cat, 'p16_محضر.pdf');
const s1 = await call(loop, 'POST', '/api/documents/save-file', ui, { id: 'p16', fileName: 'محضر.pdf', categoryId: 'minutes', caseDir, contentBase64: b64, sizeBytes: pdf.length });
const rec = docAt(casePath);
check('١ واجهة المكتب بتحفظ في مجلد القضية', s1.status === 200 && String(s1.body.filePath || '') === casePath && fs.existsSync(casePath), `HTTP ${s1.status} path=${s1.body.filePath || ''}`);
check('٢ البايتات اللي على القرص هي نفسها', fs.existsSync(casePath) && Buffer.compare(fs.readFileSync(casePath), pdf) === 0, `bytes=${fs.existsSync(casePath) ? fs.readFileSync(casePath).length : 0}`);
check('٣ بيانات المستند ومساره اتسجلوا في المخزن', Boolean(rec) && rec.document_target === 'case' && rec.saved_by_source === 'office' && rec.case_no === '1616' && /^[a-f0-9]{64}$/.test(String(rec.sha256 || '')), `record=${rec ? `${rec.document_target}/${rec.case_no}/${rec.saved_by_source}` : 'مفيش'}`);

// ٤-٥ محامي عبر loopback وعبر الشبكة: مفيش سلطة مكتب، ومفيش أثر
const lawLoop = await call(loop, 'POST', '/api/documents/save-file', hdr('ph_l1'), { id: 'lawloop', fileName: 'من-المحامي.pdf', caseDir, contentBase64: b64 });
check('٤ محامي عبر loopback مرفوض من الحفظ', lawLoop.status === 403 && lawLoop.body.error === 'DOCUMENT_SAVE_OFFICE_ONLY', `HTTP ${lawLoop.status} ${lawLoop.body.error || ''}`);
const lawLan = await call(lan, 'POST', '/api/documents/save-file', hdr('ph_l1'), { id: 'lawlan', fileName: 'من-المحامي.pdf', caseDir, contentBase64: b64 });
check('٥ محامي من الشبكة مرفوض، ومفيش ملف ولا سجل', lawLan.status === 403 && !fs.existsSync(path.join(caseDir, cat, 'lawlan_من-المحامي.pdf')) && !docAt(path.join(caseDir, cat, 'lawlan_من-المحامي.pdf')), `HTTP ${lawLan.status}`);

// ٦ جهاز مكتب مالوش قناة: المزامنة شغالة
const offSync = await call(lan, 'POST', '/api/sync', hdr('pc_office'), { cases: [], clients: [] });
check('٦ جهاز مكتب مالوش قناة بيمزامن', offSync.status === 200 && offSync.body.success === true, `HTTP ${offSync.status} success=${offSync.body.success}`);

// ٧ صف بيقول office من غير حساب مكتبي: مش بياخد الاستثناء
const ghost = await call(lan, 'POST', '/api/sync', { Authorization: `Bearer ${ghostTok}`, 'x-legalai-device-id': 'pc_ghost' }, { cases: [], clients: [] });
check('٧ صف office بلا حساب مكتبي مرفوض', ghost.status === 401 || ghost.status === 403, `HTTP ${ghost.status} ${ghost.body.error || ''}`);

// ٨ الإلغاء لسه بيمنع جهاز المكتب
const revoked = await call(lan, 'POST', '/api/sync', hdr('pc_revoked'), { cases: [], clients: [] });
check('٨ جهاز مكتب موقوف مرفوض', revoked.status === 401 && revoked.body.error === 'DEVICE_REVOKED', `HTTP ${revoked.status} ${revoked.body.error || ''}`);

// ٩ التوقيع لسه بيتفحص
const tampered = await call(lan, 'POST', '/api/sync', { Authorization: `Bearer ${tamperedTok}`, 'x-legalai-device-id': 'pc_office' }, { cases: [], clients: [] });
check('٩ توكن متلاعب فيه مرفوض', tampered.status === 401 || tampered.status === 403, `HTTP ${tampered.status} ${tampered.body.error || ''}`);

// ١٠ الدور من سجلات المكتب مش من التوكن
const wrongRole = await call(lan, 'POST', '/api/sync', { Authorization: `Bearer ${wrongRoleTok}`, 'x-legalai-device-id': 'pc_office' }, { cases: [], clients: [] });
check('١٠ دور مخالف للسجل مرفوض', wrongRole.status === 401 || wrongRole.status === 403, `HTTP ${wrongRole.status} ${wrongRole.body.error || ''}`);

// ١١-١٣ المستندات العامة ومجلد مش مسجل
const genPath = path.join(generalRoot, 'gen16_gen.pdf');
const gen = await call(loop, 'POST', '/api/documents/save-file', ui, { id: 'gen16', fileName: 'gen.pdf', contentBase64: b64 });
check('١١ المستندات العامة بتروح لمجلدها المستقل', gen.status === 200 && String(gen.body.filePath || '') === genPath && fs.existsSync(genPath) && docAt(genPath)?.document_target === 'general', `HTTP ${gen.status} path=${gen.body.filePath || ''}`);
const unreg = await call(loop, 'POST', '/api/documents/save-file', ui, { id: 'unreg16', fileName: 'x.pdf', caseDir: path.join(homeRoot, 'مش مسجل'), contentBase64: b64 });
check('١٢ مجلد مش مسجل مرفوض', unreg.status === 403 && unreg.body.error === 'DOCUMENT_PATH_NOT_REGISTERED' && !fs.existsSync(path.join(homeRoot, 'مش مسجل')), `HTTP ${unreg.status} ${unreg.body.error || ''}`);
const out = await call(loop, 'POST', '/api/documents/save-file', ui, { id: 'out16', fileName: 'x.pdf', caseDir: outsideRoot, contentBase64: b64 });
check('١٣ مسار برّه الجذور مرفوض', out.status === 403 && fs.readdirSync(outsideRoot).length === 0, `HTTP ${out.status} outside=${fs.readdirSync(outsideRoot).join(',') || 'فاضي'}`);

const failed = log.filter((r) => r.ok === false).length;
fs.writeFileSync('/tmp/save-policy-16.log.json', JSON.stringify(log, null, 2));
console.log(`\nسجل: ${log.length} سطر في /tmp/save-policy-16.log.json`);
console.log(failed === 0 ? 'SAVE_POLICY_16_OK' : `SAVE_POLICY_16_FAILED ${failed}`);
try { fs.rmSync(homeRoot, { recursive: true, force: true }); fs.rmSync(outsideRoot, { recursive: true, force: true }); } catch {}
office.stop();
process.exit(failed === 0 ? 0 : 1);
