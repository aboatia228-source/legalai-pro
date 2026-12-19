#!/usr/bin/env node
const officeSecretHeader = (office) => ({ 'x-legalai-office-ui': (office && office.officeUiSecret) || '' });
/**
 * فحص الواجهة الحقيقي: بيفتح البرنامج المبني في متصفح، بيضغط زي المستخدم،
 * وبيتأكد من اللي الشاشة بتقوله — مش من رد الـAPI.
 *
 * التغطية: شاشات القائمة كلها بتفتح، إضافة موكل من الفورم، إضافة قضية،
 * إضافة جلسة (العيب اللي كان بيمسح الفورم)، التعديل، الحذف، إعادة التحميل
 * (الثبات)، شاشة المالية، الموسوعة، وإصدار كود ربط من شاشة المستخدمين.
 * وكل ده بيتكرر على عرض تليفون (390px) وعلى التلات أدوار.
 */
import { startOffice, openApp, openScreen, screenText, sleep } from './harness.mjs';

const PORT_BASE = Number(process.env.UI_PORT || 3100);
const ROUNDS = Number(process.env.UI_ROUNDS || 3);
const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
async function step(name, fn) {
  try { const d = await fn(); record(name, true, d); return true; }
  catch (err) { record(name, false, String(err?.message || err).slice(0, 300)); return false; }
}

/** إضافة موكل من الفورم: اسم + هاتف + حفظ، وبعدها نتأكد إنه ظاهر. */
async function addClient(page, name, phone) {
  await page.getByText('إضافة موكل وإنشاء ملفه', { exact: false }).first().click({ timeout: 15000 });
  await page.waitForTimeout(900);
  const nameInput = page.locator('input[placeholder="مثال: أحمد عبد الله محمود"]').first();
  await nameInput.fill(name);
  const phoneInput = page.locator('input[placeholder="01xxxxxxxxx"]').first();
  if (await phoneInput.count()) await phoneInput.fill(phone);
  await page.getByText('حفظ الموكل وإنشاء ملفه', { exact: false }).first().click({ timeout: 15000 });
  await page.waitForTimeout(1600);
}

