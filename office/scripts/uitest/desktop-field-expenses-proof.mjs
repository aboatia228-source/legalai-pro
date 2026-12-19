/**
 * المصروفات الميدانية من الكمبيوتر: المدير العام ومدير الفرع يسجّلوا مصروف
 * ميداني من نفس الشاشة اللي على التليفون، ويتخصم من الخزينة فورًا، وبيوصل
 * للمخزن نفسه. والقفل زي ما هو: المحامي المساعد لسه مقفول عليه مالية المكتب.
 */
import fs from 'node:fs';
import { startOffice, openApp, screenText } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';

const clients = [{ id: 'c_fx', name: 'موكل مصروفات الكمبيوتر 77777', phone: '01000000077', status: 'active', branchId: 'main' }];
const cases = [{ id: 'k_fx', no: 'قضية مصروفات الكمبيوتر 88888', client: 'موكل مصروفات الكمبيوتر 77777', court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }];

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};
const store = (dir) => JSON.parse(fs.readFileSync(dir + '/.office_sync_db.json', 'utf8'));
const net = (rows) => rows.reduce((s, t) => s + (t.type === 'income' ? Number(t.amount || 0) : -Number(t.amount || 0)), 0);

async function desktopEntry({ role, port, label, withCase }) {
  const office = await startOffice({ role, port, clients, cases });
  let browser;
  try {
    const app = await openApp(office.base + '/', { viewport: { width: 1024, height: 768 } });
    browser = app.browser;
    const page = app.page;
    await page.waitForTimeout(6000);

    const navText = await screenText(page);
    check(`${label}: قسم المصروفات الميدانية ظاهر في القائمة`, navText.includes('المصروفات الميدانية'), navText.slice(0, 80));

    const nav = page.getByText('المصروفات الميدانية', { exact: false }).first();
    if (await nav.count()) { await nav.click().catch(() => {}); }
    await page.waitForTimeout(2500);
    let text = await screenText(page);
    check(`${label}: شاشة تسجيل المصروف الميداني فتحت`, text.includes('تسجيل مصروفات العمل الميداني'), text.slice(0, 100));
    await page.screenshot({ path: `/downloads/desktop-field-${role}-before.png` });

    // نفس حقول التليفون: المبلغ، «اتصرفت في إيه» بكلامه، القضية اختيارية، التاريخ.
    const amount = page.locator('input[type="number"]').first();
    await amount.fill('75');
    const desc = page.locator('input[placeholder*="ركن عربية"]').first();
    await desc.fill('مواصلات المحكمة');
    if (withCase) {
      const caseSelect = page.locator('select').nth(1);
      const options = await caseSelect.locator('option').count();
      if (options > 1) { await caseSelect.selectOption({ index: 1 }); }
    }
    const save = page.getByText('تسجيل المصروف', { exact: false }).first();
    await save.click().catch(() => {});
    await page.waitForTimeout(2500);
    text = await screenText(page);
    check(`${label}: المصروف اتسجل من الشاشة`, text.includes('مواصلات المحكمة'), text.slice(0, 120));
    await page.screenshot({ path: `/downloads/desktop-field-${role}-after.png` });

    const rows = (store(office.dataDir).financeTransactions || []).filter((t) => t.scope === 'field');
    check(`${label}: صف واحد في المخزن بنطاق ميداني`, rows.length === 1, `عدد=${rows.length}`);
    if (rows.length) {
      const row = rows[0];
      check(`${label}: النوع مصروف والمبلغ ٧٥`, row.type === 'expense' && Number(row.amount) === 75, `${row.type} ${row.amount}`);
      check(`${label}: منسوب للمستخدم اللي داخل`, String(row.created_by_uid) === 'u_ui', String(row.created_by_uid));
      check(`${label}: القضية اتسجلت لما اختارها`, withCase ? Boolean(row.caseNo) : !row.caseNo, String(row.caseNo || 'بدون'));
    }
    const all = store(office.dataDir).financeTransactions || [];
    check(`${label}: الخزينة اتخصمت فورًا (صافي -٧٥)`, net(all) === -75, `الصافي=${net(all)}`);

    // المالية عند المدير/مدير الفرع لازم تشوفه
    if (role !== 'assistant_lawyer') {
      const financeNav = page.getByText('المالية وحسابات الموكلين', { exact: true }).first();
      if (await financeNav.count()) { await financeNav.click().catch(() => {}); await page.waitForTimeout(3000); }
      const finText = await screenText(page);
      check(`${label}: المصروف ظاهر في شاشة المالية`, finText.includes('مواصلات المحكمة') || finText.includes('75'), finText.slice(0, 100));
      await page.screenshot({ path: `/downloads/desktop-field-${role}-finance.png` });
    }
    await browser.close();
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${label}: استثناء — ${error && error.message}`);
    try { if (browser) await browser.close(); } catch {}
  } finally {
    try { office.child.kill('SIGKILL'); } catch {}
  }
}

await desktopEntry({ role: 'general_manager', port: 4411, label: 'المدير العام', withCase: true });
await desktopEntry({ role: 'branch_manager', port: 4412, label: 'مدير الفرع', withCase: false });

// القفل: المحامي المساعد ما يشوفش المالية، ويشوف المصروفات الميدانية.
{
  const office = await startOffice({
    role: 'assistant_lawyer', port: 4413, clients, cases,
    extraUsers: [{ uid: 'u_as1', email: 'as1@x.example', username: 'as1', displayName: 'مساعد تجريبي', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }],
  });
  try {
    // تليفون حقيقي مربوط: كود ربط ثم توكن موقّع — مش هوية جهاز المكتب
    const pr = await fetch(office.base + '/api/access/pairing-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret },
      body: JSON.stringify({ username: 'as1', role: 'assistant_lawyer', hubUrl: office.lanBase }),
    });
    const code = (await pr.json())?.pairing?.code;
    const dr = await fetch(office.lanBase + '/api/access/pair-device', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_as1', 'x-legalai-office-ui': office.officeUiSecret },
      body: JSON.stringify({ deviceId: 'phone_as1', code }),
    });
    const token = (await dr.json())?.deviceToken;
    check('تليفون المحامي المساعد اتربط', Boolean(token), token ? 'توكن موقّع' : 'مفيش توكن');
    const app = await openApp(office.lanBase + '/', {
      viewport: { width: 1024, height: 768 },
      identity: token ? { deviceId: 'phone_as1', token } : null,
      officeHeader: false,
    });
    await app.page.waitForTimeout(6000);
    const text = await screenText(app.page);
    check('المحامي المساعد: المالية مقفولة (مش في القائمة)', !text.includes('المالية وحسابات الموكلين'), text.slice(0, 80));
    check('المحامي المساعد: المصروفات الميدانية مفتوحة', text.includes('المصروفات الميدانية'), '');

    // ولو سجّل مصروف من الكمبيوتر، لازم يتنسب له هو مش لكيان المكتب
    const nav = app.page.getByText('المصروفات الميدانية', { exact: false }).first();
    if (await nav.count()) { await nav.click().catch(() => {}); }
    await app.page.waitForTimeout(2500);
    const amount = app.page.locator('input[type="number"]').first();
    if (await amount.count()) {
      await amount.fill('40');
      const desc = app.page.locator('input[placeholder*="ركن عربية"]').first();
      if (await desc.count()) { await desc.fill('أجرة مواصلات للمحكمة'); }
      const save = app.page.getByText('تسجيل المصروف', { exact: false }).first();
      if (await save.count()) { await save.click().catch(() => {}); }
      await app.page.waitForTimeout(2500);
      const rows = (store(office.dataDir).financeTransactions || []).filter((x) => x.scope === 'field');
      check('المحامي المساعد: مصروفه من الكمبيوتر اتسجل', rows.length === 1, `عدد=${rows.length}`);
      if (rows.length) {
        check('المحامي المساعد: المصروف منسوب له هو (u_as1)', String(rows[0].created_by_uid) === 'u_as1', String(rows[0].created_by_uid));
      }
    } else {
      check('المحامي المساعد: شاشة المصروفات فتحت للتسجيل', false, 'مفيش حقل مبلغ');
    }
    await app.page.screenshot({ path: '/downloads/desktop-field-assistant-lock.png' });
    await app.browser.close();
  } catch (error) {
    failures += 1;
    console.log(`FAIL  المحامي المساعد: استثناء — ${error && error.message}`);
  } finally {
    try { office.child.kill('SIGKILL'); } catch {}
  }
}

console.log(`\n${failures ? 'DESKTOP_FIELD_EXPENSES_FAILED' : 'DESKTOP_FIELD_EXPENSES_OK'} (${failures} فشل)`);
process.exit(failures ? 1 : 0);
