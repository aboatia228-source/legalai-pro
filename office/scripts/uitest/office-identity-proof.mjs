/**
 * ثغرة الهوية المحلية: مفيش برنامج على جهاز المكتب ياخد صلاحية مدير عام من غير سر.
 * 1) طلب من غير سر ولا كوكي → مرفوض.
 * 2) طلب بالسر (زي تطبيق المكتب) → هوية المكتب شغالة زي الأول.
 * 3) اللينك المحلي /office-ui?t=… بيحط كوكي، والمتصفح بالكوكي بيشتغل زي ما هو.
 * 4) متصفح من غير كوكي على نفس الجهاز → مش مدير عام.
 */
import { chromium } from 'playwright';
import { startOffice, openApp, screenText } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';

const office = await startOffice({ role: 'general_manager', port: 4251 });
let failures = 0;
const check = (n, ok, d) => { if (ok) console.log(`PASS  ${n}${d ? ' — ' + d : ''}`); else { failures++; console.log(`FAIL  ${n} — ${d}`); } };

try {
  const secret = office.officeUiSecret;
  check('السر المحلي اتولد', /^[a-f0-9]{48}$/.test(secret || ''), secret ? '48 حرف' : 'مفيش');

  const who = async (headers = {}) => {
    const r = await fetch(office.base + '/api/access/whoami', { headers });
    return r.json();
  };
  const bare = await who();
  check('طلب من غير سر: مش هوية مكتب', bare.authenticated !== true, `authenticated=${bare.authenticated} source=${bare.source}`);
  const wrong = await who({ 'x-legalai-office-ui': 'f'.repeat(48) });
  check('طلب بسر غلط: مرفوض', wrong.authenticated !== true, `authenticated=${wrong.authenticated}`);
  const withSecret = await who({ 'x-legalai-office-ui': secret });
  check('طلب بالسر: هوية المكتب شغالة', withSecret.authenticated === true && withSecret.role === 'general_manager', `role=${withSecret.role}`);

  // اللينك المحلي بيحط الكوكي
  const okLink = await fetch(office.base + '/office-ui?t=' + secret, { redirect: 'manual' });
  const setCookie = okLink.headers.get('set-cookie') || '';
  check('اللينك المحلي بيرد بتحويل وكوكي', okLink.status >= 300 && okLink.status < 400 && /legalai_office_ui=/.test(setCookie), `status=${okLink.status}`);
  const badLink = await fetch(office.base + '/office-ui?t=' + 'a'.repeat(48), { redirect: 'manual' });
  check('لينك بسر غلط مرفوض', badLink.status === 403, `status=${badLink.status}`);

  // المتصفح بالكوكي: زي الأول بالظبط
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addCookies([{ name: 'legalai_office_ui', value: secret, domain: '127.0.0.1', path: '/', httpOnly: true }]);
  const page = await ctx.newPage();
  await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const text = await screenText(page);
  check('متصفح بالكوكي: لوحة تحكم المكتب ظاهرة', text.includes('محطة التحكم المركزية') || text.includes('المدير العام'), text.slice(0, 100));
  await browser.close();

  // متصفح من غير كوكي ولا سر: مش مدير عام
  const plain = await openApp(office.base + '/', { viewport: { width: 1440, height: 900 } });
  // openApp بيبعت السر من البيئة — بنشيله هنا عشان نمثل متصفح عادي
  await plain.page.context().clearCookies();
  const plainBrowser = await chromium.launch();
  const plainCtx = await plainBrowser.newContext({ viewport: { width: 1440, height: 900 } });
  const plainPage = await plainCtx.newPage();
  await plainPage.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await plainPage.waitForTimeout(6000);
  const plainText = await screenText(plainPage);
  check('متصفح من غير كوكي: مش لوحة تحكم مدير عام', !plainText.includes('محطة التحكم المركزية'), plainText.slice(0, 100));
  await plainBrowser.close();
  await plain.browser.close();
} finally { try { office.child.kill('SIGKILL'); } catch {} }

console.log('');
if (failures > 0) { console.log(`${failures} فشل — الهوية المحلية لسه مكشوفة`); process.exitCode = 1; }
else console.log('OFFICE_IDENTITY_OK — هوية المكتب محتاجة سر محلي أو كوكي، والباقي مرفوض');
