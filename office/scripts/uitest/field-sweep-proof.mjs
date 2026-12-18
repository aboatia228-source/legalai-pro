/**
 * مسحة المصروفات الميدانية الأسبوعية: بتفضّي قائمة الشغل بس.
 * المحاسبة تفضل: المصروف يفضل في مخزن المكتب، وفي إجمالي المصروفات، والصافي
 * ما بيتغيرش بالمسحة، ومفيش أي حذف بيتبعت للمكتب.
 */
import fs from 'node:fs';
import { startOffice, openApp, screenText } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};
const store = (dir) => JSON.parse(fs.readFileSync(dir + '/.office_sync_db.json', 'utf8'));
const fieldRows = (dir) => (store(dir).financeTransactions || []).filter((t) => t.scope === 'field' && !t.isDeleted);
const netOf = (dir) => (store(dir).financeTransactions || []).reduce((s, t) => s + (t.type === 'income' ? Number(t.amount || 0) : -Number(t.amount || 0)), 0);

const office = await startOffice({
  role: 'general_manager', port: 4441,
  extraUsers: [{ uid: 'u_sw', email: 'sw@x.example', username: 'sw', displayName: 'محامي المسحة', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }],
});
let browser;
try {
  const pr = await fetch(office.base + '/api/access/pairing-token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': office.officeUiSecret },
    body: JSON.stringify({ username: 'sw', role: 'assistant_lawyer', hubUrl: office.lanBase }),
  });
  const code = (await pr.json())?.pairing?.code;
  const dr = await fetch(office.lanBase + '/api/access/pair-device', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_sw', 'x-legalai-office-ui': office.officeUiSecret },
    body: JSON.stringify({ deviceId: 'phone_sw', code }),
  });
  const token = (await dr.json())?.deviceToken;
  check('التليفون اتربط', Boolean(token), token ? 'توكن موقّع' : 'مفيش توكن');

  // ?phone=1 بيخلي الواجهة تعتبر نفسها نسخة تليفون (زي Capacitor) فالنسخة الحقيقية بتشتغل
  const app = await openApp(office.lanBase + '/', {
    viewport: { width: 390, height: 844 },
    identity: { deviceId: 'phone_sw', token },
    officeHeader: false,
  });
  browser = app.browser;
  const page = app.page;
  // الواجهة بتعتبر نفسها تليفون (?phone=1) فالنسخة الأصلية بتشتغل زي Capacitor
  page.on('console', (m) => {
    const text = m.text();
    if (text.includes('[field-mark]') || text.includes('[sync]')) console.log('PAGE:', text.slice(0, 240));
  });
  page.on('response', (r) => {
    if (r.url().includes('/api/sync')) console.log('NET:', r.request().method(), r.status(), r.url().replace(/^https?:\/\/[^/]+/, ''));
  });
  await page.waitForTimeout(6000);

  const nav = page.getByText('مصروفاتي', { exact: false }).first();
  if (await nav.count()) { await nav.click().catch(() => {}); }
  await page.waitForTimeout(2500);
  const amount = page.locator('input[type="number"]').filter({ visible: true }).first();
  await amount.fill('50');
  const desc = page.locator('input[placeholder*="ركن عربية"]').filter({ visible: true }).first();
  await desc.fill('مصروف المسحة الأسبوعية');
  const save = page.getByText('تسجيل المصروف', { exact: false }).filter({ visible: true }).first();
  await save.click().catch(() => {});
  await page.waitForTimeout(4000);

  const before = {
    officeRows: fieldRows(office.dataDir).length,
    officeNet: netOf(office.dataDir),
    phoneText: await screenText(page),
  };
  console.log(`قبل المسحة: صفوف المكتب=${before.officeRows} | صافي المكتب=${before.officeNet} | التليفون فيه «مصروفاتي (1)»=${before.phoneText.includes('مصروفاتي (1)')}`);
  check('قبل المسحة: المصروف في مخزن المكتب', before.officeRows === 1, `عدد=${before.officeRows}`);
  check('قبل المسحة: الصافي ناقص ٥٠', before.officeNet === -50, `الصافي=${before.officeNet}`);
  await page.screenshot({ path: '/downloads/sweep-phone-before.png' });

  // نستحق المسحة: آخر مسحة بقالها ٨ أيام، والصف اتبعت (نسخته أكبر من ١)
  const localRows = await page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('pro_finance_transactions') || '[]'); } catch { return []; }
  });
  const localField = (localRows || []).filter((r) => String(r?.scope || '').includes('field'));
  console.log('الصف على التليفون:', JSON.stringify(localField.map((r) => ({ id: r.id, version: r.version, approval: r.approval_status }))));
  await page.waitForTimeout(4000);
  const stampedRows = await page.evaluate(() => {
    try {
      const rows = JSON.parse(localStorage.getItem('pro_finance_transactions') || '[]');
      return rows.filter((r) => String(r?.scope || '').includes('field')).map((r) => ({ id: r.id, at: r.office_received_at || '' }));
    } catch { return []; }
  });
  check('الصف على التليفون مختوم إن المكتب استلمه', stampedRows.length > 0 && Boolean(stampedRows[0].at), JSON.stringify(stampedRows));

  await page.evaluate(() => {
    localStorage.setItem('legalai_field_purge_last', String(Date.now() - 8 * 24 * 60 * 60 * 1000));
  });
  // نفتح بوضع التليفون (?phone=1) عشان المسحة تشتغل زي النسخة الأصلية
  await page.goto(office.lanBase + '/?phone=1', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(8000);
  // نفتح قسم المصروفات تاني بعد التحميل (الواجهة بترجع للرئيسية)
  for (const label of ['مصروفاتي', 'المصروفات الميدانية']) {
    const navEl = page.getByText(label, { exact: false }).first();
    if (await navEl.count()) { await navEl.click().catch(() => {}); await page.waitForTimeout(2500); break; }
  }
  const nav2 = page.getByText('مصروفاتي', { exact: false }).first();
  if (await nav2.count()) { await nav2.click().catch(() => {}); }
  await page.waitForTimeout(2500);

  const afterText = await screenText(page);
  const purgedIds = await page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('legalai_field_purge_ids') || '[]'); } catch { return []; }
  });
  const after = {
    officeRows: fieldRows(office.dataDir).length,
    officeNet: netOf(office.dataDir),
    deletedIds: Object.keys(store(office.dataDir).deletedIds || {}).length,
    tombstones: Object.keys(store(office.dataDir).tombstones || {}).length,
  };
  console.log(`بعد المسحة: صفوف المكتب=${after.officeRows} | صافي المكتب=${after.officeNet} | حذوفات في المكتب=${after.deletedIds} | tombstones=${after.tombstones} | ids ممسوحة محليًا=${purgedIds.length}`);
  await page.screenshot({ path: '/downloads/sweep-phone-after.png' });

  const localAfter = await page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('pro_finance_transactions') || '[]'); } catch { return []; }
  });
  const localFieldAfter = (localAfter || []).filter((r) => String(r?.scope || '').includes('field'));
  check('بعد المسحة: قائمة التليفون فضيت (مفيش صفوف ميدانية محفوظة)', localFieldAfter.length === 0, `عدد=${localFieldAfter.length}`);
  console.log('حالة الشاشة بعد المسحة:', afterText.includes('لا توجد مصروفات مسجّلة بعد') ? 'شاشة فاضية' : afterText.includes('مصروفاتي (0)') ? 'مصروفاتي (0)' : 'القسم مش مفتوح في اللقطة');
  check('بعد المسحة: المسحة سجلت الصف محليًا كممسوح', purgedIds.length === 1, `عدد=${purgedIds.length}`);
  check('بعد المسحة: المصروف لسه في مخزن المكتب', after.officeRows === 1, `عدد=${after.officeRows}`);
  check('بعد المسحة: الصافي زي ما هو (-٥٠)', after.officeNet === -50, `الصافي=${after.officeNet}`);
  check('بعد المسحة: مفيش حذف اتبعت للمكتب', after.deletedIds === 0 && after.tombstones === 0, `deleted=${after.deletedIds} tombstones=${after.tombstones}`);

  // وإجمالي المكتب على الشاشة
  const desk = await openApp(office.base + '/', { viewport: { width: 1024, height: 768 } });
  await desk.page.waitForTimeout(6000);
  const fin = desk.page.getByText('المالية وحسابات الموكلين', { exact: true }).first();
  if (await fin.count()) { await fin.click().catch(() => {}); await desk.page.waitForTimeout(3000); }
  const deskText = await screenText(desk.page);
  check('شاشة المكتب لسه فيها المصروف', deskText.includes('مصروف المسحة الأسبوعية') || deskText.includes('50'), deskText.slice(0, 80));
  await desk.page.screenshot({ path: '/downloads/sweep-office-finance.png' });
  await desk.browser.close();
} catch (error) {
  failures += 1;
  console.log(`FAIL  استثناء — ${error && error.message}`);
} finally {
  try { if (browser) await browser.close(); } catch {}
  try { office.child.kill('SIGKILL'); } catch {}
}

console.log(`\n${failures ? 'SWEEP_PROOF_FAILED' : 'SWEEP_PROOF_OK'} (${failures} فشل)`);
process.exit(failures ? 1 : 0);