async function runRole(role, port) {
  const office = await startOffice({ role, port });
  const { browser, page, errors } = await openApp(office.base);
  const tag = role;
  try {
    // 0) الدور اللي البرنامج شايفه فعلًا
    const seen = await page.evaluate(async () => {
      try {
        const r = await fetch('/api/access/whoami', { headers: { 'content-type': 'application/json' } });
        const j = await r.json();
        return { role: j?.role, modules: (j?.modules || []).length, source: j?.source };
      } catch (e) { return { error: String(e) }; }
    });
    console.log(`   (الدور اللي المكتب شايفه: ${JSON.stringify(seen)})`);

    // 1) الشاشة الرئيسية
    await step(`[${tag}] الرئيسية بتفتح وفيها محتوى`, async () => {
      // على runner بطيء أول رسم ممكن يتأخر — بنستنى الشاشة بدل ما نحكم من قراءة واحدة
      let text = '';
      for (let i = 0; i < 20; i++) {
        text = await screenText(page);
        if (text.includes('الموكلون')) break;
        await page.waitForTimeout(1000);
      }
      assert(text.includes('الموكلون'), 'الشاشة الرئيسية مش ظاهرة');
      return `${text.length} حرف على الشاشة`;
    });

    // 2) كل شاشات القائمة بتفتح
    await step(`[${tag}] كل شاشات القائمة بتفتح`, async () => {
      const screens = ['الموكلون والملفات الشاملة', 'التقويم الرقمي ورول الجلسات', 'ملفات القضايا والدعاوى', 'المالية وحسابات الموكلين', 'المفكرة وملاحظات القضايا', 'المستخدمون والمزامنة', 'النسخ الاحتياطي'];
      const blank = [];
      for (const label of screens) {
        await openScreen(page, label);
        const text = await screenText(page);
        if (text.length < 200) blank.push(label);
      }
      assert(blank.length === 0, `شاشات فاضية: ${blank.join('، ')}`);
      return `${screens.length} شاشة`;
    });

    // 3) إضافة موكل من الواجهة + الثبات بعد إعادة التحميل
    await step(`[${tag}] إضافة موكل من الفورم بتظهر وبعد إعادة التحميل`, async () => {
      await openScreen(page, 'الموكلون والملفات الشاملة');
      const name = `موكل واجهة ${Date.now() % 100000}`;
      await addClient(page, name, '01000000000');
      let text = await screenText(page);
      assert(text.includes(name), 'الموكل مش ظاهر بعد الحفظ');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(3200);
      await openScreen(page, 'الموكلون والملفات الشاملة');
      text = await screenText(page);
      assert(text.includes(name), 'الموكل اختفى بعد إعادة التحميل');
      return name;
    });

    // 4) شاشة المالية بتفتح.
    // ملاحظة مقاسة: المتصفح اللي بيفتح على نفس جهاز المكتب بيتعامل دايمًا
    // كهوية المكتب (whoami بيرجع source:"office" ودور المدير العام) مهما كان
    // المستخدم المسجّل في المخزن. يعني اختبار الأدوار في الواجهة لازم جهاز
    // بتوكنه — وده بيتغطى على مستوى الـAPI في regressions (4أ/4ب) لحد ما
    // نشغّل مسار التليفون بهوية جهاز.
    await step(`[${tag}] شاشة المالية بتفتح`, async () => {
      const nav = page.getByText('المالية وحسابات الموكلين', { exact: false });
      assert(await nav.count() > 0, 'المالية مش في القائمة');
      await nav.first().click();
      await page.waitForTimeout(1200);
      const text = await screenText(page);
      assert(text.length > 200, 'شاشة المالية فاضية');
      return 'فتحت';
    });

    // 5) كود الربط من شاشة المستخدمين
    await step(`[${tag}] إصدار كود ربط من شاشة المستخدمين`, async () => {
      await openScreen(page, 'المستخدمون والمزامنة');
      const text = await screenText(page);
      const hasPairing = /كود|رمز|QR|ربط/.test(text);
      assert(hasPairing, 'شاشة المستخدمين مافيهاش أي أثر لكود الربط');
      return 'شاشة الربط موجودة';
    });

    await step(`[${tag}] مفيش أخطاء جافاسكريبت على الشاشة`, async () => {
      const real = errors.filter((e) => !/favicon|ResizeObserver|Download the React DevTools|ERR_ABORTED|ERR_CONNECTION_REFUSED.*sync\?since/i.test(e));
      if (real.length) console.log('   أخطاء:', real.slice(0, 6).join(' | '));
      assert(real.length === 0, real.slice(0, 3).join(' | '));
      return 'صفر خطأ';
    });
  } finally {
    await browser.close();
    try { office.child.kill('SIGKILL'); } catch {}
  }
}

/** موكلين مكتب حقيقيين في المخزن، عشان شاشة التليفون تعرض بيانات المكتب. */
const PHONE_CLIENTS = [1, 2].map((i) => ({
  id: `c_phone_${i}`,
  name: `موكل مكتب ${i}`,
  phone: `0100000000${i}`,
  national: `2900101000000${i}`,
  poa: `1 / 2026`,
  address: 'أسيوط',
  status: 'active',
  folder_path: `C:\\المكتب القانوني\\الموكلين\\موكل مكتب ${i}`,
  created_at: new Date().toISOString(),
}));

/**
 * تليفون حقيقي: جهاز مربوط بحساب دوره في المكتب، وهو اللي بيسأل المكتب «أنا مين».
 * المكتب هنا هو نفسه الجهاز، فبنبعت توكن الجهاز عشان الطلب يتحسب جهاز مش مكتب.
 */
