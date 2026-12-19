/**
 * أول تشغيل للمثبّت: بنكمّل شاشة الإعداد (اسم المكتب والتليفون) وبنسيب المكتب
 * بيتعمل. القياس بعد كده بيلاقي مجلد المكتب تحت LegalAIPro-Offices وبيحط
 * السجلات جواه — بدل ما كان بيحطها في مسار إلكترون القديم والبرنامج ما يقراهاش.
 *
 * الاستخدام: node scripts/uitest/tauri-first-run-setup.mjs --exe=<path> [--port=9252]
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const opt = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const exe = opt.exe;
const port = Number(opt.port || 9252);
const officeName = opt.name || 'مكتب القياس';
if (!exe) { console.log('SETUP_FAIL missing --exe'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const killTree = (pid) => { if (pid) { try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* خلاص */ } } };
const officeDirs = (appData) => {
  const root = path.join(appData, 'LegalAIPro-Offices');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root)
    .filter((name) => fs.existsSync(path.join(root, name, '.office_setup.json')))
    .map((name) => path.join(root, name));
};

// أي نسخة شغالة من المثبّت بتخلي النسخة الجديدة تسلّم نفسها وتقفل (single
// instance)، فالتصحيح بيتعلّق بنافذة من غير منفذ تصحيح. بنقفل الأول.
for (const name of ['legalai-tauri', 'Legal AI Pro T', 'Legal AI Pro']) {
  try { execFileSync('taskkill', ['/IM', `${name}.exe`, '/T', '/F'], { stdio: 'ignore' }); } catch { /* مفيش */ }
}
await sleep(1500);

const app = spawn(exe, [], {
  env: { ...process.env, LEGALAI_TAURI_DEBUG_PORT: String(port), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: ['ignore', 'pipe', 'pipe'],
});
// الستderr بتاع الغلاف: أي فشل في Rust بيبان هنا، مش في الشاشة.
let appErr = '';
app.stderr.on('data', (d) => { appErr += String(d); });
app.stdout.on('data', (d) => { appErr += String(d); });

let browser = null;
let ok = false;
let officeDir = '';
try {
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 200 && !browser; i += 1) {
    try {
      const tabs = await fetch(`${base}/json/list`).then((r) => r.json());
      if (tabs.some((t) => t.type === 'page')) browser = await chromium.connectOverCDP(base);
    } catch { /* لسه */ }
    if (!browser) await sleep(200);
  }
  if (!browser) throw new Error('مفيش نافذة ظهرت على منفذ التصحيح');

  // نافذة الإعداد: فيها خانة اسم المكتب
  let setupPage = null;
  for (let i = 0; i < 150 && !setupPage; i += 1) {
    for (const ctx of browser.contexts()) {
      for (const page of ctx.pages()) {
        if (page.url().startsWith('devtools://')) continue;
        const has = await page.locator('#office-name').count().catch(() => 0);
        if (has) { setupPage = page; break; }
      }
      if (setupPage) break;
    }
    if (!setupPage) await sleep(200);
  }
  if (!setupPage) {
    // الستderr على سطر لوحده وقصير، عشان يبان في السجل قبل ما رسالة الخطأ تتدوّر.
    const tail = appErr.replace(/\s+/g, ' ').slice(-500);
    console.log('SHELL_STDERR: ' + (tail || '(فاضي)'));
    try { fs.writeFileSync(path.join(process.env.RUNNER_TEMP || '.', 'setup-stderr.txt'), appErr); } catch {}
    const seen = browser.contexts().flatMap((c) => c.pages()).map((p) => p.url()).slice(0, 6);
    const text = browser.contexts().flatMap((c) => c.pages())[0];
    const body = text ? String(await text.locator('body').innerText().catch(() => '')).slice(0, 200) : '';
    throw new Error(`شاشة الإعداد مش ظاهرة — pages=${JSON.stringify(seen)} body=${body.replace(/\s+/g, ' ')} stderr=${appErr.slice(-400).replace(/\s+/g, ' ')}`);
  }
  console.log('SETUP_SCREEN=yes');

  await setupPage.locator('#office-name').fill(officeName);
  await setupPage.locator('#phone').fill('01000000000');
  await setupPage.getByRole('button', { name: 'حفظ وفتح المكتب' }).click();
  console.log('SETUP_SUBMITTED=yes');

  const appData = process.env.APPDATA || '';
  for (let i = 0; i < 200 && !officeDir; i += 1) {
    const dirs = officeDirs(appData);
    if (dirs.length) officeDir = dirs[0];
    else await sleep(300);
  }
  if (!officeDir) throw new Error('مفيش مجلد مكتب اتعمل بعد الحفظ');
  // نستنى الهب يفتح المكتب فعلًا قبل ما نقفل
  for (let i = 0; i < 120; i += 1) {
    const ready = browser.contexts().flatMap((c) => c.pages()).some((p) => !p.url().startsWith('devtools://') && !p.url().startsWith('data:'));
    if (ready) break;
    await sleep(500);
  }
  ok = true;
  console.log('OFFICE_DIR=' + officeDir);
  console.log('SETUP_DONE');
} catch (error) {
  console.log('SETUP_FAIL ' + String((error && error.message) || error).slice(0, 200));
} finally {
  try { if (browser) await browser.close(); } catch { /* ignore */ }
  killTree(app.pid);
  await sleep(1500);
}
process.exit(ok ? 0 : 1);
