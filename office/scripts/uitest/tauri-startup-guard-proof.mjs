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
  return { app, browser, page: browser.contexts()[0].pages()[0] };
}

async function stop(app, browser) {
  await browser?.close().catch(() => {});
  if (app?.pid) { try { execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* خلص */ } }
}

// ١) نسخة إلكترون قديمة على نفس الجهاز: البرنامج ما يفتحهاش، ما يغيّرش
//    فيها، وما يشغّلش الهب — بدل ما يفتح مكتب جديد فاضي جنب بياناته.
{
  const appData = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'tauri-guard-foreign-'));
  const root = path.join(appData, 'LegalAIPro-Main');
  fs.mkdirSync(root, { recursive: true });
  const target = path.join(root, '.office_sync_db.json');
  const before = '{"clients":[{"id":"synthetic-original"}]}';
  fs.writeFileSync(target, before, 'utf8');
  const { app, browser, page } = await launch(appData, 9232);
  try {
    await page.getByText(/قاعدة بيانات قديمة/).waitFor({ timeout: 15000 });
    assert.equal(fs.readFileSync(target, 'utf8'), before, 'المخزن الغريب اتغيّر');
    const logPath = path.join(appData, 'LegalAIPro-Offices', 'hub.log');
    const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
    assert.ok(log.includes('startup blocked:'), 'مفيش سطر منع تشغيل في السجل');
    assert.ok(!log.includes('starting hub from'), 'الهب اشتغل على مخزن مش بتاعنا');
    await page.screenshot({ path: path.join(process.env.RUNNER_TEMP, 'tauri-startup-blocked-legacy.png') });
    console.log('TAURI_STARTUP_GUARD_OK reason=legacy-store store_unchanged=yes hub_not_started=yes');
  } finally {
    await stop(app, browser);
  }
}

// ٢) منفذ مشغول وقت الإعداد: الإعداد يرفض برسالة مفيش منفذ فاضي، وما يتعملش مكتب.
{
  const appData = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'tauri-guard-port-'));
  const listener = net.createServer((socket) => socket.destroy());
  await new Promise((resolve, reject) => listener.once('error', reject).listen(3000, '127.0.0.1', resolve));
  const { app, browser, page } = await launch(appData, 9233);
  try {
    await page.locator('#office-name').fill('مكتب المنفذ');
    await page.getByRole('button', { name: 'حفظ وفتح المكتب' }).click();
    await page.getByText(/مفيش منفذ فاضي/).waitFor({ timeout: 15000 });
    const offices = path.join(appData, 'LegalAIPro-Offices');
    const made = fs.existsSync(offices)
      ? fs.readdirSync(offices).filter((name) => name.startsWith('office-'))
      : [];
    assert.equal(made.length, 0, 'اتعمل مكتب بالرغم إن مفيش منفذ فاضي');
    await page.screenshot({ path: path.join(process.env.RUNNER_TEMP, 'tauri-startup-blocked-port.png') });
    console.log('TAURI_STARTUP_GUARD_OK reason=no-free-port office_not_created=yes');
  } finally {
    await stop(app, browser);
    await new Promise((resolve) => listener.close(resolve));
  }
}
