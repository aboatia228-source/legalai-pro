/**
 * البند ١٢: /api/p2p/pair.
 * الترتيب: هوية المُصدر أولًا، وبعدها allowNewPairing كشرط إضافي.
 * كل رفض لازم يثبت: مفيش سجل جهاز جديد، مفيش توكن، مفيش بيانات اعتماد في الرد.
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
const mint = (d, c) => { const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c, iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const b = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url'); return `lai1.${b}.${crypto.createHmac('sha256', KEY).update(b).digest('base64url')}`; };
const tok = { pc_gm: mint(seed.lawyerDevices.find((d) => d.deviceId === 'pc_gm'), 1), ph_l1: mint(seed.lawyerDevices.find((d) => d.deviceId === 'ph_l1'), 2) };
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tok[d.deviceId] }));
const dataDir = `/tmp/p2p12-${Date.now()}`;
const office = await startSeededOffice({ seed, port: 4920, dataDir });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const lan = lanIp ? `http://${lanIp}:4920` : office.base; const loop = office.base;
const ui = { 'x-legalai-office-ui': office.officeUiSecret };
const hdr = (id) => ({ Authorization: `Bearer ${tok[id]}`, 'x-legalai-device-id': id });
const store = () => { try { return JSON.parse(fs.readFileSync(`${dataDir}/.office_sync_db.json`, 'utf8')); } catch { return {}; } };
const devices = () => (store().lawyerDevices || []).length;
const log = [];
const check = (n, ok, d = '') => { log.push({ n, ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${d ? ' — ' + d : ''}`); };
const pair = async (base, headers, body = { mobile_device_id: 'p12_probe', lawyer_name: 'فحص' }) => {
  const r = await fetch(`${base}/api/p2p/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const t = await r.text(); let b = {}; try { b = JSON.parse(t); } catch {}
  log.push({ request: 'POST /api/p2p/pair', base: base === loop ? 'loop' : 'lan', headers: Object.keys(headers), status: r.status, body: t.slice(0, 220) });
  return { status: r.status, body: b, text: t };
};
const hasCred = (t) => /"auth_token"\s*:\s*"[^"]+"/.test(t) || /"authToken"\s*:\s*"[^"]+"/.test(t) || /"deviceToken"\s*:\s*"[^"]+"/.test(t);

// ١-٣ الرفض للجهات غير الموثقة، قبل إنشاء أي سجل
for (const [who, base, h] of [['١ مجهول الشبكة', lan, {}], ['٢ مجهول لوب-باك', loop, {}], ['٣ محامي موثق', lan, hdr('ph_l1')]]) {
  const before = devices();
  const r = await pair(base, h);
  check(`${who}: مرفوض`, r.status === 403 && r.body.error === 'PAIRING_REQUIRES_GENERAL_MANAGER', `HTTP ${r.status} ${r.body.error || ''}`);
  check(`${who}: مفيش سجل جهاز جديد`, devices() === before, `before=${before} after=${devices()}`);
  check(`${who}: مفيش بيانات اعتماد في الرد`, !hasCred(r.text), '');
}

// ٤-٥ السماح للموثقين
for (const [who, h] of [['٤ مدير عام', hdr('pc_gm')], ['٥ واجهة المكتب', ui]]) {
  const before = devices();
  const r = await pair(loop, h, { mobile_device_id: `ok_${who.split(' ')[0]}`, lawyer_name: 'فحص' });
  check(`${who}: مسموح`, r.status === 200 && hasCred(r.text), `HTTP ${r.status} ${r.body.error || ''}`);
  check(`${who}: سجل جهاز جديد اتولد`, devices() === before + 1, `before=${before} after=${devices()}`);
}

// ٨ تعطيل الربط: يترفض حتى للموثقين
await fetch(`${loop}/api/mesh/config`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ui }, body: JSON.stringify({ allowNewPairing: false }) });
check('٨-أ التعطيل اتسجّل في الإعدادات', store().meshConfig?.allowNewPairing === false, `allowNewPairing=${store().meshConfig?.allowNewPairing}`);
for (const [who, base, h] of [['٨-ب مدير عام', lan, hdr('pc_gm')], ['٨-ج واجهة المكتب', loop, ui], ['٨-د مجهول', lan, {}]]) {
  const before = devices();
  const r = await pair(base, h);
  check(`${who} مع allowNewPairing=false: مرفوض`, r.status === 403, `HTTP ${r.status} ${r.body.error || ''}`);
  check(`${who} مع allowNewPairing=false: مفيش سجل جديد`, devices() === before, `before=${before} after=${devices()}`);
}
await fetch(`${loop}/api/mesh/config`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ui }, body: JSON.stringify({ allowNewPairing: true }) });

// ٧ الاقتران الشرعي لسه شغال
const code = (await (await fetch(`${loop}/api/access/pairing-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...ui }, body: JSON.stringify({ role: 'assistant_lawyer', branchId: 'main' }) })).json())?.pairing?.code;
const pd = await fetch(`${lan}/api/access/pair-device`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: 'pd_item12', code }) });
const pdBody = await pd.json().catch(() => ({}));
check('٧-أ pair-device بالكود لسه شغال', pd.status === 200 && String(pdBody?.deviceToken || '').startsWith('lai1.'), `HTTP ${pd.status}`);
check('٧-ب الجهاز الجديد اتسجل', (store().lawyerDevices || []).some((d) => d.deviceId === 'pd_item12'), '');

const failed = log.filter((r) => r.ok === false).length;
fs.writeFileSync('/tmp/p2p-pair-item12.log.json', JSON.stringify(log, null, 2));
console.log(`\nسجل: ${log.length} سطر في /tmp/p2p-pair-item12.log.json`);
console.log(failed === 0 ? 'P2P_PAIR_ITEM12_OK' : `P2P_PAIR_ITEM12_FAILED ${failed}`);
office.stop(); process.exit(failed === 0 ? 0 : 1);
