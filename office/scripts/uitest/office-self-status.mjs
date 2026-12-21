/**
 * ضوء حالة المكتب: «متصل» لما الإنترنت وTailscale شغالين، و«غير متصل» لحظة ما أي
 * واحد فيهم يقف — بلا فحص خارجي وبلا انتظار، والبرنامج بيفضل شغال.
 */
import fs from 'node:fs';
import path from 'node:path';
import { makeSeed, sleep, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/officestatus-${Date.now()}`;
const PORT = 4717;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const base = office.base;
const secret = office.officeUiSecret;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
await ctx.addInitScript(() => {
  window.electronAPI = { isElectron: true, openPdf: async () => ({ success: true }) };
  window.__fetchLog = [];
  const t0 = Date.now();
  const orig = window.fetch.bind(window);
  window.fetch = (input, init) => {
    try {
      const url = String(typeof input === 'string' ? input : input && input.url);
      const abs = /^https?:/i.test(url) ? url : location.origin + (url.startsWith('/') ? url : '/' + url);
      window.__fetchLog.push({ url, at: Date.now() - t0, outbound: new URL(abs).origin !== location.origin });
    } catch {}
    return orig(input, init);
  };
});
// الحالة الافتراضية للاختبار: الإنترنت وTailscale شغالين.
let tailscaleUp = true;
await ctx.route('**/api/office/self-status', async (route) => {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, tailscale: tailscaleUp, interfacesUp: 2, at: new Date().toISOString() }) });
});
const page = await ctx.newPage();
const bootStart = Date.now();
await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 40; i += 1) {
  if (await page.evaluate(() => document.body.innerText.trim().length > 200)) break;
  await page.waitForTimeout(200);
}
const usableMs = Date.now() - bootStart;
await page.waitForTimeout(2500);
const chip = async () => page.evaluate(() => {
  const el = document.querySelector('[data-office-store-state]');
  return el ? (el.textContent || '').trim() : '';
});
const activeText = await chip();
// على نسخة المكتب السطر ده كلمة واحدة بس: «متصل» أو «غير متصل». مفيش «بالمكتب».
const exactChip = /^(متصل|غير متصل)$/.test(activeText.trim()) && !/بالمكتب|hub|خادم/.test(activeText);

// ١) Tailscale وقف: لازم يتحول «غير متصل» في ثانيتين.
tailscaleUp = false;
const tDown = Date.now();
let offlineAfterMs = -1;
for (let i = 0; i < 30; i += 1) {
  if ((await chip()).includes('غير متصل')) { offlineAfterMs = Date.now() - tDown; break; }
  await page.waitForTimeout(100);
}
const offlineText = await chip();

// ٢) البرنامج لسه شغال: نفتح شاشة تانية والبيانات بتظهر.
const usableWhileOffline = await page.evaluate(async () => {
  const before = document.body.innerText.length;
  const hit = Array.from(document.querySelectorAll('button, a')).find((n) => (n.textContent || '').trim() === 'القضايا');
  if (!hit) return { ok: false, why: 'مفيش تبويب القضايا' };
  hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 1500));
  return { ok: document.body.innerText.length > 0 && document.body.innerText.length !== before, len: document.body.innerText.length };
});

// ٣) الإنترنت وقف كمان: «غير متصل» فوراً من حدث المتصفح.
await ctx.setOffline(true);
await page.waitForTimeout(400);
const offlineAfterNetwork = (await chip()).includes('غير متصل');
await ctx.setOffline(false);
tailscaleUp = true;
let backMs = -1;
const tUp = Date.now();
for (let i = 0; i < 30; i += 1) {
  if ((await chip()).includes('متصل')) { backMs = Date.now() - tUp; break; }
  await page.waitForTimeout(100);
}
const fetchLog = await page.evaluate(() => window.__fetchLog || []);
const outbound = fetchLog.filter((f) => f.outbound).length;
await page.screenshot({ path: '/downloads/office-self-status.png' });
console.log(JSON.stringify({ exactChip, usableMs, activeText, offlineAfterMs, offlineText, usableWhileOffline, offlineAfterNetwork, backMs, outbound }, null, 2));
await ctx.close(); await browser.close(); office.stop();
const ok = exactChip && activeText.includes('متصل') && offlineAfterMs >= 0 && offlineAfterMs <= 2500 && usableWhileOffline.ok && offlineAfterNetwork && outbound === 0;
console.log(ok ? 'OFFICE_SELF_STATUS_OK' : 'OFFICE_SELF_STATUS_FAILED');
process.exit(ok ? 0 : 1);
