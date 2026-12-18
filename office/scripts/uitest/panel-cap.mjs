import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/panel-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4509;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch {} await sleep(250); }
let secret = ''; for (let i = 0; i < 40; i++) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron: true, platform: 'win32' }; });
await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(6000);
const labels = await page.evaluate(() => Array.from(document.querySelectorAll('button,a,[role=tab]')).map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()).filter((t) => t && t.length < 24).slice(0, 60));
console.log('LABELS: ' + JSON.stringify(labels));
for (const want of ['الإعدادات', 'إعدادات', 'المزامنة والربط', 'المزامنة', 'الربط', 'أكثر', 'المزيد']) {
  const el = page.getByRole('button', { name: want, exact: false }).first();
  if (await el.count().catch(() => 0)) { await el.click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(2500); console.log('CLICKED: ' + want); }
}
for (const want of ['المزامنة', 'الربط والأجهزة', 'الأجهزة والمزامنة']) {
  const el = page.getByRole('button', { name: want, exact: false }).first();
  if (await el.count().catch(() => 0)) { await el.click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(2000); console.log('CLICKED2: ' + want); }
}
const found = await page.evaluate(() => {
  const els = Array.from(document.querySelectorAll('div')).filter((d) => /منفذ الربط والمزامنة/.test(d.textContent || '') && (d.textContent || '').length < 1400);
  const el = els[els.length - 1];
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 700), rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } };
});
console.log('PANEL: ' + JSON.stringify(found));
if (found) {
  await page.screenshot({ path: '/downloads/connection-panel.png', clip: { x: Math.max(0, found.rect.x - 8), y: Math.max(0, found.rect.y - 8), width: Math.min(760, found.rect.w + 16), height: Math.min(900, found.rect.h + 16) } });
  console.log('SHOT_OK');
} else {
  await page.screenshot({ path: '/downloads/connection-panel-context.png', fullPage: false });
  console.log('SHOT_CONTEXT');
}
await browser.close(); child.kill('SIGKILL');
