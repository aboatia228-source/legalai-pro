import fs from 'node:fs';
import path from 'node:path';
import { makeSeed, sleep, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
const clients = [{ id: 'c_chip', name: 'موكل الشريط', phone: '01000009444', status: 'active', branchId: 'main' }];
const seed = makeSeed({ role: 'general_manager', clients, cases: [], sessions: [] });
const dir = `/tmp/chip-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4503;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const base = office.base;
const secret = office.officeUiSecret;
const browser = await chromium.launch();
async function shot(name, asOffice) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
  const page = await ctx.newPage();
  if (asOffice) await page.addInitScript(() => { window.electronAPI = { isElectron: true, platform: 'win32' }; });
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  console.log(name + ' BODY_TAIL: ' + (await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(-260))));
  const chip = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('div')).filter((d) => /المكتب الرئيسي|متصل بالمكتب|بيانات محلية|جاري المزامنة|مستني أول اتصال/.test((d.textContent || '')) && (d.textContent || '').length < 90);
    const el = els[els.length - 1];
    if (!el) return { text: 'not found', rect: null };
    const r = el.getBoundingClientRect();
    return { text: (el.textContent || '').trim(), rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } };
  });
  console.log(name + ' CHIP: ' + JSON.stringify(chip));
  if (chip.rect) await page.screenshot({ path: `/downloads/${name}.png`, clip: { x: Math.max(0, chip.rect.x - 10), y: Math.max(0, chip.rect.y - 10), width: Math.min(520, chip.rect.w + 20), height: chip.rect.h + 20 } });
  await ctx.close();
}
await shot('chip-office-install', true);
await shot('chip-device', false);
await browser.close(); office.stop();
