/**
 * البند ١١: channelRefusal.
 * القناة المعلنة في الجسم والهيدر والمسار، من الشبكة ومن اللوب-باك،
 * لواجهة المكتب وللأجهزة. ومعاها إثبات إن الرفض ما بيكتبش حاجة.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { makeSeed, startSeededOffice } from '../harness.mjs';

const KEY = crypto.randomBytes(32).toString('hex');
const CH = { general_manager: 1, assistant_lawyer: 2 };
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
const mint = (d) => { const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: CH[d.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const b = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url'); return `lai1.${b}.${crypto.createHmac('sha256', KEY).update(b).digest('base64url')}`; };
const tok = Object.fromEntries(devices.map((d) => [d.deviceId, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tok[d.deviceId] }));
const dataDir = `/tmp/ch11-${Date.now()}`;
const office = await startSeededOffice({ seed, port: 4916, dataDir });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const loop = office.base; const lan = lanIp ? `http://${lanIp}:4916` : office.base;
const ui = { 'x-legalai-office-ui': office.officeUiSecret };
const hdr = (id) => ({ Authorization: `Bearer ${tok[id]}`, 'x-legalai-device-id': id });
const store = () => { try { return JSON.parse(fs.readFileSync(`${dataDir}/.office_sync_db.json`, 'utf8')); } catch { return {}; } };
const casesInStore = () => (store().cases || []).map((c) => String(c.id)).sort().join(',');
const log = [];
const check = (name, ok, detail = '') => { log.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
const push = async (base, path, headers, body) => {
  const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  const text = await r.text(); let parsed = {}; try { parsed = JSON.parse(text); } catch {}
  log.push({ request: `POST ${path}`, base: base === loop ? 'loop' : 'lan', headers: Object.keys(headers), status: r.status, body: text.slice(0, 240) });
  return { status: r.status, body: parsed, text };
};
const newCase = (id) => ({ cases: [{ id, caseNumber: '9', title: 'قضية فحص', clientId: 'c1', branchId: 'main', status: 'active', updated_at: new Date().toISOString(), updatedAt: Date.now() }], clients: [] });

// ١ محامي يعلن قناة المدير: جسم
const before1 = casesInStore();
const lawBodyLoop = await push(loop, '/api/sync', hdr('ph_l1'), { ...newCase('k_ch_body_loop'), channel: 'general_manager' });
check('١-أ محامي من اللوب-باك معلن قناة المدير في الجسم', lawBodyLoop.status === 403 && lawBodyLoop.body.error === 'CHANNEL_MISMATCH', `HTTP ${lawBodyLoop.status} ${lawBodyLoop.body.error || ''}`);
check('١-ب الرفض ما كتبش قضية', !casesInStore().includes('k_ch_body_loop'), `cases=${casesInStore()}`);
const lawBodyLan = await push(lan, '/api/sync', hdr('ph_l1'), { ...newCase('k_ch_body_lan'), channel: 'general_manager' });
check('١-ج محامي من الشبكة معلن قناة المدير في الجسم', lawBodyLan.status === 403 && lawBodyLan.body.error === 'CHANNEL_MISMATCH', `HTTP ${lawBodyLan.status}`);
check('١-د الرفض ما كتبش قضية (شبكة)', !casesInStore().includes('k_ch_body_lan'), `cases=${casesInStore()}`);

// ٢ محامي يعلن قناة المدير: هيدر
const lawHdrLoop = await push(loop, '/api/sync', { ...hdr('ph_l1'), 'x-legalai-channel': 'general_manager' }, newCase('k_ch_hdr_loop'));
check('٢-أ محامي من اللوب-باك معلن قناة المدير في الهيدر', lawHdrLoop.status === 403 && lawHdrLoop.body.error === 'CHANNEL_MISMATCH', `HTTP ${lawHdrLoop.status} ${lawHdrLoop.body.error || ''}`);
check('٢-ب الرفض ما كتبش قضية', !casesInStore().includes('k_ch_hdr_loop'), `cases=${casesInStore()}`);

// ٣ محامي يعلن قناة المدير: مسار
const lawPathLoop = await push(loop, '/api/sync/channel/general_manager', hdr('ph_l1'), newCase('k_ch_path_loop'));
check('٣-أ محامي من اللوب-باك معلن قناة المدير في المسار', lawPathLoop.status === 403 && lawPathLoop.body.error === 'CHANNEL_MISMATCH', `HTTP ${lawPathLoop.status} ${lawPathLoop.body.error || ''}`);
check('٣-ب الرفض ما كتبش قضية', !casesInStore().includes('k_ch_path_loop'), `cases=${casesInStore()}`);

// ٤ محامي على قناته: يعدّي ويكتب
const lawOkLoop = await push(loop, '/api/sync', hdr('ph_l1'), newCase('k_ch_own_loop'));
check('٤-أ محامي من اللوب-باك على قناته', lawOkLoop.status === 200, `HTTP ${lawOkLoop.status} ${lawOkLoop.body.error || ''}`);
check('٤-ب القضية اتكتبت فعلاً', casesInStore().includes('k_ch_own_loop'), `cases=${casesInStore()}`);

// ٥ مدير عام على قناته من اللوب-باك
const gmOkLoop = await push(loop, '/api/sync', hdr('pc_gm'), newCase('k_ch_gm_loop'));
check('٥ مدير عام من اللوب-باك على قناته', gmOkLoop.status === 200 && casesInStore().includes('k_ch_gm_loop'), `HTTP ${gmOkLoop.status}`);

// ٦ واجهة المكتب: الاستثناء لسه شغال (بتعلن قناة المدير وهي مش قناة أصلاً)
const uiLoop = await push(loop, '/api/sync', { ...ui, 'x-legalai-channel': 'general_manager' }, newCase('k_ch_ui_loop'));
check('٦ واجهة المكتب مالهاش قناة ومابترفضش', uiLoop.status === 200 && casesInStore().includes('k_ch_ui_loop'), `HTTP ${uiLoop.status} ${uiLoop.body.error || ''}`);

// ٧ مجهول: ما بيوصلش لفحص القناة أصلاً
const anonLoop = await push(loop, '/api/sync', {}, newCase('k_ch_anon'));
check('٧ مجهول مرفوض قبل أي كتابة', (anonLoop.status === 401 || anonLoop.status === 403) && !casesInStore().includes('k_ch_anon'), `HTTP ${anonLoop.status} ${anonLoop.body.error || ''}`);

const failed = log.filter((r) => r.ok === false).length;
fs.writeFileSync('/tmp/channel-refusal-11.log.json', JSON.stringify(log, null, 2));
console.log(`\nسجل: ${log.length} سطر في /tmp/channel-refusal-11.log.json`);
console.log(failed === 0 ? 'CHANNEL_REFUSAL_OK' : `CHANNEL_REFUSAL_FAILED ${failed}`);
office.stop();
process.exit(failed === 0 ? 0 : 1);
