/**
 * فشل قراءة كاش السجلات لازم يبان. الاختبار بيعطّل قراءة
 * pro_clients بس، وبيتأكد إن المكتب فتح ومرسوم، وإن البانر بيقول
 * إن عنوان المكتب مش مقروء، وإن الشاشة مش فاضية.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/devid-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const PORT = 4667;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) {
  try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ }
  await sleep(250);
}
let secret = ''; for (let i = 0; i < 40; i++) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
await ctx.addInitScript(() => {
  const setItem = Storage.prototype.setItem;
  window.__proWrites = [];
  Storage.prototype.setItem = function (key, value) {
    if (typeof key === 'string' && key.indexOf('pro_') === 0) window.__proWrites.push(key);
    return setItem.call(this, key, value);
  };
  const g = Storage.prototype.getItem;
  Storage.prototype.getItem = function (key) {
    if (key === 'pro_clients') throw new Error('simulated office cache read failure');
    return g.call(this, key);
  };
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 120)));
await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(6000);
const textLen = await page.evaluate(() => document.body.innerText.trim().length);
const banner = page.locator('[data-office-cache-read-failed]').first();
const visible = await banner.count();
console.log('OFFICE_CACHE_BANNER=' + visible);
console.log('TEXT_LEN=' + textLen);
console.log('PAGE_ERRORS=' + JSON.stringify(errors));
if (visible) {
  const box = await banner.boundingBox();
  if (box) await page.screenshot({ path: '/downloads/office-cache-read-warning.png', clip: { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: Math.min(1200, box.width + 16), height: box.height + 16 } });
  console.log('BANNER_TEXT=' + (await banner.innerText()).replace(/\s+/g, ' ').slice(0, 200));
}
const proWrites = await page.evaluate(() => window.__proWrites || []);
console.log('PRO_WRITES_AFTER_FAILED_READ=' + JSON.stringify(proWrites));
const ok = visible === 1 && textLen > 200 && errors.length === 0 && proWrites.length === 0;
console.log(ok ? 'OFFICE_CACHE_READ_WARNING_OK' : 'OFFICE_CACHE_READ_WARNING_FAILED');
await browser.close(); child.kill('SIGKILL');
process.exit(ok ? 0 : 1);
