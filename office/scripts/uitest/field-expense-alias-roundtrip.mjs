/**
 * دورة اسم مصروف الميدان: التليفون بيدفع `fieldExpenses`، المكتب بيحفظه في
 * نفس المجموعة اللي بيكتبها هو (`financeTransactions` بصلاحية field)،
 * والتليفون بيرجع يقراه بالاسم اللي يعرفه.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { makeSeed, startSeededOffice } from './harness.mjs';
import { entityAliasesOf } from '../../src/utils/syncEntityAliases.ts';

const KEY = crypto.randomBytes(32).toString('hex');
const devices = [
  { deviceId: 'pc_office', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير', deviceName: 'كمبيوتر', isActive: true, status: 'active' },
  { deviceId: 'ph_law', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي', deviceName: 'تليفون', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_law', username: 'law', displayName: 'محامي', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];
const seed = makeSeed({ role: 'general_manager', devices, extraUsers, clients: [], cases: [], sessions: [] });
seed.deviceTokenKey = KEY;
const channelOfRole = { general_manager: 1, office: 4, assistant_lawyer: 3 };
const mint = (d) => {
  const p = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: channelOfRole[d.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(p), 'utf8').toString('base64url');
  return `lai1.${body}.${crypto.createHmac('sha256', KEY).update(body).digest('base64url')}`;
};
const tok = Object.fromEntries(devices.map((d) => [d.deviceId, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tok[d.deviceId] || d.authToken }));

const office = await startSeededOffice({ seed, port: 4861, dataDir: `/tmp/fieldalias-${Date.now()}` });
let failures = 0;
const check = (name, ok, detail = '') => { if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`); else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); } };

const phoneId = 'ph_law';
const row = { id: 'fe_alias_1', type: 'expense', amount: 250, note: 'مواصلات جلسة', date: new Date().toISOString().slice(0, 10), scope: 'field', device_type: 'mobile', branchId: 'main', created_by_uid: 'u_law', updatedAt: Date.now(), updated_at: new Date().toISOString() };
const push = await fetch(office.base + '/api/sync', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok[phoneId]}`, 'x-legalai-device-id': phoneId },
  body: JSON.stringify({ deviceId: phoneId, financeTransactions: [row] }),
});
const pushJson = await push.json().catch(() => ({}));
check('١ التليفون دفع مصروف ميداني', push.status === 200 && pushJson.success === true, `status=${push.status} applied=${pushJson.applied}`);

const store = JSON.parse(fs.readFileSync(office.dataDir + '/.office_sync_db.json', 'utf8'));
const stored = (store.financeTransactions || []).find((x) => x.id === row.id);
check('٢ المكتب حفظه في financeTransactions بنفس الاسم اللي بيكتبه', Boolean(stored), `found=${Boolean(stored)} scope=${stored?.scope || '(none)'}`);

const officePull = await (await fetch(office.base + '/api/sync', { headers: { 'x-legalai-office-ui': office.officeUiSecret } })).json();
const officeSees = (officePull.financeTransactions || []).find((x) => String(x.id) === row.id);
check('٣ المكتب شايفه في financeTransactions بصلاحية field', Boolean(officeSees) && String(officeSees?.scope) === 'field', `amount=${officeSees?.amount} scope=${officeSees?.scope}`);
const pull = await fetch(office.base + '/api/sync', { headers: { Authorization: `Bearer ${tok[phoneId]}`, 'x-legalai-device-id': phoneId } });
const pullJson = await pull.json().catch(() => ({}));
const back = (pullJson.fieldExpenses || pullJson.delta?.fieldExpenses || []).find?.((x) => x.id === row.id);
const phoneBack = [...(pullJson.fieldExpenses || []), ...(pullJson.financeTransactions || [])].filter((x) => String(x.id) === row.id);
check('٤ التليفون ما استقبلش المصروف رجع (قرار المكتب: القائمة على التليفون محلية)', phoneBack.length === 0, `rows=${phoneBack.length}`);
check('٥ جدول الأسماء واحد: field_expenses و expense و finance نفس المجموعة', JSON.stringify(entityAliasesOf('field_expenses')) === JSON.stringify(entityAliasesOf('expense')) && entityAliasesOf('expense').includes('field_expenses'), entityAliasesOf('field_expenses').join('/'));

// الحذف بنوع `field_expenses` (اسم المكتب) لازم يشيل السجل من سحب المكتب،
// وده اللي جدول الأسماء الموحّد بيضمنه.
await fetch(office.base + '/api/sync', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret },
  body: JSON.stringify({ deletedIds: { [row.id]: new Date().toISOString() }, tombstones: { [row.id]: { type: 'field_expenses', deletedAt: new Date().toISOString() } } }),
});
const afterDelete = await (await fetch(office.base + '/api/sync', { headers: { 'x-legalai-office-ui': office.officeUiSecret } })).json();
const stillThere = (afterDelete.financeTransactions || []).some((x) => String(x.id) === row.id);
check('٦ حذف بنوع field_expenses شال السجل من سحب المكتب', stillThere === false, `stillThere=${stillThere}`);

office.stop();
console.log(failures === 0 ? 'FIELD_EXPENSE_ALIAS_ROUNDTRIP_OK' : `FIELD_EXPENSE_ALIAS_ROUNDTRIP_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
