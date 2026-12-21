/**
 * مين بيبعت x-legalai-device-id فعلاً؟ وهل سلطة المكتب بتفضل شغالة؟
 * الفحص بيقيس اللي بيحصل على السيرفر: طلب مكتب محلي بمعرّف جهاز (زي ما
 * الواجهة بتبعت) لازم يفضل «مكتب»، وطلب بمعرّف جهاز مربوط لازم يبقى «جهاز».
 */
import crypto from 'node:crypto';
import { makeSeed, startSeededOffice } from '../harness.mjs';

const KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({
  role: 'general_manager',
  devices: [{ deviceId: 'ph_paired', uid: 'u_l1', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_l1', lawyerName: 'م١', deviceName: 'ت١', isActive: true, status: 'active' }],
  extraUsers: [{ uid: 'u_l1', username: 'l1', displayName: 'م١', role: 'assistant_lawyer', branchId: 'main', isActive: true }],
});
seed.deviceTokenKey = KEY;
const p = { v: 1, d: 'ph_paired', u: 'u_l1', r: 'assistant_lawyer', b: 'main', c: 2, iat: Date.now(), n: 'x' };
const b = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url');
const pairedTok = `lai1.${b}.${crypto.createHmac('sha256', KEY).update(b).digest('base64url')}`;
seed.lawyerDevices = seed.lawyerDevices.map((d) => (d.deviceId === 'ph_paired' ? { ...d, authToken: pairedTok } : d));
const office = await startSeededOffice({ seed, port: 4899, dataDir: `/tmp/offid-${Date.now()}` });
let failures = 0;
const check = (n, ok, d = '') => { if (ok) console.log(`PASS ${n}${d ? ' — ' + d : ''}`); else { failures += 1; console.log(`FAIL ${n} — ${d}`); } };

// ١ واجهة المكتب محليًا بمعرّف جهاز غير مربوط (زي ما بيحصل بعد أي ربط قديم)
const OFFICE_UI = { 'x-legalai-office-ui': office.officeUiSecret };
const officeWithStaleId = await fetch(`${office.base}/api/sync/reviews`, { headers: { ...OFFICE_UI, 'x-legalai-device-id': 'pc_local_old' } });
check('واجهة المكتب بمعرّف جهاز غير مربوط بتفضل مكتب', officeWithStaleId.status === 200, `HTTP ${officeWithStaleId.status}`);

// ٢ نفس الواجهة من غير أي معرّف
const officeNoId = await fetch(`${office.base}/api/sync/reviews`, { headers: OFFICE_UI });
check('واجهة المكتب بدون معرّف بتفضل مكتب', officeNoId.status === 200, `HTTP ${officeNoId.status}`);

// ٣ معرّف جهاز مربوط بدون توكن: لازم يترفض
const pairedNoToken = await fetch(`${office.base}/api/sync/reviews`, { headers: { 'x-legalai-device-id': 'ph_paired' } });
check('معرّف جهاز مربوط بدون توكن مش مكتب', pairedNoToken.status === 403 || pairedNoToken.status === 401, `HTTP ${pairedNoToken.status}`);

// ٤ نفس الجهاز بتوكنه
const pairedWithToken = await fetch(`${office.base}/api/sync/reviews`, { headers: { 'x-legalai-device-id': 'ph_paired', Authorization: `Bearer ${pairedTok}` } });
check('الجهاز بتوكنه بياخد رده كجهاز', pairedWithToken.status === 403, `HTTP ${pairedWithToken.status}`);

office.stop();
if (failures) { console.log(`OFFICE_IDENTITY_FAILED ${failures}`); process.exit(1); }
console.log('OFFICE_IDENTITY_OK');
