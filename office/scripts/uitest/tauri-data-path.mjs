/**
 * مسار البيانات في غلاف Tauri — مقيس مش مستنتج.
 *
 * غلاف Tauri مش بيوفر `getAllData` (مسار إلكترون لقراءة المخزن مباشرة)،
 * فالسؤال: البرنامج بيفتح ويقرا ويكتب ولا لأ؟
 *
 * الاختبار بيحمّل البرنامج المبني بجسر فيه **نفس مفاتيح جسر Tauri بس**
 * (isElectron, platform, edition, openGovWindow, getOfficeUiSecret,
 * getAppVersion, getPorts, p2p.getDevices) — من غير getAllData ولا
 * saveCase ولا openFolder — وبيقيس:
 *  ١. البرنامج بيفتح وبيعرض قوايمه.
 *  ٢. السجلات اللي في مخزن المكتب بتظهر على الشاشة (قراءة).
 *  ٣. تعديل جديد في المخزن بيظهر بعد إعادة التحميل (مسار القراءة حيّ).
 *  ٤. مفيش بانر فشل قراءة المخزن.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({
  role: 'general_manager',
  clients: [{ id: 'c_t', name: 'موكل مسار البيانات', phone: '0100', branchId: 'main' }],
  cases: [
    { id: 'k_t', no: '7777', client: 'موكل مسار البيانات', opponents: [{ name: 'خصم مسار البيانات' }], court: 'محكمة أسيوط', caseType: 'مدني', status: 'متداولة', version: 1 },
  ],
  sessions: [],
});
const dir = `/tmp/tauripath-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4795;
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
let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};
const bodyText = (page) => page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' '));

try {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 950 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
  await page.addInitScript(() => {
    // نفس شكل جسر Tauri بالحرف: مفيش getAllData ولا أي IPC للبيانات.
    window.electronAPI = {
      isElectron: true,
      platform: 'win32',
      edition: 'main',
      openGovWindow: async () => {},
      getOfficeUiSecret: async () => '',
      getAppVersion: async () => ({ version: '1.0.2T' }),
      getPorts: async () => ({ hub: 0, ui: 0 }),
      p2p: { getDevices: async () => [] },
    };
  });
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(9000);

  const first = await bodyText(page);
  check('١ البرنامج بيفتح ويعرض قوايمه بجسر Tauri', /الموكلون والملفات الشاملة|ملفات القضايا والدعاوى/.test(first), first.slice(0, 120));
  check('٢ مفيش بانر فشل قراءة المخزن', !/تعذر قراءة|ما قدرناش نقرا|مخزن فاضي/.test(first), '');
  check('٣ مفيش أخطاء JavaScript في الصفحة', errors.length === 0, errors.slice(0, 2).join(' | '));

  // القراءة: الموكل والقضية اللي في مخزن المكتب
  const casesEntry = page.getByRole('button', { name: 'ملفات القضايا والدعاوى', exact: false }).first();
  if (await casesEntry.count().catch(() => 0)) { await casesEntry.click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(3000); }
  const casesText = await bodyText(page);
  check('٤ القضية اللي في المخزن ظاهرة', casesText.includes('7777'), '');
  check('٥ الموكل اللي في المخزن ظاهر', casesText.includes('موكل مسار البيانات'), '');

  // الكتابة: سجل جديد يدخل المخزن، لازم يظهر بعد إعادة التحميل
  await fetch(`${base}/api/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) },
    body: JSON.stringify({
      deviceId: 'pc_local',
      data: { cases: [{ id: 'k_new', no: '8888', client: 'موكل مسار البيانات', opponents: [{ name: 'خصم مسار البيانات' }], court: 'محكمة أسيوط', caseType: 'مدني', status: 'متداولة', version: 1 }] },
    }),
  }).catch(() => null);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(8000);
  const casesEntry2 = page.getByRole('button', { name: 'ملفات القضايا والدعاوى', exact: false }).first();
  if (await casesEntry2.count().catch(() => 0)) { await casesEntry2.click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(3000); }
  const afterText = await bodyText(page);
  check('٦ سجل جديد في المخزن ظهر بعد إعادة التحميل', afterText.includes('8888'), '');
  await page.screenshot({ path: '/downloads/tauri-data-path.png' });
  await ctx.close();
} finally {
  await browser.close();
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'TAURI_DATA_PATH_OK boot=yes read=yes write=visible' : `TAURI_DATA_PATH_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
