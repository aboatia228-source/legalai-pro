/**
 * فلترة الفروع على الشاشة: مستخدم على فرع غير الرئيسي (مدير فرع المنيا)
 * لازم يشوف سجلات فرعه بس — على التليفون وعلى شاشة المكتب — والمدير العام
 * على الفرع الرئيسي لازم يشوف كل الفروع.
 */
import { startOffice, openApp, screenText , officeSecretHeader } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';

const now = Date.now();
const stamp = new Date(now).toISOString();
const clients = [
  { id: 'c_main', name: 'موكل الفرع الرئيسي 11111', phone: '01000000011', status: 'active', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp },
  { id: 'c_br2', name: 'موكل فرع المنيا 22222', phone: '01000000022', status: 'active', branchId: 'br2', created_at: stamp, updatedAt: now, updated_at: stamp },
];
const cases = [
  { id: 'k_main', no: 'قضية الفرع الرئيسي 33333', client: 'موكل الفرع الرئيسي 11111', clients: [{ name: 'موكل الفرع الرئيسي 11111', role: 'مدعي' }], court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp },
  { id: 'k_br2', no: 'قضية فرع المنيا 44444', client: 'موكل فرع المنيا 22222', clients: [{ name: 'موكل فرع المنيا 22222', role: 'مدعي' }], court: 'محكمة المنيا', status: 'متداولة', branchId: 'br2', created_at: stamp, updatedAt: now, updated_at: stamp },
];
const branches = [
  { id: 'main', name: 'الفرع الرئيسي' },
  { id: 'br2', name: 'فرع المنيا' },
];
const extraUsers = [
  { uid: 'u_gm', email: 'gm@x.example', username: 'pgm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: [] },
  { uid: 'u_bm2', email: 'bm2@x.example', username: 'bm2', displayName: 'مدير فرع المنيا', role: 'branch_manager', branchId: 'br2', disabled: false, deviceIds: [] },
];

const office = await startOffice({ role: 'general_manager', port: 4131, clients, cases, branches, extraUsers });
let failures = 0;
const check = (name, ok, detail) => { if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`); else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); } };

try {
  // رمز ربط لحساب مدير فرع المنيا، والربط على عنوان المكتب
  const pr = await fetch(office.base + '/api/access/pairing-token', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) },
    body: JSON.stringify({ username: 'bm2', role: 'branch_manager', hubUrl: office.lanBase }),
  });
  const pairBody = await pr.json();
  const code = pairBody?.pairing?.code;
  check('المكتب أصدر رمز ربط لمدير فرع المنيا', Boolean(code), code ? 'code موجود' : JSON.stringify(pairBody).slice(0, 200));
  const dr = await fetch(office.lanBase + '/api/access/pair-device', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_bm2', ...officeSecretHeader(office) },
    body: JSON.stringify({ deviceId: 'phone_bm2', code }),
  });
  const token = (await dr.json())?.deviceToken;
  check('الجهاز استلم توكن', Boolean(token), token ? `lai1… (${String(token).slice(0, 8)}…)` : 'مفيش توكن');

  const whoRes = await fetch(office.lanBase + '/api/access/whoami', { headers: { 'x-legalai-device-id': 'phone_bm2', authorization: `Bearer ${token}` } });
  const who = await whoRes.json().catch(() => null);
  const whoProfile = who?.profile || who?.data?.profile || who;
  check('هوية الجهاز دورها مدير فرع وفرعه br2', whoProfile?.role === 'branch_manager' && whoProfile?.branchId === 'br2', `status=${whoRes.status} ${JSON.stringify(who).slice(0, 240)}`);

  // التليفون: مدير فرع المنيا
  const phone = await openApp(office.lanBase + '/', { viewport: { width: 390, height: 844 }, identity: { deviceId: 'phone_bm2', token } });
  const p = phone.page;
  await p.waitForTimeout(5000);
  let text = await screenText(p);
  check('التليفون فتح على حساب مدير فرع المنيا', text.includes('مدير فرع المنيا'), text.slice(0, 120));

  // شاشة الموكلين على التليفون
  await p.getByText('الموكلون', { exact: true }).first().click({ timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(2500);
  text = await screenText(p);
  check('التليفون: موكل فرع المنيا باين', text.includes('22222'), '');
  check('التليفون: موكل الفرع الرئيسي مش باين', !text.includes('11111'), text.includes('11111') ? 'ظهر موكل فرع تاني' : 'مخفي');

  // شاشة القضايا على التليفون
  const casesTab = p.getByText('القضايا', { exact: true }).filter({ visible: true }).first();
  await casesTab.click({ timeout: 10000 }).catch(() => {});
  await p.waitForTimeout(4000);
  text = await screenText(p);
  check('التليفون: قضية فرع المنيا باينة', text.includes('44444'), text.slice(0, 400));
  check('التليفون: قضية الفرع الرئيسي مش باينة', !text.includes('33333'), text.includes('33333') ? 'ظهرت قضية فرع تاني' : 'مخفية');

  // المكتب: المدير العام على الفرع الرئيسي بيشوف كل الفروع
  const desk = await openApp(office.base + '/', { viewport: { width: 1440, height: 900 } });
  const o = desk.page;
  await o.waitForTimeout(5000);
  await o.getByText('الموكلون والملفات الشاملة', { exact: true }).filter({ visible: true }).first().click({ timeout: 20000 }).catch(() => {});
  await o.waitForTimeout(2500);
  let dtext = await screenText(o);
  check('المكتب (مدير عام): موكل الفرع الرئيسي باين', dtext.includes('11111'), '');
  check('المكتب (مدير عام): موكل فرع المنيا باين كمان', dtext.includes('22222'), '');
  await o.getByText('ملفات القضايا والدعاوى', { exact: true }).filter({ visible: true }).first().click({ timeout: 20000 }).catch(() => {});
  await o.waitForTimeout(2500);
  dtext = await screenText(o);
  check('المكتب (مدير عام): قضية الفرع الرئيسي باينة', dtext.includes('33333'), '');
  check('المكتب (مدير عام): قضية فرع المنيا باينة', dtext.includes('44444'), '');

  await phone.browser.close(); await desk.browser.close();
} finally {
  try { office.child.kill('SIGKILL'); } catch {}
}

console.log('');
if (failures > 0) { console.log(`${failures} فشل — فلترة الفروع مش مظبوطة على الشاشة`); process.exitCode = 1; }
else console.log('BRANCH_FILTER_OK — فرع المنيا شاف فرعه بس، والمدير العام شاف الفرعين');
