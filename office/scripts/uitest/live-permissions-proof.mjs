/**
 * الصلاحيات الحية على الجهاز (R-3) وبيانات الشاشة المقفولة (R-4).
 * من المكتب: نقفل وحدة «الموكلين» لحساب المساعد → على التليفون الشاشة تختفي
 * والمزامنة توقف، والمخزن المحلي ما يبقاش فيه موكلين. نفتحها تاني → الشاشة
 * ترجع والبيانات ترجع من غير إعادة تشغيل.
 */
import fs from 'node:fs';
import { startOffice, openApp, screenText , officeSecretHeader } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';

const now = Date.now();
const stamp = new Date(now).toISOString();
const clients = [
  { id: 'c_a', name: 'موكل مقفول 11111', phone: '01000000011', status: 'active', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp },
  { id: 'c_b', name: 'موكل مقفول 22222', phone: '01000000022', status: 'active', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp },
];
const cases = [
  { id: 'k_a', no: 'قضية ظاهرة 33333', client: 'موكل مقفول 11111', status: 'متداولة', court: 'أسيوط', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp },
  // 10 سجلات أقدم عشان نتأكد إن القائمة بتعرض آخر 8 بس
  ...Array.from({ length: 10 }, (_, i) => ({
    id: `k_old_${i}`, no: `قديمة ${9000 + i}`, client: 'موكل مقفول 22222', status: 'متداولة', court: 'أسيوط', branchId: 'main',
    created_at: stamp, updatedAt: now - (i + 2) * 60000, updated_at: new Date(now - (i + 2) * 60000).toISOString(),
  })),
];
const extraUsers = [
  { uid: 'u_gm', email: 'gm@x.example', username: 'pgm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] },
  { uid: 'u_as1', email: 'as1@x.example', username: 'as1', displayName: 'مساعد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
];

const office = await startOffice({ role: 'general_manager', port: 4191, clients, cases, extraUsers });
let failures = 0;
const check = (name, ok, detail) => { if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`); else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); } };
const gmHeaders = () => ({ 'Content-Type': 'application/json', 'x-legalai-device-id': 'pc_local', authorization: 'Bearer PCTOKEN', ...officeSecretHeader(office) });

try {
  const pr = await fetch(office.base + '/api/access/pairing-token', { method: 'POST', headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) }, body: JSON.stringify({ username: 'as1', role: 'assistant_lawyer', hubUrl: office.lanBase }) });
  const code = (await pr.json())?.pairing?.code;
  const dr = await fetch(office.lanBase + '/api/access/pair-device', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_as1', ...officeSecretHeader(office) }, body: JSON.stringify({ deviceId: 'phone_as1', code }) });
  const token = (await dr.json())?.deviceToken;
  check('تليفون المساعد اتربط', Boolean(token), token ? 'توكن موقّع' : 'مفيش توكن');

  const phone = await openApp(office.lanBase + '/', { viewport: { width: 390, height: 844 }, identity: { deviceId: 'phone_as1', token } });
  const p = phone.page;
  await p.waitForTimeout(8000);
  const localClients = () => p.evaluate(() => { try { return JSON.parse(localStorage.getItem('pro_clients') || '[]').length; } catch { return -1; } });

  let text = await screenText(p);
  check('قبل القفل: شاشة الموكلين ظاهرة على التليفون', text.includes('الموكلون'), '');
  check('قبل القفل: مخزن التليفون فيه الموكلين', (await localClients()) >= 2, `pro_clients=${await localClients()}`);

  // ── المكتب يقفل وحدة «الموكلين» لحساب المساعد
  const close = await fetch(office.base + '/api/access/users/u_as1/modules', { method: 'PATCH', headers: gmHeaders(), body: JSON.stringify({ modules: ['dashboard', 'cases', 'calendar-sessions', 'field-expenses', 'notes'] }) });
  const closeBody = await close.json().catch(() => null);
  check('المكتب قفل وحدة الموكلين للحساب', close.status === 200 && closeBody?.success !== false, `status=${close.status}`);

  // ── من غير إعادة تحميل: الشاشة تختفي والمخزن يتفضّى
  let hidden = false;
  for (let i = 0; i < 12; i++) {
    await p.waitForTimeout(5000);
    text = await screenText(p);
    if (!text.includes('الموكلون')) { hidden = true; break; }
  }
  check('بعد القفل: شاشة الموكلين اختفت من غير إعادة تشغيل', hidden, '');
  check('بعد القفل: مخزن التليفون ما بقاش فيه موكلين', (await localClients()) === 0, `pro_clients=${await localClients()}`);
  // المكتب ما بيتلمسش: القفل بيشيل القسم من التليفون بس
  const officeStore = JSON.parse(fs.readFileSync(office.dataDir + '/.office_sync_db.json', 'utf8'));
  check('بعد القفل: مخزن المكتب فيه الموكلين زي ما هو', (officeStore.clients || []).length === 2, `office clients=${(officeStore.clients || []).length}`);

  // ── المكتب يفتحها تاني
  const reopen = await fetch(office.base + '/api/access/users/u_as1/modules', { method: 'PATCH', headers: gmHeaders(), body: JSON.stringify({ modules: null }) });
  check('المكتب رجّع الصلاحية الافتراضية', reopen.status === 200, `status=${reopen.status}`);
  let back = false;
  for (let i = 0; i < 12; i++) {
    await p.waitForTimeout(5000);
    text = await screenText(p);
    if (text.includes('الموكلون')) { back = true; break; }
  }
  check('بعد الفتح: الشاشة رجعت من غير إعادة تشغيل', back, '');
  check('بعد الفتح: الموكلين رجعوا للمخزن', (await localClients()) >= 2, `pro_clients=${await localClients()}`);

  // ── R-6: شاشة المزامنة بتعرض آخر 8 سجلات حقيقية
  // واجهة التليفون في المتصفح: الوضع الرسمي ?demo=1&phone=1 (نفس اللي البرنامج بيستخدمه لشاشات الهاتف)
  // أول تحميل بيرجع بـ?phone=1/ (سيرفر التطوير بيضيف سلاش)، فبنعيد التحميل بالعنوان النضيف
  await p.goto(office.lanBase + '/?phone=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(3000);
  await p.goto(office.lanBase + '/?phone=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(8000);
  check('واجهة التليفون اتفعّلت في المتصفح', p.url().endsWith('/?phone=1'), p.url());
  // الشريط السفلي على التليفون: آخر زرار هو «المزيد»، واللوحة بتفتح بـ.more-sheet
  await p.locator('nav.mobile-bottomnav button').last().click({ timeout: 10000 });
  await p.waitForTimeout(1200);
  check('لوحة «المزيد» فتحت على التليفون', await p.locator('.more-sheet').isVisible().catch(() => false), '');
  await p.locator('.more-sheet button:has-text("المستخدمون والمزامنة")').first().click({ timeout: 10000 });
  await p.waitForTimeout(3000);
  // الشاشة دي فيها تبويبين: «المستخدمون والصلاحيات» و«الربط والمزامنة» — آخر السجلات في التاني
  await p.locator('button:has-text("الربط والمزامنة")').first().click({ timeout: 10000 });
  await p.waitForTimeout(3000);
  text = await screenText(p);
  check('شاشة المزامنة فيها قائمة «آخر السجلات»', text.includes('آخر السجلات'), text.slice(0, 200));
  const count = (text.match(/(\d+)\s*من آخر السجلات/) || [])[1];
  check('العدد المعلن 8 سجلات (من 13 سجل)', count === '8', `count=${count || 'none'}`);
  check('فيها أسماء حقيقية من مخزن المكتب', /11111|33333/.test(text), '');
  check('أحدث سجل ظاهر', text.includes('قضية ظاهرة 33333'), '');
  check('أقدم سجل مش ظاهر (القائمة بتقف عند 8)', !text.includes('قديمة 9009'), '');
  check('الدور على الشاشة مساعد محامي', text.includes('المحامي المساعد'), text.slice(0, 120));

  await phone.browser.close();
} finally {
  try { office.child.kill('SIGKILL'); } catch {}
}

console.log('');
if (failures > 0) { console.log(`${failures} فشل — الصلاحيات الحية أو آخر السجلات مش مظبوطة`); process.exitCode = 1; }
else console.log('LIVE_PERMISSIONS_OK — الشاشة بتختفي وترجع من غير إعادة تشغيل، والمخزن بيتفضّى، وآخر 8 سجلات ظاهرة');
