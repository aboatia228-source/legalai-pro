/**
 * البند ١٣: /api/mesh/devices/:deviceId/activate.
 * حساب موقوف أو متشال = مفيش تفعيل، ومفيش توكن، ومفيش تغيير في حالة الجهاز.
 * الاختبار بيقرا المخزن والرد مع بعض، مش الستاتس بس.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { makeSeed, startSeededOffice } from '../harness.mjs';

const KEY = crypto.randomBytes(32).toString('hex');
const devices = [
  { deviceId: 'pc_gm', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير', deviceName: 'كمبيوتر', isActive: true, status: 'active' },
  { deviceId: 'ph_l1', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l1', lawyerName: 'محامي ١', deviceName: 'ت١', isActive: true, status: 'active' },
  { deviceId: 'ph_active', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l1', lawyerName: 'محامي ١', deviceName: 'ت نشطة', isActive: true, status: 'active' },
  { deviceId: 'ph_rev', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l1', lawyerName: 'محامي ١', deviceName: 'ت ملغية', isActive: false, status: 'revoked' },
  { deviceId: 'ph_dis', uid: 'u_dis', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_dis', lawyerName: 'حساب موقوف', deviceName: 'ت حساب موقوف', isActive: false, status: 'revoked' },
  { deviceId: 'ph_gone', uid: 'u_gone', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_gone', lawyerName: 'حساب متشال', deviceName: 'ت حساب متشال', isActive: false, status: 'revoked' },
];
const seed = makeSeed({ role: 'general_manager', devices, extraUsers: [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_l1', username: 'l1', displayName: 'محامي ١', role: 'assistant_lawyer', branchId: 'main', isActive: true },
  { uid: 'u_dis', username: 'dis', displayName: 'حساب موقوف', role: 'assistant_lawyer', branchId: 'main', isActive: false, disabled: true },
], clients: [], cases: [] });
seed.deviceTokenKey = KEY;
const mint = (d) => { const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: d.role === 'general_manager' ? 1 : 2, iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const b = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url'); return `lai1.${b}.${crypto.createHmac('sha256', KEY).update(b).digest('base64url')}`; };
const tok = Object.fromEntries(devices.map((d) => [d.deviceId, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tok[d.deviceId] }));
const dataDir = `/tmp/act13-${Date.now()}`;
const office = await startSeededOffice({ seed, port: 4921, dataDir });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const lan = lanIp ? `http://${lanIp}:4921` : office.base; const loop = office.base;
const ui = { 'x-legalai-office-ui': office.officeUiSecret };
const hdr = (id) => ({ Authorization: `Bearer ${tok[id]}`, 'x-legalai-device-id': id });
const store = () => { try { return JSON.parse(fs.readFileSync(`${dataDir}/.office_sync_db.json`, 'utf8')); } catch { return {}; } };
const row = (id) => (store().lawyerDevices || []).find((d) => d.deviceId === id) || {};
const log = [];
const check = (n, ok, d = '') => { log.push({ n, ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${d ? ' — ' + d : ''}`); };
const act = async (base, id, headers) => {
  const r = await fetch(`${base}/api/mesh/devices/${id}/activate`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}' });
  const t = await r.text(); let b = {}; try { b = JSON.parse(t); } catch {}
  log.push({ request: `POST /api/mesh/devices/${id}/activate`, base: base === loop ? 'loop' : 'lan', status: r.status, body: t.slice(0, 240) });
  return { status: r.status, body: b, text: t };
};
const hasTok = (t) => /"authToken"\s*:\s*"[^"]+"/.test(t) || /"sessionToken"\s*:\s*"[^"]+"/.test(t);

for (const [id, label] of [['ph_dis', 'حساب موقوف'], ['ph_gone', 'حساب متشال']]) {
  const before = row(id);
  const r = await act(lan, id, hdr('pc_gm'));
  const after = row(id);
  check(`${label}: مرفوض بالاسم`, r.status === 403 && r.body.error === 'DEVICE_OWNER_INACTIVE', `HTTP ${r.status} ${r.body.error || ''}`);
  check(`${label}: مفيش توكن في الرد`, !hasTok(r.text), '');
  check(`${label}: حالة الجهاز ما اتغيّرتش`, after.status === before.status && after.isActive === before.isActive, `status=${after.status} isActive=${after.isActive}`);
  check(`${label}: التوكن في المخزن ما اتغيّرش`, String(after.authToken || '') === String(before.authToken || ''), '');
}

const beforeActive = row('ph_active');
const rActive = await act(lan, 'ph_active', hdr('pc_gm'));
const afterActive = row('ph_active');
check('جهاز نشط: العملية بترجع 200', rActive.status === 200, `HTTP ${rActive.status}`);
check('جهاز نشط: حالته ما اتغيّرتش', afterActive.status === beforeActive.status && afterActive.isActive === beforeActive.isActive, `status=${afterActive.status}`);
check('جهاز نشط: توكنه ما اتغيّرش', String(afterActive.authToken || '') === String(beforeActive.authToken || ''), '');

const beforeRev = row('ph_rev');
const rRev = await act(lan, 'ph_rev', hdr('pc_gm'));
const afterRev = row('ph_rev');
check('جهاز ملغي وحسابه نشط: بيتفعّل', rRev.status === 200 && afterRev.isActive === true, `HTTP ${rRev.status} isActive=${afterRev.isActive}`);
check('جهاز ملغي وحسابه نشط: توكنه هو نفسه (استرجاع مش توليد)', String(afterRev.authToken || '') === String(beforeRev.authToken || ''), '');

for (const [who, base, h] of [['مجهول شبكة', lan, {}], ['مجهول لوب-باك', loop, {}], ['محامي', lan, hdr('ph_l1')]]) {
  const before = row('ph_rev');
  const r = await act(base, 'ph_rev', h);
  const after = row('ph_rev');
  check(`${who}: مرفوض`, r.status === 401 || r.status === 403, `HTTP ${r.status} ${r.body.error || ''}`);
  check(`${who}: مفيش توكن في الرد`, !hasTok(r.text), '');
  check(`${who}: حالة الجهاز ما اتغيّرتش`, after.status === before.status && after.isActive === before.isActive, '');
}
const rUi = await act(loop, 'ph_rev', ui);
check('واجهة المكتب: مسموحة', rUi.status === 200, `HTTP ${rUi.status}`);

const failed = log.filter((r) => r.ok === false).length;
fs.writeFileSync('/tmp/activate-item13.log.json', JSON.stringify(log, null, 2));
console.log(`\nسجل: ${log.length} سطر في /tmp/activate-item13.log.json`);
console.log(failed === 0 ? 'ACTIVATE_ITEM13_OK' : `ACTIVATE_ITEM13_FAILED ${failed}`);
office.stop(); process.exit(failed === 0 ? 0 : 1);
