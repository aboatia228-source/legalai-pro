/**
 * فشل قراءة التفضيلات لازم يبان. الاختبار بيخلي كل قراءة من localStorage
 * لِمفاتيح الإعدادات ترمي استثناء، وبيتأكد إن البانر ظاهر بالنص العربي،
 * وإن مفيش أي كتابة بتحصل فوق الإعدادات القديمة. وبيصوّره.
 */
import fs from 'node:fs';
import path from 'node:path';
import { makeSeed, sleep, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/prefwarn-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4657;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const base = office.base;
const secret = office.officeUiSecret;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
await ctx.addInitScript(() => {
  const g = Storage.prototype.getItem;
  Storage.prototype.getItem = function (key) {
    if (key === 'app_active_theme' || key === 'app_system_palette') throw new Error('simulated read failure');
    return g.call(this, key);
  };
  const s = Storage.prototype.setItem;
  (window).__writes = [];
  Storage.prototype.setItem = function (key, value) { (window).__writes.push(String(key)); return s.call(this, key, value); };
});
const page = await ctx.newPage();
await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(6000);
const banner = page.locator('[data-preferences-read-failed]').first();
const visible = await banner.count();
console.log('PREF_WARNING_VISIBLE=' + visible);
if (visible) {
  const box = await banner.boundingBox();
  if (box) await page.screenshot({ path: '/downloads/preferences-read-warning.png', clip: { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: Math.min(1200, box.width + 16), height: box.height + 16 } });
  console.log('PREF_WARNING_TEXT=' + (await banner.innerText()).replace(/\s+/g, ' ').slice(0, 200));
}
const writes = await page.evaluate(() => ((window).__writes || []).filter((k) => /^app_(active_theme|system_palette|opacity|ui_zoom|sidebar)/.test(k)));
console.log('PREFERENCE_WRITES_AFTER_FAILED_READ=' + JSON.stringify(writes));
const ok = visible === 1 && writes.length === 0;
console.log(ok ? 'PREFERENCES_READ_WARNING_OK' : 'PREFERENCES_READ_WARNING_FAILED');
await browser.close(); office.stop();
process.exit(ok ? 0 : 1);
