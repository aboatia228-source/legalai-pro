/**
 * البند ١٤: مفتاح allowNewPairing بيقفل مساري الاقتران مع بعض.
 * (١) المفتاح مفعّل: الاقتران بالكود شغال.
 * (٢) معطّل: مفيش اقتران جديد من مدير عام ولا مكتب، ومفيش استهلاك للكود،
 *     ومفيش جهاز جديد، ومفيش توكن.
 * (٣) الكود الصالح قبل التعطيل بيفضل موجود بنفس expiresAt.
 * (٤) بعد إعادة التفعيل نفس الكود بيشتغل.
 * (٥) activate للأجهزة القائمة لسه شغال.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { makeSeed, startSeededOffice } from '../harness.mjs';

const KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', devices: [
  { deviceId: 'pc_gm', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير', deviceName: 'كمبيوتر', isActive: true, status: 'active' },
  { deviceId: 'ph_rev', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l1', lawyerName: 'محامي ١', deviceName: 'ت ملغية', isActive: false, status: 'revoked' },
], extraUsers: [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_l1', username: 'l1', displayName: 'محامي ١', role: 'assistant_lawyer', branchId: 'main', isActive: true },
], clients: [], cases: [] });
seed.deviceTokenKey = KEY;
const mint = (d) => { const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: d.role === 'general_manager' ? 1 : 2, iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const b = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url'); return `lai1.${b}.${crypto.createHmac('sha256', KEY).update(b).digest('base64url')}`; };
const tok = Object.fromEntries(seed.lawyerDevices.map((d) => [d.deviceId, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tok[d.deviceId] }));
const dataDir = `/tmp/pair14-${Date.now()}`;
const office = await startSeededOffice({ seed, port: 4922, dataDir });
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const lan = lanIp ? `http://${lanIp}:4922` : office.base; const loop = office.base;
const ui = { 'x-legalai-office-ui': office.officeUiSecret };
const hdr = (id) => ({ Authorization: `Bearer ${tok[id]}`, 'x-legalai-device-id': id });
const store = () => { try { return JSON.parse(fs.readFileSync(`${dataDir}/.office_sync_db.json`, 'utf8')); } catch { return {}; } };
const devices = () => (store().lawyerDevices || []).length;
const codes = () => (store().pairingTokens || []).filter((t) => t && !t.usedAt);
const log = [];
const check = (n, ok, d = '') => { log.push({ n, ok, d }); console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${d ? ' — ' + d : ''}`); };
const post = async (base, path, headers, body) => {
  const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body || {}) });
  const t = await r.text(); let b = {}; try { b = JSON.parse(t); } catch {}
  log.push({ request: `POST ${path}`, base: base === loop ? 'loop' : 'lan', headers: Object.keys(headers || {}), status: r.status, body: t.slice(0, 240) });
  return { status: r.status, body: b, text: t };
};
const setSwitch = async (value) => { const r = await post(loop, '/api/mesh/config', ui, { allowNewPairing: value }); return r; };
const hasTok = (t) => /"deviceToken"\s*:\s*"[^"]+"/.test(t) || /"authToken"\s*:\s*"[^"]+"/.test(t);

// ١ المفتاح مفعّل: الاقتران شغال
const code1 = (await post(loop, '/api/access/pairing-token', ui, { role: 'assistant_lawyer', branchId: 'main' })).body?.pairing?.code;
const d1 = devices();
const p1 = await post(lan, '/api/access/pair-device', {}, { deviceId: 'pd_on', code: code1 });
check('١-أ المفتاح مفعّل: الاقتران بالكود شغال', p1.status === 200 && String(p1.body?.deviceToken || '').startsWith('lai1.'), `HTTP ${p1.status}`);
check('١-ب جهاز جديد اتسجل', devices() === d1 + 1, `before=${d1} after=${devices()}`);

// كود صالح قبل التعطيل
const code2 = (await post(loop, '/api/access/pairing-token', ui, { role: 'assistant_lawyer', branchId: 'main' })).body?.pairing?.code;
const codeRowBefore = codes().find((t) => String(t.code).toUpperCase() === String(code2).toUpperCase());
check('١-ج كود صالح اتأصدر قبل التعطيل', Boolean(codeRowBefore), `code=${code2}`);

// ٢ التعطيل
await setSwitch(false);
check('٢-أ المفتاح اتسجّل معطّل', store().meshConfig?.allowNewPairing === false, `allowNewPairing=${store().meshConfig?.allowNewPairing}`);
const d2 = devices();
const codesBefore = codes().length;
const pOffDevice = await post(lan, '/api/access/pair-device', {}, { deviceId: 'pd_off', code: code2 });
check('٢-ب معطّل: الاقتران بالكود مرفوض', pOffDevice.status === 403 && pOffDevice.body.error === 'PAIRING_DISABLED', `HTTP ${pOffDevice.status} ${pOffDevice.body.error || ''}`);
check('٢-ج مفيش جهاز جديد', devices() === d2, `before=${d2} after=${devices()}`);
check('٢-د مفيش توكن في الرد', !hasTok(pOffDevice.text), '');
const codeRowAfter = codes().find((t) => String(t.code).toUpperCase() === String(code2).toUpperCase());
check('٢-هـ الكود ما اتستهلكش', Boolean(codeRowAfter) && !codeRowAfter.usedAt, `usedAt=${codeRowAfter?.usedAt || 'لا'}`);
check('٢-و نفس expiresAt', String(codeRowAfter?.expiresAt) === String(codeRowBefore?.expiresAt), `before=${codeRowBefore?.expiresAt} after=${codeRowAfter?.expiresAt}`);
check('٢-ز عدد الأكواد ما اتغيّرش', codes().length === codesBefore, `before=${codesBefore} after=${codes().length}`);

// ٣ إصدار كود جديد أثناء التعطيل
const issueOff = await post(loop, '/api/access/pairing-token', ui, { role: 'assistant_lawyer', branchId: 'main' });
check('٣-أ معطّل: إصدار كود جديد مرفوض', issueOff.status === 403 && issueOff.body.error === 'PAIRING_DISABLED', `HTTP ${issueOff.status} ${issueOff.body.error || ''}`);
check('٣-ب مفيش كود جديد اتولد', codes().length === codesBefore, `before=${codesBefore} after=${codes().length}`);

// ٤ إعادة التفعيل: نفس الكود يشتغل
await setSwitch(true);
check('٤-أ المفتاح رجع مفعّل', store().meshConfig?.allowNewPairing !== false, `allowNewPairing=${store().meshConfig?.allowNewPairing}`);
const d4 = devices();
const pAgain = await post(lan, '/api/access/pair-device', {}, { deviceId: 'pd_off', code: code2 });
check('٤-ب نفس الكود القديم بيشتغل تاني', pAgain.status === 200 && String(pAgain.body?.deviceToken || '').startsWith('lai1.'), `HTTP ${pAgain.status} ${pAgain.body?.error || ''}`);
check('٤-ج الجهاز اتسجل', devices() === d4 + 1, `before=${d4} after=${devices()}`);
const codeRowUsed = (store().pairingTokens || []).find((t) => String(t.code).toUpperCase() === String(code2).toUpperCase());
check('٤-د الكود اتستهلك بعد الاستخدام', Boolean(codeRowUsed?.usedAt), `usedAt=${codeRowUsed?.usedAt || 'لا'}`);

// ٥ activate للأجهزة القائمة
const act = await post(lan, '/api/mesh/devices/ph_rev/activate', hdr('pc_gm'), {});
check('٥-أ activate للأجهزة القائمة لسه شغال', act.status === 200, `HTTP ${act.status} ${act.body?.error || ''}`);
await setSwitch(false);
const actOff = await post(lan, '/api/mesh/devices/pd_on/activate', hdr('pc_gm'), {});
check('٥-ب activate شغال حتى والمفتاح معطّل (استرجاع مش اقتران)', actOff.status === 200, `HTTP ${actOff.status} ${actOff.body?.error || ''}`);
await setSwitch(true);

const failed = log.filter((r) => r.ok === false).length;
fs.writeFileSync('/tmp/pairing-switch-item14.log.json', JSON.stringify(log, null, 2));
console.log(`\nسجل: ${log.length} سطر في /tmp/pairing-switch-item14.log.json`);
console.log(failed === 0 ? 'PAIRING_SWITCH_OK' : `PAIRING_SWITCH_FAILED ${failed}`);
office.stop(); process.exit(failed === 0 ? 0 : 1);
