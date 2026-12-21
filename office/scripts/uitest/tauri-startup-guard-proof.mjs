import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

// حارسين على التشغيل، والاتنين بيمنعوا إن مكتب حد يتفتح أو يتكتب فوقه:
//   ١) مخزن موجود على الجهاز من غير سجل إعداد للتنصيب ده → البرنامج ما يفتحوش.
//   ٢) مفيش منفذ فاضي وقت الإعداد → الإعداد يرفض بالاسم، وما يتعملش مكتب نص.
// الاختبار القديم كان بيدوّر على نصوص من نسخة قديمة («منفذ المكتب مشغول» عند
// التشغيل، «لقت قاعدة بيانات قديمة») ومالقاهاش، لأن السلوك اتغيّر: المنفذ بقى
// شرط في الإعداد مش في التشغيل، والمخزن الغريب ليه صفحة سبب باسمه.
assert.equal(process.env.GITHUB_ACTIONS, 'true', 'CI fixture only');
assert.ok(process.env.RUNNER_TEMP && process.env.TAURI_EXE);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function launch(appData, debugPort) {
  const app = spawn(process.env.TAURI_EXE, [], { env: { ...process.env, APPDATA: appData, LEGALAI_TAURI_DEBUG_PORT: String(debugPort) }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${debugPort}`;
  let browser = null;
  for (let attempt = 0; attempt < 160 && !browser; attempt += 1) {
    try {
      const tabs = await fetch(`${base}/json/list`).then((r) => r.json());
      if (tabs.some((t) => t.type === 'page')) browser = await chromium.connectOverCDP(base);
    } catch { /* لسه بيقوم */ }
    if (!browser) await sleep(200);
  }
  assert.ok(browser, 'startup window did not appear');
  // نافذة «جاري تشغيل سيرفر المكتب» بتتفتح قبل نافذة المشكلة، فبنقيس صفحة
  // المشكلة نفسها مش أول صفحة ظهرت.
  const pages = browser.contexts()[0].pages().filter((p) => !/starting\.html/.test(p.url()));
  return { app, browser, page: pages[0] || browser.contexts()[0].pages()[0] };
}

async function stop(app, browser) {
  await browser?.close().catch(() => {});
  if (app?.pid) { try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* خلص */ } }
}

// ١) نسخة إلكترون قديمة على نفس الجهاز: البرنامج بيفتح مكتب جديد ويعمل عادي،
//    وما بيلمسش مجلد البيانات القديمة، وبيقول مرة واحدة إن البيانات لسه مكانها.
{
  const appData = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'tauri-guard-legacy-'));
  const root = path.join(appData, 'LegalAIPro-Main');
  fs.mkdirSync(root, { recursive: true });
  const target = path.join(root, '.office_sync_db.json');
  const before = '{"clients":[{"id":"synthetic-original"}]}';
  fs.writeFileSync(target, before, 'utf8');
  const { app, browser, page } = await launch(appData, 9232);
  try {
    // البرنامج بيفتح شاشة الإعداد عادي — مش بيقف.
    await page.locator('#office-name').waitFor({ timeout: 20000 });
    await page.locator('#office-name').fill('مكتب بعد نسخة قديمة');
    await page.getByRole('button', { name: 'حفظ وفتح المكتب' }).click();
    // مجلد البيانات القديمة زي ما هو بالحرف.
    assert.equal(fs.readFileSync(target, 'utf8'), before, 'مجلد البيانات القديمة اتغيّر');
    // إشعار واحد: بنستنى السطر يظهر في سجل المكتب (الإعداد بيفتح نافذة ويقوم
    // الهب، فالثانية أو التانية اللي بعد الضغط مش كفاية).
    const logPath = path.join(appData, 'LegalAIPro-Offices', 'hub.log');
    // الغلاف بقى بيستنى المخزن يبقى جاهز قبل ما يفتح المكتب، فأول تشغيل على
    // مخزن جديد بياخد وقت أطول من الأول — الانتظار هنا بيغطي ٧٥ ثانية.
    let log = '';
    for (let attempt = 0; attempt < 150; attempt += 1) {
      log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
      if (log.includes('legacy store present: notice shown')) break;
      await page.waitForTimeout(500);
    }
    if (!log.includes('legacy store present: notice shown')) {
      // سجل المكتب نفسه بيقول الهب وصل لفين: ready ولا startup blocked.
      let officeLog = '';
      try {
        const dirs = fs.readdirSync(path.join(appData, 'LegalAIPro-Offices')).filter((n) => n.startsWith('office-'));
        for (const d of dirs) {
          const f = path.join(appData, 'LegalAIPro-Offices', d, 'hub.log');
          if (fs.existsSync(f)) officeLog += fs.readFileSync(f, 'utf8');
        }
      } catch { /* مفيش */ }
      assert.fail(`مفيش إشعار بالبيانات القديمة — سجل الجذر: ${log.slice(-300)} — سجل المكتب: ${officeLog.slice(-600)}`);
    }
    const offices = fs.readdirSync(path.join(appData, 'LegalAIPro-Offices')).filter((n) => n.startsWith('office-'));
    assert.equal(offices.length, 1, 'المكتب الجديد ما اتعملش');
    console.log('TAURI_LEGACY_NOTICE_OK old_store_untouched=yes new_office_created=yes app_started=yes');
  } finally {
    await stop(app, browser);
  }
}

// ٢) منفذ مشغول وقت الإعداد: البرنامج بياخد أول منفذ فاضي بعده،
//    المكتب بيقوم على منفذ تاني — مش بيقف ومش بياخد منفذ حد.
{
  const appData = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'tauri-guard-port-'));
  const listener = net.createServer((socket) => socket.destroy());
  await new Promise((resolve, reject) => listener.once('error', reject).listen(3000, '127.0.0.1', resolve));
  const { app, browser, page } = await launch(appData, 9233);
  try {
    await page.locator('#office-name').fill('مكتب المنفذ');
    await page.getByRole('button', { name: 'حفظ وفتح المكتب' }).click();
    const offices = path.join(appData, 'LegalAIPro-Offices');
    let dir = null;
    for (let attempt = 0; attempt < 60 && !dir; attempt += 1) {
      const made = fs.existsSync(offices) ? fs.readdirSync(offices).filter((n) => n.startsWith('office-')) : [];
      if (made.length) dir = path.join(offices, made[0]);
      else await page.waitForTimeout(500);
    }
    assert.ok(dir, 'المكتب ما اتعملش والمنفذ 3000 كان مشغول');
    const record = JSON.parse(fs.readFileSync(path.join(dir, '.office_setup.json'), 'utf8'));
    assert.notEqual(Number(record.hubPort), 3000, 'المكتب خد منفذ مشغول');
    console.log(`TAURI_PORT_FALLBACK_OK busy_port=3000 chosen_port=${record.hubPort}`);
    await page.screenshot({ path: path.join(process.env.RUNNER_TEMP, 'tauri-port-fallback.png') });
  } finally {
    await stop(app, browser);
    await new Promise((resolve) => listener.close(resolve));
  }
}
