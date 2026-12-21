/**
 * إثباتات البنود ٢-١٠ من دفعة الأمان.
 * معيار النجاح: مش بس ٤٠١/٤٠٣، لازم إثبات إن الأثر نفسه ما حصلش:
 * مفيش ملف اتكتب، مفيش مخزون اتغيّر، مفيش اتصال خارجي، مفيش كود ربط اتولد.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { makeSeed, startSeededOffice } from '../harness.mjs';

const KEY = crypto.randomBytes(32).toString('hex');
const CH = { general_manager: 1, assistant_lawyer: 2 };
const nowIso = new Date().toISOString();
const devices = [
  { deviceId: 'pc_gm', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير', deviceName: 'كمبيوتر', isActive: true, status: 'active' },
  { deviceId: 'ph_l1', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l1', lawyerName: 'محامي ١', deviceName: 'ت١', isActive: true, status: 'active' },
];
const users = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_l1', username: 'l1', displayName: 'محامي ١', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];
const seed = makeSeed({ role: 'general_manager', devices, extraUsers: users, clients: [], cases: [] });
seed.deviceTokenKey = KEY;
seed.pairingTokens = [{ code: 'LIVE-1', role: 'assistant_lawyer', branchId: 'main', displayName: 'محامي جديد', email: '', uid: 'u_new', hubUrl: 'http://10.0.0.5:5050', expiresAt: new Date(Date.now() + 3600_000).toISOString(), createdAt: nowIso, usedAt: null, deviceId: null, token: 'x' }];
seed.aiConfig = { provider: 'ollama', baseUrl: 'http://127.0.0.1:5999', model: 'probe-model' };
const mint = (d) => { const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: CH[d.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const b = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url'); return `lai1.${b}.${crypto.createHmac('sha256', KEY).update(b).digest('base64url')}`; };
const tok = Object.fromEntries(devices.map((d) => [d.deviceId, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tok[d.deviceId] }));

const aiHits = [];
const fake = http.createServer((req, res) => {
  let b = ''; req.on('data', (c) => { b += c; });
  req.on('end', () => {
    aiHits.push({ url: String(req.url || ''), method: String(req.method || '') });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (String(req.url || '').startsWith('/api/tags')) return res.end(JSON.stringify({ models: [{ name: 'probe-model' }] }));
    return res.end(JSON.stringify({ response: 'رد الاختبار', message: { role: 'assistant', content: 'رد الاختبار' }, model: 'probe-model', done: true }));
  });
});
await new Promise((r) => fake.listen(5999, '127.0.0.1', r));

// مجلدات الحفظ: قضية مسجّلة، موكل مسجّل، ومجلد مستندات عامة مستقل.
const homeRoot = path.join(os.homedir(), `sec-probe-${Date.now()}`);
fs.mkdirSync(homeRoot, { recursive: true });
const outsideRoot = `/tmp/sec-outside-${Date.now()}`;
fs.mkdirSync(outsideRoot, { recursive: true });
const generalRoot = path.join(homeRoot, 'General');
const caseDir = path.join(homeRoot, 'قضية مسجلة ١');
const clientDir = path.join(homeRoot, 'موكل مسجل ١');
const symlinkCaseDir = path.join(homeRoot, 'قضية لينك');
for (const d of [caseDir, clientDir, symlinkCaseDir]) fs.mkdirSync(d, { recursive: true });
// لينك رمزي جوّه القضية بيشاور برّه الجذور
try { fs.symlinkSync(outsideRoot, path.join(symlinkCaseDir, '1 - مستندات وأدلة الدعوى')); } catch {}
const symlinkDir = path.join(homeRoot, 'link-out');
try { fs.symlinkSync(outsideRoot, symlinkDir); } catch {}
seed.cases = [
  { id: 'c_reg', caseNumber: '777', title: 'قضية مسجلة', dir: caseDir, branchId: 'main', status: 'active', updated_at: nowIso, updatedAt: Date.now() },
  { id: 'c_link', caseNumber: '888', title: 'قضية لينك', dir: symlinkCaseDir, branchId: 'main', status: 'active', updated_at: nowIso, updatedAt: Date.now() },
];
seed.clients = [{ id: 'cl_reg', name: 'موكل مسجل', folder_path: clientDir, branchId: 'main', updated_at: nowIso, updatedAt: Date.now() }];
process.env.LEGALAI_GENERAL_DOCS_DIR = generalRoot;

const dataDir = `/tmp/secbatch-${Date.now()}`;
const office = await startSeededOffice({ seed, port: 4913, dataDir });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const loop = office.base;
const lan = lanIp ? `http://${lanIp}:4913` : office.base;
const storePath = path.join(dataDir, '.office_sync_db.json');
const readStore = () => { try { return JSON.parse(fs.readFileSync(storePath, 'utf8')); } catch { return {}; } };
const pairingCount = () => (Array.isArray(readStore().pairingTokens) ? readStore().pairingTokens.length : 0);
const aiModel = () => String(readStore()?.aiConfig?.model || '');
const log = [];
const check = (name, ok, detail = '') => { log.push({ name, ok, detail, at: new Date().toISOString() }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
const call = async (base, method, p, headers = {}, body) => {
  const r = await fetch(`${base}${p}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const text = await r.text(); let parsed = {}; try { parsed = JSON.parse(text); } catch {}
  log.push({ request: `${method} ${p}`, base: base === loop ? 'loop' : 'lan', status: r.status, body: text.slice(0, 300) });
  return { status: r.status, body: parsed, text };
};
const ui = { 'x-legalai-office-ui': office.officeUiSecret };
const hdr = (id) => ({ Authorization: `Bearer ${tok[id]}`, 'x-legalai-device-id': id });
const bytes = Buffer.from('مستند فحص', 'utf8').toString('base64');

// ── بند ٢: ai/config
const before2 = aiModel();
const a2anon = await call(lan, 'POST', '/api/ai/config', {}, { model: 'hacked-anon' });
check('٢-أ مجهول من الشبكة مرفوض', a2anon.status === 403, `HTTP ${a2anon.status} ${a2anon.body.error || ''}`);
check('٢-ب المخزون ما اتغيّرش', aiModel() === before2, `model=${aiModel()}`);
const a2loop = await call(loop, 'POST', '/api/ai/config', {}, { model: 'hacked-loop' });
check('٢-ج مجهول من اللوب-باك مرفوض', a2loop.status === 403, `HTTP ${a2loop.status}`);
const a2law = await call(lan, 'POST', '/api/ai/config', hdr('ph_l1'), { model: 'hacked-lawyer' });
check('٢-د محامي مرفوض', a2law.status === 403, `HTTP ${a2law.status}`);
check('٢-هـ المخزون لسه ما اتغيّرش بعد المحاولتين', aiModel() === before2, `model=${aiModel()}`);
const a2ui = await call(loop, 'POST', '/api/ai/config', ui, { model: 'office-model' });
check('٢-و واجهة المكتب بتغيّر', a2ui.status === 200 && aiModel() === 'office-model', `HTTP ${a2ui.status} model=${aiModel()}`);

// ── بند ٣: /api/ai
const hitsBefore3 = aiHits.length;
const a3anon = await call(lan, 'POST', '/api/ai', {}, { prompt: 'اكتب' });
check('٣-أ مجهول مرفوض', a3anon.status === 401, `HTTP ${a3anon.status}`);
check('٣-ب مفيش اتصال بالمزوّد', aiHits.length === hitsBefore3, `hits=${aiHits.length - hitsBefore3}`);
const a3ui = await call(loop, 'POST', '/api/ai', ui, { prompt: 'اكتب' });
check('٣-ج واجهة المكتب بتولّد', a3ui.status === 200 && aiHits.length > hitsBefore3, `HTTP ${a3ui.status} hits=${aiHits.length - hitsBefore3}`);

// ── بند ٤: ai/status
const hitsBefore4 = aiHits.length;
const a4anon = await call(lan, 'GET', '/api/ai/status');
check('٤-أ مجهول مرفوض', a4anon.status === 401, `HTTP ${a4anon.status}`);
check('٤-ب مفيش اتصال خارجي', aiHits.length === hitsBefore4, `hits=${aiHits.length - hitsBefore4}`);
const a4ui = await call(loop, 'GET', '/api/ai/status', ui);
check('٤-ج واجهة المكتب بتقرا الحالة', a4ui.status === 200 && aiHits.length > hitsBefore4, `HTTP ${a4ui.status} hits=${aiHits.length - hitsBefore4}`);

// ── بند ٥: ai/retry
const retryFile = path.join(dataDir, 'ai-retry-request');
try { fs.unlinkSync(retryFile); } catch {}
const a5anon = await call(lan, 'POST', '/api/ai/retry', {}, {});
check('٥-أ مجهول مرفوض', a5anon.status === 401, `HTTP ${a5anon.status}`);
check('٥-ب مفيش ملف اتكتب', !fs.existsSync(retryFile), `exists=${fs.existsSync(retryFile)}`);
const a5ui = await call(loop, 'POST', '/api/ai/retry', ui, {});
check('٥-ج واجهة المكتب بتكتب الطلب', a5ui.status === 200 && fs.existsSync(retryFile), `HTTP ${a5ui.status} exists=${fs.existsSync(retryFile)}`);

// ── بند ٦: branches
const b6anon = await call(lan, 'GET', '/api/access/branches');
const b6loop = await call(loop, 'GET', '/api/access/branches');
const b6law = await call(lan, 'GET', '/api/access/branches', hdr('ph_l1'));
const b6ui = await call(loop, 'GET', '/api/access/branches', ui);
check('٦-أ مجهول شبكة مرفوض', b6anon.status === 401, `HTTP ${b6anon.status}`);
check('٦-ب مجهول لوب-باك مرفوض', b6loop.status === 401, `HTTP ${b6loop.status}`);
check('٦-ج محامي بيقرا', b6law.status === 200, `HTTP ${b6law.status}`);
check('٦-د واجهة المكتب بتقرا', b6ui.status === 200, `HTTP ${b6ui.status}`);

// ── بند ٧: pairing-token
const p7before = pairingCount();
const p7anon = await call(loop, 'POST', '/api/access/pairing-token', {}, { role: 'assistant_lawyer', branchId: 'main' });
check('٧-أ مجهول لوب-باك مرفوض بالاسم', p7anon.status === 403 && p7anon.body.error === 'PAIRING_REQUIRES_GENERAL_MANAGER', `HTTP ${p7anon.status} ${p7anon.body.error || ''}`);
check('٧-ب مفيش كود اتولد', pairingCount() === p7before, `before=${p7before} after=${pairingCount()}`);
const p7law = await call(lan, 'POST', '/api/access/pairing-token', hdr('ph_l1'), { role: 'assistant_lawyer', branchId: 'main' });
check('٧-ج محامي مرفوض', p7law.status === 403, `HTTP ${p7law.status}`);
const p7ui = await call(loop, 'POST', '/api/access/pairing-token', ui, { role: 'assistant_lawyer', branchId: 'main' });
check('٧-د واجهة المكتب بتصدر كود', p7ui.status === 200 && pairingCount() === p7before + 1, `HTTP ${p7ui.status} before=${p7before} after=${pairingCount()}`);
const p7gm = await call(lan, 'POST', '/api/access/pairing-token', hdr('pc_gm'), { role: 'assistant_lawyer', branchId: 'main' });
check('٧-هـ المدير العام على جهازه لسه بيصدر', p7gm.status === 200 && pairingCount() === p7before + 2, `HTTP ${p7gm.status} after=${pairingCount()}`);

// ── بند ٨: mesh/config
const m8anon = await call(lan, 'GET', '/api/mesh/config');
const m8ui = await call(loop, 'GET', '/api/mesh/config', ui);
const m8gm = await call(lan, 'GET', '/api/mesh/config', hdr('pc_gm'));
check('٨-أ مجهول بياخد رد مختصر', m8anon.status === 200 && !m8anon.body.interfaces && !m8anon.body.config?.meshIp, `HTTP ${m8anon.status} keys=${Object.keys(m8anon.body).join(',')} config=${Object.keys(m8anon.body.config || {}).join(',')}`);
check('٨-ب واجهة المكتب بتاخد الرد الكامل', m8ui.status === 200 && Boolean(m8ui.body.interfaces), `HTTP ${m8ui.status} hasInterfaces=${Boolean(m8ui.body.interfaces)}`);
check('٨-ج المدير العام بياخد الرد الكامل', m8gm.status === 200 && Boolean(m8gm.body.interfaces), `HTTP ${m8gm.status}`);

// ── بند ٩: pairing-tokens
const p9anon = await call(loop, 'GET', '/api/access/pairing-tokens');
const p9lan = await call(lan, 'GET', '/api/access/pairing-tokens');
const p9law = await call(lan, 'GET', '/api/access/pairing-tokens', hdr('ph_l1'));
const p9ui = await call(loop, 'GET', '/api/access/pairing-tokens', ui);
const p9gm = await call(lan, 'GET', '/api/access/pairing-tokens', hdr('pc_gm'));
const leaked = (r) => /"code"\s*:/.test(r.text) || /"hubUrl"\s*:/.test(r.text) || /LIVE-1/.test(r.text);
check('٩-أ مجهول لوب-باك مرفوض', p9anon.status === 403, `HTTP ${p9anon.status}`);
check('٩-ب مجهول شبكة مرفوض', p9lan.status === 403, `HTTP ${p9lan.status}`);
check('٩-ج محامي مرفوض', p9law.status === 403, `HTTP ${p9law.status}`);
check('٩-د مفيش كود ولا uid ولا hubUrl في أي رد مرفوض', !leaked(p9anon) && !leaked(p9lan) && !leaked(p9law), `leak=${leaked(p9anon) || leaked(p9lan) || leaked(p9law)}`);
check('٩-هـ واجهة المكتب بتقرا الأكواد', p9ui.status === 200 && /LIVE-1/.test(p9ui.text), `HTTP ${p9ui.status}`);
check('٩-و المدير العام بيقرا الأكواد', p9gm.status === 200 && /LIVE-1/.test(p9gm.text), `HTTP ${p9gm.status}`);

// ── بند ١٠: save-file (سياسة الحفظ الجديدة: قضية / موكل / مستندات عامة)
const docsInStore = () => (Array.isArray(readStore().documents) ? readStore().documents : []);
const docByPath = (p) => docsInStore().find((d) => String(d.file_path || '') === p);
const saveBody = (id, target) => ({ ...target, id, fileName: `${id}.txt`, contentBase64: bytes });
const pathOf = (r) => String(r.body.filePath || '');
const caseCat = path.join('1 - مستندات وأدلة الدعوى', 'مستندات عامة');

// أ) واجهة المكتب تحفظ في مجلد قضية مسجّلة
const uiCasePath = path.join(caseDir, caseCat, 'ui1_ui1.txt');
const s10ui = await call(loop, 'POST', '/api/documents/save-file', ui, saveBody('ui1', { caseDir }));
check('١٠-أ واجهة المكتب بتحفظ في مجلد القضية', s10ui.status === 200 && pathOf(s10ui) === uiCasePath && fs.existsSync(uiCasePath), `HTTP ${s10ui.status} path=${pathOf(s10ui)}`);
check('١٠-ب المستند اتسجل في المخزن', Boolean(docByPath(uiCasePath)) && docByPath(uiCasePath).document_target === 'case' && docByPath(uiCasePath).saved_by_source === 'office' && /^[a-f0-9]{64}$/.test(String(docByPath(uiCasePath).sha256 || '')), `doc=${docByPath(uiCasePath) ? docByPath(uiCasePath).document_target + '/' + docByPath(uiCasePath).saved_by_source : 'مفيش'}`);

// ب) المدير العام من الشبكة على نفس القضية
const gmCasePath = path.join(caseDir, caseCat, 'gm1_gm1.txt');
const s10gm = await call(lan, 'POST', '/api/documents/save-file', hdr('pc_gm'), saveBody('gm1', { caseDir }));
check('١٠-ج المدير العام من الشبكة بيحفظ', s10gm.status === 200 && fs.existsSync(gmCasePath) && Boolean(docByPath(gmCasePath)), `HTTP ${s10gm.status} file=${fs.existsSync(gmCasePath)} doc=${Boolean(docByPath(gmCasePath))}`);

// ج) موكل مسجّل
const clientPath = path.join(clientDir, 'مستندات خاصة بالموكل', 'cl1_cl1.txt');
const s10cl = await call(loop, 'POST', '/api/documents/save-file', ui, saveBody('cl1', { clientDir }));
check('١٠-د مستند موكل بيتحفظ في مجلد الموكل', s10cl.status === 200 && pathOf(s10cl) === clientPath && fs.existsSync(clientPath) && docByPath(clientPath)?.document_target === 'client', `HTTP ${s10cl.status} path=${pathOf(s10cl)}`);

// د) مستندات عامة بلا قضية ولا موكل
const generalPath = path.join(generalRoot, 'gen1_gen1.txt');
const s10gen = await call(loop, 'POST', '/api/documents/save-file', ui, saveBody('gen1', {}));
check('١٠-هـ المستندات العامة بتروح لمجلدها المستقل', s10gen.status === 200 && pathOf(s10gen) === generalPath && fs.existsSync(generalPath) && docByPath(generalPath)?.document_target === 'general', `HTTP ${s10gen.status} path=${pathOf(s10gen)}`);

// هـ) مجهول ومحامي مرفوضين، ومفيش أثر
const s10anon = await call(loop, 'POST', '/api/documents/save-file', {}, saveBody('anon1', { caseDir }));
check('١٠-و مجهول لوب-باك مرفوض', s10anon.status === 403, `HTTP ${s10anon.status} ${s10anon.body.error || ''}`);
check('١٠-ز مفيش ملف اتكتب للمجهول', !fs.existsSync(path.join(caseDir, caseCat, 'anon1_anon1.txt')) && !pathOf(s10anon), `path=${pathOf(s10anon) || '(none)'}`);
const s10law = await call(lan, 'POST', '/api/documents/save-file', hdr('ph_l1'), saveBody('law1', { caseDir }));
check('١٠-ح محامي مرفوض', s10law.status === 403 && !fs.existsSync(path.join(caseDir, caseCat, 'law1_law1.txt')), `HTTP ${s10law.status}`);

// و) مسارات مرفوضة: .. / مسار مش مسجل / برّه الجذور / لينك رمزي
const s10dots = await call(loop, 'POST', '/api/documents/save-file', ui, saveBody('dots1', { caseDir: `${caseDir}/../../etc` }));
check('١٠-ط مسار فيه .. مرفوض', s10dots.status === 403, `HTTP ${s10dots.status} ${s10dots.body.error || ''}`);
const s10unreg = await call(loop, 'POST', '/api/documents/save-file', ui, saveBody('unreg1', { caseDir: path.join(homeRoot, 'مجلد مش مسجل') }));
check('١٠-ى مجلد مش مسجل مرفوض', s10unreg.status === 403 && s10unreg.body.error === 'DOCUMENT_PATH_NOT_REGISTERED' && !fs.existsSync(path.join(homeRoot, 'مجلد مش مسجل')), `HTTP ${s10unreg.status} ${s10unreg.body.error || ''}`);
const s10out = await call(loop, 'POST', '/api/documents/save-file', ui, saveBody('out1', { caseDir: outsideRoot }));
check('١٠-ك مسار برّه الجذور مرفوض', s10out.status === 403 && fs.readdirSync(outsideRoot).length === 0, `HTTP ${s10out.status} ${s10out.body.error || ''} outside=${fs.readdirSync(outsideRoot).join(',') || 'فاضي'}`);
const s10link = await call(loop, 'POST', '/api/documents/save-file', ui, saveBody('link1', { caseDir: symlinkCaseDir }));
check('١٠-ل لينك رمزي جوّه القضية بيشاور برّه مرفوض', s10link.status === 403 && fs.readdirSync(outsideRoot).length === 0, `HTTP ${s10link.status} ${s10link.body.error || ''} outside=${fs.readdirSync(outsideRoot).join(',') || 'فاضي'}`);
const s10both = await call(loop, 'POST', '/api/documents/save-file', ui, { ...saveBody('both1', { caseDir }), clientDir });
check('١٠-م قضية وموكل مع بعض مرفوض', s10both.status === 400 && s10both.body.error === 'DOCUMENT_TARGET_AMBIGUOUS', `HTTP ${s10both.status} ${s10both.body.error || ''}`);

const failed = log.filter((r) => r.ok === false).length;
fs.writeFileSync('/tmp/security-batch-1.log.json', JSON.stringify(log, null, 2));
console.log(`\nسجل الطلبات: ${log.length} سطر في /tmp/security-batch-1.log.json`);
console.log(failed === 0 ? 'SECURITY_BATCH_1_OK' : `SECURITY_BATCH_1_FAILED ${failed}`);
try { fs.rmSync(homeRoot, { recursive: true, force: true }); fs.rmSync(outsideRoot, { recursive: true, force: true }); } catch {}
office.stop(); fake.close();
process.exit(failed === 0 ? 0 : 1);
