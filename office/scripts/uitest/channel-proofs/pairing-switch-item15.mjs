/**
 * البند ١٥ (قرار المستخدم): POST /api/mesh/devices تحت مفتاح الاقتران،
 * و POST /api/mesh/devices/:id/qr برّه المفتاح.
 * معيار: عند الرفض مفيش جهاز جديد ومفيش توكن، والقرار التاني (QR) لسه شغال.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { makeSeed, startSeededOffice } from '../harness.mjs';

const KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', devices: [
  { deviceId: 'pc_gm', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير', deviceName: 'كمبيوتر', isActive: true, status: 'active' },
  { deviceId: 'ph_l1', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l1', lawyerName: 'محامي ١', deviceName: 'ت١', isActive: true, status: 'active' },
], extraUsers: [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_l1', username: 'l1', displayName: 'محامي ١', role: 'assistant_lawyer', branchId: 'main', isActive: true },
], clients: [], cases: [] });
seed.deviceTokenKey = KEY;
const mint = (d) => { const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: d.role === 'general_manager' ? 1 : 2, iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const b = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url'); return `lai1.${b}.${crypto.createHmac('sha256', KEY).update(b).digest('base64url')}`; };
const tok = Object.fromEntries(seed.lawyerDevices.map((d) => [d.deviceId, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tok[d.deviceId] }));
const dataDir = `/tmp/pair15-${Date.now()}`;
const office = await startSeededOffice({ seed, port: 4923, dataDir });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const lan = lanIp ? `http://${lanIp}:4923` : office.base; const loop = office.base;
const ui = { 'x-legalai-office-ui': office.officeUiSecret };
const hdr = (id) => ({ Authorization: `Bearer ${tok[id]}`, 'x-legalai-device-id': id });
const store = () => { try { return JSON.parse(fs.readFileSync(`${dataDir}/.office_sync_db.json`, 'utf8')); } catch { return {}; } };
const devices = () => (store().lawyerDevices || []).length;
const codes = () => (store().pairingTokens || []).filter((t) => t && !t.usedAt).length;
const log = [];
const check = (n, ok, d = '') => { log.push({ n, ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${d ? ' — ' + d : ''}`); };
const post = async (base, path, headers, body) => {
  const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body || {}) });
  const t = await r.text(); let b = {}; try { b = JSON.parse(t); } catch {}
  log.push({ request: `POST ${path}`, base: base === loop ? 'loop' : 'lan', status: r.status, body: t.slice(0, 240) });
  return { status: r.status, body: b, text: t };
};
const setSwitch = (v) => post(loop, '/api/mesh/config', ui, { allowNewPairing: v });
const hasTok = (t) => /"authToken"\s*:\s*"[^"]+"/.test(t) || /"auth_token"\s*:\s*"[^"]+"/.test(t) || /"deviceToken"\s*:\s*"[^"]+"/.test(t);

// ١ المفتاح مفعّل: mesh/devices بيعمل جهاز
const d1 = devices();
const on1 = await post(lan, '/api/mesh/devices', hdr('pc_gm'), { lawyerName: 'فحص مفعّل' });
check('١-أ مفعّل: mesh/devices بيعمل جهاز', on1.status === 200 && hasTok(on1.text), `HTTP ${on1.status}`);
check('١-ب جهاز جديد اتضاف', devices() === d1 + 1, `before=${d1} after=${devices()}`);

// ٢ التعطيل: mesh/devices مرفوض قبل أي إنشاء
await setSwitch(false);
const d2 = devices();
const off = await post(lan, '/api/mesh/devices', hdr('pc_gm'), { lawyerName: 'فحص معطّل' });
check('٢-أ معطّل: mesh/devices مرفوض', off.status === 403 && off.body.error === 'PAIRING_DISABLED', `HTTP ${off.status} ${off.body.error || ''}`);
check('٢-ب مفيش جهاز جديد', devices() === d2, `before=${d2} after=${devices()}`);
check('٢-ج مفيش توكن في الرد', !hasTok(off.text), '');
const offOffice = await post(loop, '/api/mesh/devices', ui, { lawyerName: 'فحص مكتب' });
check('٢-د معطّل: واجهة المكتب مرفوضة برضه', offOffice.status === 403 && devices() === d2, `HTTP ${offOffice.status}`);

// ٣ QR برّه المفتاح
const qr = await post(lan, '/api/mesh/devices/ph_l1/qr', hdr('pc_gm'), {});
check('٣-أ معطّل: QR لسه شغال (جهاز قائم)', qr.status === 200 && hasTok(qr.text), `HTTP ${qr.status} ${qr.body.error || ''}`);
check('٣-ب QR ما عملش جهاز جديد', devices() === d2, `devices=${devices()}`);

// ٣ب إدارة الأجهزة القائمة ما اتأثرتش: activate شغال والمفتاح معطّل
const d3 = devices();
const actOff = await post(lan, '/api/mesh/devices/ph_l1/activate', hdr('pc_gm'), {});
check('٣-ج معطّل: activate لجهاز قائم لسه شغال', actOff.status === 200, `HTTP ${actOff.status} ${actOff.body.error || ''}`);
check('٣-د activate ما عملش جهاز جديد', devices() === d3, `devices=${devices()}`);

// ٤ pairing-token لسه مرفوض أثناء التعطيل
const c4 = codes();
const issue = await post(loop, '/api/access/pairing-token', ui, { role: 'assistant_lawyer', branchId: 'main' });
check('٤-أ معطّل: إصدار كود مرفوض', issue.status === 403 && issue.body.error === 'PAIRING_DISABLED', `HTTP ${issue.status}`);
check('٤-ب مفيش كود جديد', codes() === c4, `before=${c4} after=${codes()}`);

// ٥ بعد إعادة التفعيل
await setSwitch(true);
const d5 = devices();
const on2 = await post(lan, '/api/mesh/devices', hdr('pc_gm'), { lawyerName: 'فحص رجع' });
check('٥ مفعّل تاني: mesh/devices شغال', on2.status === 200 && devices() === d5 + 1, `HTTP ${on2.status} before=${d5} after=${devices()}`);

const failed = log.filter((r) => r.ok === false).length;
fs.writeFileSync('/tmp/pairing-switch-item15.log.json', JSON.stringify(log, null, 2));
console.log(`\nسجل: ${log.length} سطر في /tmp/pairing-switch-item15.log.json`);
console.log(failed === 0 ? 'PAIRING_SWITCH_15_OK' : `PAIRING_SWITCH_15_FAILED ${failed}`);
office.stop(); process.exit(failed === 0 ? 0 : 1);
