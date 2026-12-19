/**
 * ضوء حالة المكتب: «متصل» لما الإنترنت وTailscale شغالين، و«غير متصل» لحظة ما أي
 * واحد فيهم يقف — بلا فحص خارجي وبلا انتظار، والبرنامج بيفضل شغال.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/officestatus-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4717;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: 'ignore',
});
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch {} await sleep(250); }
let secret = '';
for (let i = 0; i < 40; i += 1) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }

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
await ctx.close(); await browser.close(); child.kill('SIGKILL');
const ok = exactChip && activeText.includes('متصل') && offlineAfterMs >= 0 && offlineAfterMs <= 2500 && usableWhileOffline.ok && offlineAfterNetwork && outbound === 0;
console.log(ok ? 'OFFICE_SELF_STATUS_OK' : 'OFFICE_SELF_STATUS_FAILED');
process.exit(ok ? 0 : 1);
