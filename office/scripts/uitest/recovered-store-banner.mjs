/**
 * بانر الاستعادة: المكتب اللي قام من .bak لازم يقولها. الاختبار بيعمل ملف
 * بيانات تالف + نسخة .bak سليمة، بيقوم السيرفر، وبيتأكد إن /api/health
 * بيقول recoveredFromBackup=true وإن البانر ظاهر في الواجهة، ويصوّره.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/rec-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
const storeFile = path.join(dir, '.office_sync_db.json');
fs.writeFileSync(storeFile + '.bak', JSON.stringify(seed, null, 2));
fs.writeFileSync(storeFile, '{ this is not json ');
const PORT = 4651;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
let health = null;
for (let i = 0; i < 120; i++) {
  try { const r = await fetch(`${base}/api/health`); if (r.ok) { health = await r.json(); break; } } catch { /* لسه */ }
  await sleep(250);
}
console.log('HEALTH_STORE=' + JSON.stringify(health?.store || null));
let secret = ''; for (let i = 0; i < 40; i++) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
const page = await ctx.newPage();
await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5500);
const banner = page.locator('[data-recovered-store-banner]').first();
const visible = await banner.count();
console.log('BANNER_VISIBLE=' + visible);
if (visible) {
  const box = await banner.boundingBox();
  await page.screenshot({ path: '/downloads/recovered-store-banner.png', clip: { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: Math.min(1200, box.width + 16), height: box.height + 16 } });
  console.log('BANNER_TEXT=' + (await banner.innerText()).replace(/\s+/g, ' ').slice(0, 160));
}
const ok = Boolean(health?.store?.recoveredFromBackup) && visible === 1;
console.log(ok ? 'RECOVERED_STORE_BANNER_OK' : 'RECOVERED_STORE_BANNER_FAILED');
await browser.close(); child.kill('SIGKILL');
process.exit(ok ? 0 : 1);
