/**
 * من الربط لحد المزامنة: الاختبار اللي كان ناقص.
 *
 *  ١) هب بمخزن فيه موكلين وقضايا.
 *  ٢) جهاز مربوط (توكن) بيزامن: الموكلين والقضايا لازم يوصلوه، مش الحسابات بس.
 *  ٣) الحساب بيتحذف من المكتب: الهب بيعلن الجهاز ملغي ومطلوب مسحه.
 *  ٤) وبيانات الجهاز المحلية لازم تفضل — المسح قرار اللي ماسك التليفون، مش نتيجة 401.
 *  ٥) الهب يموت: البيانات تفضل والجهاز يقول إن المكتب مش واصل.
 */
import { chromium } from 'playwright';
import { startOffice, sleep } from './harness.mjs';

const PORT = 4721;
const now = new Date().toISOString();
const office = await startOffice({
  port: PORT,
  clients: [
    { id: 'cl1', name: 'موكل أول', updatedAt: now },
    { id: 'cl2', name: 'موكل تاني', updatedAt: now },
    { id: 'cl3', name: 'موكل تالت', updatedAt: now },
  ],
  cases: [{ id: 'ca1', clientId: 'cl1', title: 'قضية أولى', updatedAt: now }],
  // حساب مستقل للتليفون: الحذف بيمشي على deviceIds بتاعة الحساب، فلازم الجهاز
  // يكون مسجّل في حساب الحساب نفسه — مش في حساب المكتب.
  extraUsers: [{ uid: 'u_phone', email: 'phone@office.example', displayName: 'مستخدم التليفون', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['phone_e2e'] }],
  devices: [{ deviceId: 'phone_e2e', uid: 'u_phone', role: 'general_manager', branchId: 'main', authToken: 'PHONETOKEN', deviceName: 'تليفون الاختبار' }],
});
const base = office.base;
const phoneHeaders = {
  'Content-Type': 'application/json',
  'x-legalai-device-id': 'phone_e2e',
  'x-device-id': 'phone_e2e',
  Authorization: 'Bearer PHONETOKEN',
};
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });

// ٢) المزامنة كجهاز مربوط
const syncRes = await fetch(`${base}/api/sync`, { headers: phoneHeaders });
const syncBody = await syncRes.json().catch(() => null);
check('المزامنة كجهاز مربوط بترد 200', syncRes.status === 200, `status=${syncRes.status}`);
check('الموكلين وصلوا الجهاز', Array.isArray(syncBody?.clients) && syncBody.clients.length === 3, `clients=${syncBody?.clients?.length}`);
check('القضايا وصلت الجهاز', Array.isArray(syncBody?.cases) && syncBody.cases.length === 1, `cases=${syncBody?.cases?.length}`);

// ٣) حذف الحساب من المكتب
const del = await fetch(`${base}/api/access/users/u_phone`, {
  method: 'DELETE',
  headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret },
});
check('حذف الحساب اتنفذ', del.status === 200, `status=${del.status}`);

const whoRes = await fetch(`${base}/api/access/whoami`, { headers: phoneHeaders });
const who = await whoRes.json().catch(() => null);
check('الهب بيعلن الجهاز ملغي ومطلوب مسحه', who?.revoked === true && who?.deleted === true, JSON.stringify({ revoked: who?.revoked, deleted: who?.deleted }));

// ٤) بيانات الجهاز المحلية
const browser = await chromium.launch();
const ctx = await browser.newContext();
await ctx.addInitScript(() => {
  window.localStorage.setItem('legalai_device_id', 'phone_e2e');
  window.localStorage.setItem('legalai_device_token', 'PHONETOKEN');
  window.localStorage.setItem('legalai_auth_token', 'PHONETOKEN');
  window.localStorage.setItem('legalai_sentinel_test', 'keep-me');
  window.localStorage.setItem('pro_clients', JSON.stringify([{ id: 'local1', name: 'موكل اتسجل على التليفون' }]));
});
const page = await ctx.newPage();
await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
await sleep(9000);
const after = await page.evaluate(() => ({
  sentinel: window.localStorage.getItem('legalai_sentinel_test'),
  clients: window.localStorage.getItem('pro_clients'),
  text: (document.body.innerText || '').slice(0, 4000),
}));
check('بيانات الجهاز المحلية فضلت بعد إلغاء الحساب', after.sentinel === 'keep-me' && Boolean(after.clients), `sentinel=${after.sentinel ? 'موجود' : 'اتمسح'} clients=${after.clients ? 'موجود' : 'اتمسح'}`);
check('الشاشة بتقول إن الحساب اتشال', /اتشال|أعد الربط|مرفوض|اتلغى/.test(after.text), after.text.slice(0, 120).replace(/\s+/g, ' '));

// ٥) الهب يموت: البيانات تفضل
office.child.kill('SIGKILL');
await sleep(1500);
await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
await sleep(5000);
const afterKill = await page.evaluate(() => ({
  sentinel: window.localStorage.getItem('legalai_sentinel_test'),
  clients: window.localStorage.getItem('pro_clients'),
}));
check('البيانات فضلت بعد موت الهب', afterKill.sentinel === 'keep-me' && Boolean(afterKill.clients), `sentinel=${afterKill.sentinel ? 'موجود' : 'اتمسح'}`);

await ctx.close();
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ results, failed: failed.length }, null, 2));
console.log(failed.length === 0 ? 'DEVICE_PAIR_SYNC_OK' : 'DEVICE_PAIR_SYNC_FAILED');
process.exit(failed.length === 0 ? 0 : 1);
