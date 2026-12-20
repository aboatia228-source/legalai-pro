/**
 * فشل قراءة هوية الجهاز ما يفضّيش الشاشة. الاختبار بيعطّل قراءة
 * legalai_device_token بس، وبيتأكد إن المكتب فتح ومرسوم، وإن البانر بيقول
 * إن المزامنة واقفة، وإن الشاشة مش فاضية (ده اللي كان بيحصل قبل الإصلاح).
 */
import fs from 'node:fs';
import path from 'node:path';
import { makeSeed, sleep, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/devid-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4667;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const base = office.base;
const secret = office.officeUiSecret;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
await ctx.addInitScript(() => {
  const g = Storage.prototype.getItem;
  Storage.prototype.getItem = function (key) {
    if (key === 'legalai_device_token') throw new Error('simulated secure store read failure');
    return g.call(this, key);
  };
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 120)));
await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(6000);
const textLen = await page.evaluate(() => document.body.innerText.trim().length);
const banner = page.locator('[data-secure-store-failed]').first();
const visible = await banner.count();
console.log('SECURE_STORE_BANNER=' + visible);
console.log('TEXT_LEN=' + textLen);
console.log('PAGE_ERRORS=' + JSON.stringify(errors));
if (visible) {
  const box = await banner.boundingBox();
  if (box) await page.screenshot({ path: '/downloads/secure-store-read-warning.png', clip: { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: Math.min(1200, box.width + 16), height: box.height + 16 } });
  console.log('BANNER_TEXT=' + (await banner.innerText()).replace(/\s+/g, ' ').slice(0, 200));
}
const ok = visible === 1 && textLen > 200 && errors.length === 0;
console.log(ok ? 'SECURE_STORE_READ_WARNING_OK' : 'SECURE_STORE_READ_WARNING_FAILED');
await browser.close(); office.stop();
process.exit(ok ? 0 : 1);
