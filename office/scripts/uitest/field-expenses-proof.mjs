/**
 * المصروفات الميدانية من تليفون المحامي المساعد → مالية المكتب.
 * المطلوب إثباته على الشاشة: مصروف من غير قضية ومصروف على قضية، بيتسجلوا في
 * مالية المكتب كصرف في الاتجاه الصح، وبيتحسبوا مرة واحدة، والمكتب هو السلطة —
 * الجهاز ما بيكتبش مالية المكتب مباشرة.
 */
import fs from 'node:fs';
import { startOffice, openApp, screenText , officeSecretHeader } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';

const now = Date.now();
const stamp = new Date(now).toISOString();
const clients = [{ id: 'c_fx', name: 'موكل المصروفات 55555', phone: '01000000055', status: 'active', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp }];
const cases = [{ id: 'k_fx', no: 'قضية المصروفات 66666', client: 'موكل المصروفات 55555', clients: [{ name: 'موكل المصروفات 55555', role: 'مدعي' }], court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp }];
const extraUsers = [
  { uid: 'u_gm', email: 'gm@x.example', username: 'pgm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: [] },
  { uid: 'u_as1', email: 'as1@x.example', username: 'as1', displayName: 'مساعد تجريبي', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
];

const office = await startOffice({ role: 'general_manager', port: 4141, clients, cases, extraUsers });
let failures = 0;
const check = (name, ok, detail) => { if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`); else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); } };
const store = () => JSON.parse(fs.readFileSync(office.dataDir + '/.office_sync_db.json', 'utf8'));
const money = (rows) => rows.reduce((sum, t) => sum + (t.type === 'income' ? Number(t.amount || 0) : -Number(t.amount || 0)), 0);

try {
  // ── قبل: مالية المكتب على الشاشة
  const desk = await openApp(office.base + '/', { viewport: { width: 1440, height: 900 } });
  const o = desk.page;
  await o.waitForTimeout(5000);
  await o.getByText('المالية وحسابات الموكلين', { exact: true }).filter({ visible: true }).first().click({ timeout: 20000 }).catch(() => {});
  await o.waitForTimeout(3000);
  const beforeText = await screenText(o);
  const beforeRows = store().financeTransactions || [];
  console.log('قبل: عدد حركات المالية في المخزن =', beforeRows.length, '| الصافي =', money(beforeRows));
  console.log('قبل (أول 200 حرف من شاشة المالية):', beforeText.slice(0, 200));

  // ── ربط تليفون المحامي المساعد
  const pr = await fetch(office.base + '/api/access/pairing-token', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) },
    body: JSON.stringify({ username: 'as1', role: 'assistant_lawyer', hubUrl: office.lanBase }),
  });
  const code = (await pr.json())?.pairing?.code;
  const dr = await fetch(office.lanBase + '/api/access/pair-device', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_as1', ...officeSecretHeader(office) },
    body: JSON.stringify({ deviceId: 'phone_as1', code }),
  });
  const token = (await dr.json())?.deviceToken;
  check('تليفون المحامي المساعد اتربط', Boolean(token), token ? 'توكن موقّع' : 'مفيش توكن');

  const phone = await openApp(office.lanBase + '/', { viewport: { width: 390, height: 844 }, identity: { deviceId: 'phone_as1', token } });
  const p = phone.page;
  await p.waitForTimeout(5000);
  check('التليفون بيعرض «مصروفاتي» للمساعد', (await screenText(p)).includes('مصروفاتي'), '');
  check('التليفون مش بيعرض «المالية»', !(await screenText(p)).includes('المالية وحسابات الموكلين'), '');

  await p.getByText('مصروفاتي', { exact: true }).filter({ visible: true }).first().click({ timeout: 15000 }).catch(() => {});
  await p.waitForTimeout(3000);

  const submitExpense = async (amount, description, withCase) => {
    await p.locator('input[type="number"]').filter({ visible: true }).first().fill(String(amount));
    await p.locator('input[placeholder*="اكتبها بكلامك"]').filter({ visible: true }).first().fill(description);
    if (withCase) {
      // القائمة اللي فيها «بدون قضية» هي قائمة القضية
      const sel = p.locator('select').filter({ has: p.locator('option', { exact: false, hasText: 'بدون قضية' }) }).first();
      const values = await sel.locator('option').evaluateAll((opts) => opts.map((o) => o.value));
      const target = values.find((v) => v);
      if (target) await sel.selectOption(target);
    }
    await p.locator('button[type="submit"]').filter({ visible: true }).first().click({ timeout: 10000 }).catch(() => {});
    // المزامنة من التليفون للمكتب مش فورية — بنستنى لحد ما الحركة تظهر في مخزن المكتب
    const before = (store().financeTransactions || []).length;
    for (let i = 0; i < 15; i++) {
      await p.waitForTimeout(2000);
      if ((store().financeTransactions || []).length > before) break;
    }
    console.log('بعد الحفظ: عدد الحركات في المخزن =', (store().financeTransactions || []).length, '| شاشة التليفون:', (await screenText(p)).slice(0, 160));
  };

  // ── مصروف من غير قضية
  await submitExpense(150, 'ركن عربية', false);
  // ── مصروف على قضية
  await submitExpense(200, 'رسوم محكمة', true);

  const afterRows = store().financeTransactions || [];
  console.log('بعد: حركات المالية =', afterRows.length, '| الصافي =', money(afterRows));
  console.log('الحركات:', JSON.stringify(afterRows.map((t) => ({ type: t.type, amount: t.amount, scope: t.scope, by: t.created_by_uid, caseId: t.caseId || null, branch: t.branchId }))));

  check('المصروفين وصلوا مالية المكتب', afterRows.length === 2, `${afterRows.length} حركة`);
  check('الاتنين صرف مش دخل', afterRows.every((t) => t.type !== 'income'), afterRows.map((t) => t.type).join(','));
  check('الاتنين ميداني وكاتبهم المساعد', afterRows.every((t) => t.scope === 'field' && t.created_by_uid === 'u_as1'), afterRows.map((t) => `${t.scope}/${t.created_by_uid}`).join(','));
  check('واحد منهم على القضية والتاني من غيرها', afterRows.some((t) => t.caseId) && afterRows.some((t) => !t.caseId), '');
  check('الصافي ناقص 350 بالظبط', money(afterRows) === -350, `${money(afterRows)}`);
  check('مفيش تكرار: كل مصروف مرة واحدة', new Set(afterRows.map((t) => `${t.amount}-${t.description || t.category}`)).size === 2, '');

  // ── المكتب هو السلطة: جهاز ما يكتبش مالية المكتب مباشرة
  const direct = await fetch(office.lanBase + '/api/sync', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_as1', authorization: `Bearer ${token}`, ...officeSecretHeader(office) },
    body: JSON.stringify({ deviceId: 'phone_as1', data: { financeTransactions: [{ id: 't_fake', type: 'income', amount: 9999, scope: 'office', created_by_uid: 'u_as1', branchId: 'main', date: new Date().toISOString().slice(0, 10), description: 'دخل مزيف من الجهاز' }] } }),
  });
  const directBody = await direct.json().catch(() => null);
  const stillTwo = (store().financeTransactions || []).length;
  const fakePersisted = (store().financeTransactions || []).some((t) => t.id === 't_fake' || Number(t.amount) === 9999);
  check('الجهاز ما يقدرش يكتب دخل في مالية المكتب', stillTwo === 2 && !fakePersisted, `status=${direct.status} حركات=${stillTwo} refused=${JSON.stringify(directBody?.refused || null)}`);

  // ── بعد: شاشة المكتب
  await o.reload({ waitUntil: 'domcontentloaded' });
  await o.waitForTimeout(5000);
  await o.getByText('المالية وحسابات الموكلين', { exact: true }).filter({ visible: true }).first().click({ timeout: 20000 }).catch(() => {});
  await o.waitForTimeout(3000);
  const afterText = await screenText(o);
  console.log('بعد: شاشة المالية فيها «ركن عربية»؟', afterText.includes('ركن عربية'), '| «رسوم محكمة»؟', afterText.includes('رسوم محكمة'), '| «350»؟', afterText.includes('350'));
  console.log('بعد (مقطع من الشاشة):', afterText.slice(400, 900));
  // شاشة المكتب: صندوق المصروفات بيعرض العمليتين والمجموع (الصفوف نفسها تحت في الجدول)
  check('شاشة المكتب بتعرض عمليتي صرف بمجموع 350', /2\s*عملية صرف/.test(afterText) && afterText.includes('350'), '');
  check('شاشة المكتب بتعرض صافي الخزينة -350', afterText.includes('-350'), '');
  check('شاشة المكتب بتعرض 350', /350/.test(afterText), '');

  await phone.browser.close(); await desk.browser.close();
} finally {
  try { office.child.kill('SIGKILL'); } catch {}
}

console.log('');
if (failures > 0) { console.log(`${failures} فشل — المصروفات الميدانية مش مظبوطة في مالية المكتب`); process.exitCode = 1; }
else console.log('FIELD_EXPENSES_OK — المصروفين في مالية المكتب صرف مرة واحدة، والمكتب هو السلطة');
