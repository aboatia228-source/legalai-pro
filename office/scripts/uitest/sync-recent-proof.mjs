/**
 * R-6: شاشة المزامنة على تليفون المحامي المساعد بتعرض آخر 8 سجلات حقيقية من مخزن المكتب.
 * بنفتح واجهة التليفون في المتصفح (?phone=1) بهوية جهاز مربوط فعلاً، وبنقرا اللي على الشاشة.
 */
import { startOffice, openApp, screenText , officeSecretHeader } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';

const now = Date.now();
const stamp = new Date(now).toISOString();
const clients = [
  { id: 'c_a', name: 'موكل حديث 11111', phone: '01000000011', status: 'active', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp },
  { id: 'c_b', name: 'موكل حديث 22222', phone: '01000000022', status: 'active', branchId: 'main', created_at: stamp, updatedAt: now - 60000, updated_at: new Date(now - 60000).toISOString() },
];
const cases = [
  { id: 'k_a', no: 'ظاهرة 33333', client: 'موكل حديث 11111', status: 'متداولة', court: 'أسيوط', branchId: 'main', created_at: stamp, updatedAt: now - 2000, updated_at: new Date(now - 2000).toISOString() },
  ...Array.from({ length: 10 }, (_, i) => ({
    id: `k_old_${i}`, no: `قديمة ${9000 + i}`, client: 'موكل حديث 22222', status: 'متداولة', court: 'أسيوط', branchId: 'main',
    created_at: stamp, updatedAt: now - (i + 2) * 60000, updated_at: new Date(now - (i + 2) * 60000).toISOString(),
  })),
];
const extraUsers = [{ uid: 'u_as1', email: 'as1@x.example', username: 'as1', displayName: 'مساعد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }];

const office = await startOffice({ role: 'general_manager', port: 4194, clients, cases, extraUsers });
let failures = 0;
const check = (name, ok, detail) => { if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`); else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); } };

try {
  const pr = await fetch(office.base + '/api/access/pairing-token', { method: 'POST', headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) }, body: JSON.stringify({ username: 'as1', role: 'assistant_lawyer', hubUrl: office.lanBase }) });
  const code = (await pr.json())?.pairing?.code;
  const dr = await fetch(office.lanBase + '/api/access/pair-device', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_as1', ...officeSecretHeader(office) }, body: JSON.stringify({ deviceId: 'phone_as1', code }) });
  const token = (await dr.json())?.deviceToken;
  check('تليفون المساعد اتربط', Boolean(token), token ? 'توكن موقّع' : 'مفيش توكن');

  const phone = await openApp(office.lanBase + '/', { viewport: { width: 390, height: 844 }, identity: { deviceId: 'phone_as1', token } });
  const p = phone.page;
  await p.waitForTimeout(6000);
  // أول تحميل بيرجع بـ?phone=1/ (سلاش زيادة)، فبنعيد التحميل بالعنوان النضيف
  await p.goto(office.lanBase + '/?phone=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(2500);
  await p.goto(office.lanBase + '/?phone=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(7000);
  check('واجهة التليفون اتفعّلت', p.url().endsWith('/?phone=1'), p.url());

  await p.locator('nav.mobile-bottomnav button').last().click({ timeout: 10000 });
  await p.waitForTimeout(1200);
  check('لوحة «المزيد» فتحت', await p.locator('.more-sheet').isVisible().catch(() => false), '');
  await p.locator('.more-sheet button:has-text("المستخدمون والمزامنة")').first().click({ timeout: 10000 });
  await p.waitForTimeout(2500);
  await p.locator('button:has-text("الربط والمزامنة")').first().click({ timeout: 10000 });
  await p.waitForTimeout(3000);

  const text = await screenText(p);
  check('شاشة المزامنة فيها «آخر ما تمت مزامنته»', text.includes('آخر ما تمت مزامنته'), text.slice(0, 160));
  const count = (text.match(/(\d+)\s*من آخر السجلات/) || [])[1];
  check('العدد المعلن 8 سجلات من 13', count === '8', `count=${count || 'none'}`);
  check('أسماء حقيقية من مخزن المكتب', /11111|33333/.test(text), '');
  check('أحدث سجل ظاهر', text.includes('موكل حديث 11111') || text.includes('ظاهرة 33333'), '');
  check('أقدم سجل مش ظاهر (القائمة بتقف عند 8)', !text.includes('قديمة 9009'), '');
  check('الدور على الشاشة محامي مساعد', text.includes('المحامي المساعد'), text.slice(0, 100));
  await phone.browser.close();
} finally { try { office.child.kill('SIGKILL'); } catch {} }

console.log('');
if (failures > 0) { console.log(`${failures} فشل — آخر 8 سجلات مش مظبوطة`); process.exitCode = 1; }
else console.log('SYNC_RECENT_OK — آخر 8 سجلات حقيقية ظاهرة على تليفون المحامي المساعد');
