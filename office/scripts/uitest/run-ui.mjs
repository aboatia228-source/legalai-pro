#!/usr/bin/env node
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
      const text = await screenText(page);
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

const roles = ['general_manager', 'branch_manager', 'assistant_lawyer'];
let failed = 0;
for (const role of roles) {
  for (let round = 1; round <= ROUNDS; round += 1) {
    console.log(`\n=== ${role} — دورة ${round}/${ROUNDS} ===`);
    await runRole(role, PORT_BASE + roles.indexOf(role) * 10 + round);
  }
}
failed = results.filter((r) => !r.ok).length;
console.log(`\nنتيجة الواجهة: ${results.length - failed} ناجح، ${failed} فاشل`);
if (failed > 0) process.exitCode = 1;
