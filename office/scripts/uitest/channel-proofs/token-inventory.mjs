/**
 * جرد مسارات إصدار بيانات اعتماد الأجهزة وتسليمها.
 * لكل مسار: مين يقدر يناديه، وإيه اللي بيرجع، وهل التوكن كامل ولا محجوب،
 * وصيغته، وحالة الجهاز/الحساب.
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
  { deviceId: 'ph_rev', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l1', lawyerName: 'محامي ١', deviceName: 'ت ملغية', isActive: false, status: 'revoked' },
  { deviceId: 'ph_disabled_acc', uid: 'u_dis', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_dis', lawyerName: 'حساب موقوف', deviceName: 'ت حساب موقوف', isActive: false, status: 'revoked' },
  { deviceId: 'ph_deleted_acc', uid: 'u_gone', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_gone', lawyerName: 'حساب متشال', deviceName: 'ت حساب متشال', isActive: false, status: 'revoked' },
];
const users = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_l1', username: 'l1', displayName: 'محامي ١', role: 'assistant_lawyer', branchId: 'main', isActive: true },
  { uid: 'u_dis', username: 'dis', displayName: 'حساب موقوف', role: 'assistant_lawyer', branchId: 'main', isActive: false, disabled: true },
];
const seed = makeSeed({ role: 'general_manager', devices, extraUsers: users, clients: [], cases: [] });
seed.deviceTokenKey = KEY;
const mint = (d) => { const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: CH[d.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const b = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url'); return `lai1.${b}.${crypto.createHmac('sha256', KEY).update(b).digest('base64url')}`; };
const tok = Object.fromEntries(devices.map((d) => [d.deviceId, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tok[d.deviceId] }));
const dataDir = `/tmp/tokinv-${Date.now()}`;
const office = await startSeededOffice({ seed, port: 4915, dataDir });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const loop = office.base; const lan = lanIp ? `http://${lanIp}:4915` : office.base;
const ui = { 'x-legalai-office-ui': office.officeUiSecret };
const hdr = (id) => ({ Authorization: `Bearer ${tok[id]}`, 'x-legalai-device-id': id });
const store = () => { try { return JSON.parse(fs.readFileSync(`${dataDir}/.office_sync_db.json`, 'utf8')); } catch { return {}; } };
const call = async (base, method, p, headers = {}, body) => {
  const r = await fetch(`${base}${p}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  const text = await r.text(); let parsed = {}; try { parsed = JSON.parse(text); } catch {}
  return { status: r.status, body: parsed, text };
};
const tokenInfo = (t) => { const m = /"(authToken|sessionToken|deviceToken|revokedToken|auth_token)"\s*:\s*"([^"]{8,})"/.exec(t); if (!m) return 'مفيش'; const v = m[2]; return `${m[1]} ${v.startsWith('lai1.') ? 'lai1' : 'عادي'} طول ${v.length}`; };
const same = (t, expected) => (expected && t.includes(expected)) ? 'كامل زي المخزن' : 'مش زي المخزن';
const roles = [['مجهول شبكة', lan, {}], ['مجهول لوب-باك', loop, {}], ['محامي', lan, hdr('ph_l1')], ['مدير عام', lan, hdr('pc_gm')], ['واجهة المكتب', loop, ui]];

console.log('### A. POST /api/mesh/devices (1cdc491: 7376)');
for (const [who, base, h] of roles) {
  const r = await call(base, 'POST', '/api/mesh/devices', h, { lawyerName: `probe-${who}` });
  console.log(`  ${who}: HTTP ${r.status} ${r.body.error || 'ok'} | ${tokenInfo(r.text)}`);
}
const created = (store().lawyerDevices || []).filter((d) => String(d.lawyerName || '').startsWith('probe-'));
console.log(`  أجهزة اتولدت من A: ${created.length} | صيغة توكنها: ${created.map((d) => String(d.authToken || '').startsWith('lai1.') ? 'lai1' : 'عادي').join(',') || '—'}`);

console.log('\n### B. POST /api/mesh/devices/:id/activate (1cdc491: 7527، الاسترجاع 7533، الرد 7548)');
for (const [who, base, h] of roles) {
  const r = await call(base, 'POST', '/api/mesh/devices/ph_rev/activate', h, {});
  console.log(`  جهاز ملغي — ${who}: HTTP ${r.status} ${r.body.error || 'ok'} | ${tokenInfo(r.text)}`);
}
for (const id of ['ph_l1', 'ph_disabled_acc', 'ph_deleted_acc']) {
  const r = await call(lan, 'POST', `/api/mesh/devices/${id}/activate`, hdr('pc_gm'), {});
  const stored = (store().lawyerDevices || []).find((d) => d.deviceId === id);
  const expected = String(stored?.authToken || '');
  console.log(`  مدير عام يفعّل ${id}: HTTP ${r.status} ${r.body.error || 'ok'} | ${tokenInfo(r.text)} | ${expected ? same(r.text, expected) : 'مفيش توكن في المخزن'} | حالة الجهاز=${stored?.status} isActive=${stored?.isActive}`);
}

console.log('\n### C. POST /api/mesh/devices/:id/qr (1cdc491: 7434)');
for (const [who, base, h] of roles) {
  const r = await call(base, 'POST', '/api/mesh/devices/ph_l1/qr', h, {});
  console.log(`  ${who}: HTTP ${r.status} ${r.body.error || 'ok'} | ${tokenInfo(r.text)}`);
}

console.log('\n### D. POST /api/p2p/pair (1cdc491: 8400)');
for (const [who, base, h] of roles) {
  const r = await call(base, 'POST', '/api/p2p/pair', h, { mobile_device_id: `p2p_${who.replace(/\s/g, '_')}`, lawyer_name: 'جهاز فحص' });
  console.log(`  ${who}: HTTP ${r.status} ${r.body.error || 'ok'} | ${tokenInfo(r.text)}`);
}
const p2pDevices = (store().lawyerDevices || []).filter((d) => String(d.deviceId || '').startsWith('p2p_'));
console.log(`  أجهزة اتولدت من D: ${p2pDevices.length} | صيغة توكنها: ${p2pDevices.map((d) => String(d.authToken || '').startsWith('lai1.') ? 'lai1' : 'عادي').join(',') || '—'}`);

console.log('\n### E. POST /api/access/pair-device (1cdc491: 1821، mintDeviceToken 1928)');
const code = (await call(loop, 'POST', '/api/access/pairing-token', ui, { role: 'assistant_lawyer', branchId: 'main' })).body?.pairing?.code;
console.log('  كود ربط من واجهة المكتب:', code ? 'اتصدر' : 'مفيش');
for (const [who, base, h] of [['مجهول شبكة', lan, {}], ['محامي', lan, hdr('ph_l1')], ['مدير عام', lan, hdr('pc_gm')]]) {
  const r = await call(base, 'POST', '/api/access/pair-device', h, { deviceId: `pd_${who.replace(/\s/g, '_')}`, code });
  console.log(`  ${who} بالكود الصح: HTTP ${r.status} ${r.body.error || 'ok'} | ${tokenInfo(r.text)}`);
}

console.log('\n### F. هل التوكن المسلَّم بيشتغل فعلاً؟');
// ١) توكن من p2p/pair بلا هوية
const p2pResp = await call(lan, 'POST', '/api/p2p/pair', {}, { mobile_device_id: 'p2p_use', lawyer_name: 'فحص' });
const p2pToken = String(p2pResp.body?.auth_token || p2pResp.body?.authToken || /"auth_token"\s*:\s*"([^"]+)"/.exec(p2pResp.text)?.[1] || '');
const p2pDev = String(p2pResp.body?.device_id || p2pResp.body?.deviceId || 'p2p_use');
const p2pSync = await call(lan, 'POST', '/api/sync', { Authorization: `Bearer ${p2pToken}`, 'x-legalai-device-id': p2pDev }, { cases: [], clients: [] });
const p2pWho = await call(lan, 'GET', '/api/access/whoami', { Authorization: `Bearer ${p2pToken}`, 'x-legalai-device-id': p2pDev });
console.log(`  توكن p2p بلا هوية (طول ${p2pToken.length}): POST /api/sync ${p2pSync.status} ${p2pSync.body.error || 'ok'} | whoami ${p2pWho.status} source=${p2pWho.body.source || ''}`);
// ٢) توكن عادي من mesh/devices (مدير عام)
const mdResp = await call(lan, 'POST', '/api/mesh/devices', hdr('pc_gm'), { lawyerName: 'mesh-probe' });
const mdToken = /"authToken"\s*:\s*"([^"]+)"/.exec(mdResp.text)?.[1] || '';
const mdId = String(mdResp.body?.device?.deviceId || mdResp.body?.deviceId || '');
const mdSync = await call(lan, 'POST', '/api/sync', { Authorization: `Bearer ${mdToken}`, 'x-legalai-device-id': mdId }, { cases: [], clients: [] });
console.log(`  توكن mesh/devices (طول ${mdToken.length}، جهاز ${mdId || '؟'}): POST /api/sync ${mdSync.status} ${mdSync.body.error || 'ok'}`);
// ٣) جهاز حساب موقوف بعد التفعيل
const disTok = String((store().lawyerDevices || []).find((d) => d.deviceId === 'ph_disabled_acc')?.authToken || '');
const disSync = await call(lan, 'POST', '/api/sync', { Authorization: `Bearer ${disTok}`, 'x-legalai-device-id': 'ph_disabled_acc' }, { cases: [], clients: [] });
const disWho = await call(lan, 'GET', '/api/access/whoami', { Authorization: `Bearer ${disTok}`, 'x-legalai-device-id': 'ph_disabled_acc' });
console.log(`  جهاز حساب موقوف بعد التفعيل: POST /api/sync ${disSync.status} ${disSync.body.error || 'ok'} | whoami ${disWho.status} source=${disWho.body.source || ''}`);
// ٤) جهاز حساب متشال بعد التفعيل
const goneTok = String((store().lawyerDevices || []).find((d) => d.deviceId === 'ph_deleted_acc')?.authToken || '');
const goneSync = await call(lan, 'POST', '/api/sync', { Authorization: `Bearer ${goneTok}`, 'x-legalai-device-id': 'ph_deleted_acc' }, { cases: [], clients: [] });
console.log(`  جهاز حساب متشال بعد التفعيل: POST /api/sync ${goneSync.status} ${goneSync.body.error || 'ok'}`);
office.stop();
