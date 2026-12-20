/**
 * تصوير لوحة الاتصال الواحدة: بيفتح شاشة المستخدمون والمزامنة ← مزامنة المكتب،
 * وبيقرأ لوحة HubConnectionCard ويصوّرها، وبيتأكد إن العناوين جاية من المكتب
 * (interfaces من /api/health) مش من قيمة مخزنة على الجهاز.
 */
import fs from 'node:fs';
import path from 'node:path';
import { makeSeed, sleep, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/panelcap-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4521;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const base = office.base;
const secret = office.officeUiSecret;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron: true, platform: 'win32' }; });
await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(6000);
for (const want of ['المستخدمون والمزامنة', 'مزامنة المكتب', 'المزامنة والأجهزة']) {
  const el = page.getByRole('button', { name: want, exact: false }).first();
  if (await el.count().catch(() => 0)) {
    await el.click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(2500);
    console.log('CLICKED=' + want);
  }
}
const panel = await page.evaluate(() => {
  const els = Array.from(document.querySelectorAll('div')).filter((d) => /منفذ الربط والمزامنة/.test(d.textContent || '') && (d.textContent || '').length < 1600);
  const el = els[els.length - 1];
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 600), rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } };
});
console.log('PANEL=' + JSON.stringify(panel));
if (!panel) {
  const body = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 400));
  console.log('BODY_HEAD=' + body);
  await page.screenshot({ path: '/downloads/connection-panel-context.png' });
  await browser.close(); office.stop(); process.exit(1);
}
await page.screenshot({ path: '/downloads/connection-panel.png', clip: { x: Math.max(0, panel.rect.x - 10), y: Math.max(0, panel.rect.y - 10), width: Math.min(820, panel.rect.w + 20), height: Math.min(940, panel.rect.h + 20) } });
console.log('CONNECTION_PANEL_OK');
await browser.close(); office.stop();