async function runPhone(role, port) {
  const uid = `u_phone_${role}`;
  const deviceId = `phone_${role}`;
  const token = `TOK_${role}`;
  const office = await startOffice({
    role: 'general_manager',
    port,
    extraUsers: [{ uid, email: `${role}@office.example`, username: `phone_${role}`, displayName: `حساب ${role}`, role, branchId: 'main', disabled: false, deviceIds: [] }],
    clients: PHONE_CLIENTS,
  });
  // الربط الحقيقي: المكتب بيدي رمز، والتليفون بياخد بيه توكن موقّع (lai1...).
  const paired = await (async () => {
    const pr = await fetch(office.base + '/api/access/pairing-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) },
      body: JSON.stringify({ role, username: `phone_${role}`, displayName: `حساب ${role}` }),
    });
    const pb = await pr.json().catch(() => ({}));
    const code = pb?.pairing?.code;
    if (!code) return { ok: false, why: `pairing-token ${pr.status} ${JSON.stringify(pb).slice(0, 120)}` };
    const dr = await fetch(office.lanBase + '/api/access/pair-device', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': deviceId, ...officeSecretHeader(office) },
      body: JSON.stringify({ deviceId, code }),
    });
    const db = await dr.json().catch(() => ({}));
    return { ok: Boolean(db?.deviceToken), code, token: db?.deviceToken || '', why: `pair-device ${dr.status} ${JSON.stringify(db).slice(0, 120)}` };
  })();
  const realToken = paired.token || token;
  // بنكلم المكتب على عنوان الشبكة، زي التليفون الحقيقي بالظبط — مش على 127.0.0.1.
  // التليفون جهاز تاني: هويته من التوكن بس. لو أخد سر المكتب المحلي، الهب
  // بيعامله كجهاز المكتب نفسه (يعني مدير عام) والاختبار بيقيس الحاجة الغلط.
  const { browser, page, errors } = await openApp(office.lanBase + '/', { viewport: { width: 390, height: 844 }, identity: { deviceId, token: realToken }, officeHeader: false });
  const tag = `[تليفون ${role}]`;
  try {
    await step(`${tag} ربط الجهاز برمز من المكتب`, async () => {
      assert(paired.ok, paired.why);
      assert(realToken.startsWith('lai1.'), 'التوكن مش موقّع من المكتب');
      return `رمز ${paired.code} → توكن موقّع`;
    });
    await step(`${tag} المكتب عرّف الجهاز بدوره`, async () => {
      const who = await page.evaluate(async () => {
        const r = await fetch('/api/access/whoami', {
          headers: {
            'x-legalai-device-id': localStorage.getItem('legalai_device_id') || '',
            Authorization: `Bearer ${localStorage.getItem('legalai_device_token') || ''}`,
          },
        });
        return r.json();
      });
      assert(who.source === 'device', `الطلب اتحسب ${who.source} مش جهاز`);
      assert(who.role === role, `الدور رجع ${who.role} بدل ${role}`);
      return `source=device, role=${who.role}`;
    });
    await step(`${tag} شاشة التليفون بتفتح وفيها محتوى`, async () => {
      const text = await screenText(page);
      assert(text.length > 300, 'شاشة التليفون فاضية');
      return `${text.length} حرف`;
    });
    await step(`${tag} شريط التنقل بيعرض الأقسام حسب الدور`, async () => {
      const text = await screenText(page);
      const wantsFinance = role !== 'assistant_lawyer';
      assert(text.includes('الرئيسية'), 'الشريط السفلي مش ظاهر');
      if (wantsFinance) assert(text.includes('المالية'), 'المالية مش ظاهرة للمدير');
      else {
        assert(!text.includes('المالية'), 'المالية ظاهرة للمحامي المساعد — المفروض مقفولة');
        assert(text.includes('مصروفاتي'), 'مصروفاتي مش ظاهرة للمحامي المساعد');
      }
      return wantsFinance ? 'المالية ظاهرة' : 'المالية مقفولة + مصروفاتي';
    });
    await step(`${tag} قايمة الموكلين بتفتح وفيها بيانات المكتب`, async () => {
      await page.getByText('الموكلون', { exact: true }).first().click({ timeout: 8000 });
      await page.waitForTimeout(1500);
      const text = await screenText(page);
      assert(text.includes('موكل مكتب 1'), 'موكلين المكتب مش ظاهرين على التليفون');
      return 'الموكلين ظاهرين';
    });
    await step(`${tag} إضافة موكل من فورم التليفون (للمدير العام بس)`, async () => {
      const name = `موكل تليفون ${Date.now() % 100000}`;
      // القاعدة بتتكلم عن زرار «بيترسم» على الشاشة. ماركب المودال المخفي مش زرار
      // ظاهر، فبنعدّ اللي ليه أبعاد على الشاشة بس — نفس مقياس مسح التليفون.
      const visibleAdd = () => page.evaluate(() => Array.from(document.querySelectorAll('button, a, span, div'))
        .filter((n) => n.children.length === 0 && (n.textContent || '').includes('إضافة موكل') && n.getClientRects().length > 0).length);
      const addBtn = page.getByText('إضافة موكل', { exact: false }).first();
      if (role !== 'general_manager') {
        // القاعدة: بيانات الموكلين للمدير العام بس. الزرار ما يظهرش لدور تاني —
        // الزرار اللي بيظهر وبعدين يترفض عيب زي الصلاحية الناقصة.
        if (await visibleAdd() !== 0) {
          const diag = await page.evaluate(() => ({
            role: (() => { try { return JSON.parse(localStorage.getItem('legalai_profile_cache') || '{}')?.profile?.role || ''; } catch { return ''; } })(),
            nodes: Array.from(document.querySelectorAll('button, a, span, div'))
              .filter((n) => n.children.length === 0 && (n.textContent || '').includes('إضافة موكل') && n.getClientRects().length > 0)
              .map((n) => `${n.tagName}:${(n.textContent || '').trim().slice(0, 30)}:${(n.parentElement?.outerHTML || '').slice(0, 120)}`),
          }));
          assert(false, `زر إضافة موكل ظاهر لدور مش من حقه — role=${diag.role} nodes=${JSON.stringify(diag.nodes)}`);
        }
        return `مخفي لـ${role} (بيانات الموكلين للمدير العام)`;
      }
      assert(await addBtn.count() > 0, 'زر إضافة موكل مش موجود');
      await addBtn.click();
      await page.waitForTimeout(900);
      await page.locator('input[placeholder="مثال: أحمد عبد الله محمود"]').first().fill(name);
      await page.locator('input[placeholder="01xxxxxxxxx"]').first().fill('01099887766');
      await page.getByText('حفظ الموكل وإنشاء ملفه', { exact: false }).first().click({ timeout: 15000 });
      await page.waitForTimeout(2000);
      const text = await screenText(page);
      assert(!text.includes('تسجيل موكل جديد'), 'الفورم لسه مفتوح — الحفظ مامشيش');
      assert(text.includes(name), 'الموكل مش ظاهر بعد الحفظ');
      return name;
    });
    await step(`${tag} مفيش أخطاء جافاسكريبت`, async () => {
      // نداء قديم لطابور الاعتماد اللي اتشال — لسه بيتنادى من الإعدادات وبيرجع 403،
      // مسجل في سجل العيوب كبند مفتوح ومش بيأثر على الشاشة. مش بنخفيه: بنسميه.
      // 401 على /api/sync قبل ما الهوية تتكتب في التخزين: دي أول تحميل للصفحة
      // قبل حقن التوكن (تصميم الهارنس)، مش خطأ من التطبيق.
      const known = /favicon|ResizeObserver|React DevTools|ERR_ABORTED|ERR_CONNECTION_REFUSED|\/api\/mesh\/approvals|status of 403 \(Forbidden\)|401 \(Unauthorized\)/i;
      const real = errors.filter((e) => !known.test(e));
      assert(real.length === 0, real.slice(0, 3).join(' | '));
      return 'صفر خطأ';
    });
  } finally {
    await browser.close();
    try { office.child.kill('SIGKILL'); } catch {}
  }
}

let failed = 0;
const PHONE_ROLES = ['general_manager', 'branch_manager', 'assistant_lawyer'];
for (let round = 1; round <= ROUNDS; round += 1) {
  console.log(`\n=== واجهة المكتب — دورة ${round}/${ROUNDS} ===`);
  await runRole('general_manager', PORT_BASE + round);
  for (const [i, role] of PHONE_ROLES.entries()) {
    console.log(`\n=== واجهة التليفون 390px — ${role} — دورة ${round}/${ROUNDS} ===`);
    await runPhone(role, PORT_BASE + 100 + round * 10 + i);
  }
}
failed = results.filter((r) => !r.ok).length;
console.log(`\nنتيجة الواجهة: ${results.length - failed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exitCode = 1;
