/**
 * نموذج الربط في الحالتين:
 *  - الكمبيوتر: عنوان المكتب + الكود + «اربط الجهاز بالمكتب» وبس. زرار الكاميرا
 *    مش موجود خالص (مش معطّل ولا بيشرح نفسه).
 *  - التليفون (بلجن كاميرا أصلي): الزرار موجود.
 * الشاشتين بيصوّروهما، والصورة هي الدليل.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
// جهاز مش مربوط: مفيش أجهزة ولا مستخدمين، فبوابة الربط هي اللي بتظهر.
seed.users = [];
seed.lawyerDevices = [];
const dir = `/tmp/paircap-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4781;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: 'ignore',
});
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i += 1) {
  try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ }
  await sleep(250);
}
let secret = '';
for (let i = 0; i < 40; i += 1) {
  const f = path.join(dir, '.office_ui_secret');
  if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; }
  await sleep(250);
}

const browser = await chromium.launch();
const open = async (init) => {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(init);
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(7000);
  // نموذج الربط جوه «المستخدمون والمزامنة» (نفس المكوّن اللي في بوابة ما قبل الدخول)
  const entry = page.getByRole('button', { name: 'المستخدمون والمزامنة', exact: false }).first();
  if (await entry.count().catch(() => 0)) {
    await entry.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(3000);
  }
  return page;
};
const text = (page) => page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' '));

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};

try {
  // الكمبيوتر
  const desktop = await open(() => { window.electronAPI = { isElectron: true, platform: 'win32' }; });
  const deskText = await text(desktop);
  check('١ شاشة الربط ظاهرة على الكمبيوتر', /عنوان جهاز المكتب/.test(deskText), deskText.slice(0, 120));
  check('٢ زرار الكاميرا مش موجود على الكمبيوتر', !/امسح كود الربط/.test(deskText) && !/الكاميرا/.test(deskText), '');
  check('٣ العنوان والكود وزرار الربط موجودين', /عنوان جهاز المكتب/.test(deskText) && /كود الربط/.test(deskText) && /اربط الجهاز بالمكتب/.test(deskText), '');
  await desktop.screenshot({ path: '/downloads/pairing-desktop-no-camera.png' });

  // التليفون: بلجن كاميرا أصلي
  const phone = await open(() => {
    window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: { BarcodeScanner: { scan: async () => ({ text: 'LEGALAI|192.168.1.10:3000|ABC123' }) } },
    };
  });
  const phoneText = await text(phone);
  check('٤ زرار الكاميرا موجود على التليفون', /امسح كود الربط/.test(phoneText), phoneText.slice(0, 120));
  await phone.screenshot({ path: '/downloads/pairing-phone-with-camera.png' });
} finally {
  await browser.close();
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'PAIRING_CAMERA_OK desktop=no-button phone=button' : `PAIRING_CAMERA_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
