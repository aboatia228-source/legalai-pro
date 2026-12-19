import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';
const clients = [{ id: 'c_chip', name: 'موكل الشريط', phone: '01000009444', status: 'active', branchId: 'main' }];
const seed = makeSeed({ role: 'general_manager', clients, cases: [], sessions: [] });
const dir = `/tmp/chip-${Date.now()}`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4503;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch {} await sleep(250); }
let secret = ''; for (let i = 0; i < 40; i++) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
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
await browser.close(); child.kill('SIGKILL');
