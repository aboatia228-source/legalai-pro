// إثبات إن الشاشة بتعرض السجلات اللي على القرص لما الواجهة تحمل هوية المكتب،
// وإن نفس الشاشة من غير هوية بتبان فاضية (وده اللي بيتقري غلط كأنه مسح بيانات).
import { chromium } from 'playwright';
import { startOffice, officeSecretHeader, screenText } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';

const clients = [
  { id: 'c_a', clientId: 'c_a', fullName: 'أحمد سيد الطيب', name: 'أحمد سيد الطيب', branchId: 'main', phone: '01000000001', createdAt: new Date().toISOString() },
  { id: 'c_b', clientId: 'c_b', fullName: 'منى عبد الرحمن', name: 'منى عبد الرحمن', branchId: 'main', phone: '01000000002', createdAt: new Date().toISOString() },
];
const cases = [{ id: 'k_a', caseId: 'k_a', caseNumber: '2024/318', title: 'نزاع عقاري — الطيب', clientId: 'c_a', branchId: 'main', status: 'active', createdAt: new Date().toISOString() }];
const office = await startOffice({ role: 'general_manager', port: 4641, clients, cases });
const results = [];
const check = (n, ok, d) => { results.push({ n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n} — ${d}`); };

try {
  const secret = office.officeUiSecret;
  // 1) متصفح المكتب بالكوكي: الشاشة لازم تعرض أسماء الموكلين من المخزن
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addCookies([{ name: 'legalai_office_ui', value: secret, domain: '127.0.0.1', path: '/', httpOnly: true }]);
  const page = await ctx.newPage();
  await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(7000);
  let text = await screenText(page);
  if (!text.includes('أحمد سيد الطيب')) {
    const nav = page.getByText('الموكلون', { exact: false }).first();
    if (await nav.count()) { await nav.click().catch(() => {}); await page.waitForTimeout(4000); text = await screenText(page); }
  }
  await page.screenshot({ path: '/downloads/office-records-with-identity.png', fullPage: false });
  check('بكوكي المكتب: أسماء الموكلين من المخزن ظاهرة', text.includes('أحمد سيد الطيب') && text.includes('منى عبد الرحمن'), text.slice(0, 120));
  await browser.close();

  // 2) نفس العنوان من غير هوية: مكتب فاضي (الشكل اللي بيتقري كأنه تنصيب جديد)
  const plainBrowser = await chromium.launch();
  const plainCtx = await plainBrowser.newContext({ viewport: { width: 1440, height: 900 } });
  const plainPage = await plainCtx.newPage();
  await plainPage.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await plainPage.waitForTimeout(6000);
  const plainText = await screenText(plainPage);
  await plainPage.screenshot({ path: '/downloads/office-records-without-identity.png', fullPage: false });
  check('من غير هوية: مفيش أسماء موكلين على الشاشة', !plainText.includes('أحمد سيد الطيب'), plainText.slice(0, 120));

  // 3) والسجلات موجودة على القرص في الحالتين
  const snap = await fetch(office.base + '/api/sync', { headers: officeSecretHeader(office) });
  const body = await snap.json().catch(() => ({}));
  const onDisk = (body?.data?.clients || body?.clients || []).length;
  check('المخزن فيه السجلات بعد كل ده', onDisk === 2, `عملاء=${onDisk}`);
  await plainBrowser.close();
} finally { try { office.child.kill('SIGKILL'); } catch {} }

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${failed ? 'RECORDS_ON_SCREEN_FAILED' : 'RECORDS_ON_SCREEN_OK'} ${results.length - failed}/${results.length}`);
process.exit(failed ? 1 : 0);
