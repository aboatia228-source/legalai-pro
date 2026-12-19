// شاشة المكتب لازم تعرض اللي التليفون رفعه وهي فاتحة — من غير إعادة فتح.
import { chromium } from 'playwright';
import { startOffice, officeSecretHeader, screenText } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';
const now = new Date().toISOString();
const clients = [{ id: 'c1', clientId: 'c1', fullName: 'أحمد سيد الطيب', name: 'أحمد سيد الطيب', branchId: 'main', status: 'active', createdAt: now, updatedAt: now }];
const cases = [{ id: 'k1', caseId: 'k1', caseNumber: '2024/1', title: 'قضية', clientId: 'c1', branchId: 'main', status: 'active', createdAt: now, updatedAt: now }];
const extraUsers = [{ uid: 'u_as', email: 'as@x.example', username: 'as', displayName: 'مساعد', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: [] }];
const office = await startOffice({ role: 'general_manager', port: 4721, clients, cases, extraUsers });
let ok = 0; let total = 0;
const check = (n, cond, d) => { total += 1; if (cond) ok += 1; console.log(`${cond ? 'OK  ' : 'FAIL'} ${n} — ${d}`); };
try {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addCookies([{ name: 'legalai_office_ui', value: office.officeUiSecret, domain: '127.0.0.1', path: '/', httpOnly: true }]);
  const page = await ctx.newPage();
  await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(9000);
  const before = await screenText(page);
  check('المكتب فتح بالموكل الأصلي', before.includes('أحمد سيد الطيب'), '');

  // التليفون بيرفع موكل جديد والمكتب فاتح
  const pr = await fetch(office.base + '/api/access/pairing-token', { method: 'POST', headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) }, body: JSON.stringify({ username: 'as', role: 'general_manager', hubUrl: office.lanBase }) });
  const code = (await pr.json())?.pairing?.code;
  const dr = await fetch(office.lanBase + '/api/access/pair-device', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_x', ...officeSecretHeader(office) }, body: JSON.stringify({ deviceId: 'phone_x', code }) });
  const token = (await dr.json())?.deviceToken || '';
  const pushed = { id: 'c_new', clientId: 'c_new', fullName: 'منى عبد الرحمن', name: 'منى عبد الرحمن', branchId: 'main', status: 'active', createdAt: now, updatedAt: now };
  const up = await fetch(office.lanBase + '/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_x', authorization: `Bearer ${token}` }, body: JSON.stringify({ deviceId: 'phone_x', data: { clients: [pushed] } }) });
  check('التليفون رفع الموكل الجديد', up.status === 200, `HTTP ${up.status}`);

  // من غير أي إعادة تحميل: الشاشة تعرضه في حدود ١٥ ثانية
  let seen = false;
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(3000);
    const t = await screenText(page);
    if (t.includes('منى عبد الرحمن')) { seen = true; break; }
  }
  check('الشاشة عرضت الموكل الجديد والتليفون فاتح (من غير إعادة فتح)', seen, seen ? 'ظهر' : 'ما ظهرش في ١٨ ثانية');
  await page.screenshot({ path: '/downloads/office-live-refresh.png' });
  await b.close();
} finally { try { office.child.kill('SIGKILL'); } catch {} }
console.log(`\n${ok === total ? 'LIVE_REFRESH_OK' : 'LIVE_REFRESH_FAILED'} ${ok}/${total}`);
process.exit(ok === total ? 0 : 1);
