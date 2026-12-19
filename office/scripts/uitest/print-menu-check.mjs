import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, openApp, sleep } from './harness.mjs';
const iso = (d) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
const clients = [{ id: 'c_p', name: 'موكل الطباعة', phone: '01000009555', status: 'active', branchId: 'main' }];
const cases = [{ id: 'k_p', no: 'قضية طباعة 95002', client: 'موكل الطباعة', court: 'محكمة أسيوط', sub: 'تعويض', status: 'متداولة', branchId: 'main' }];
const sessions = [{ id: 's_p', caseId: 'k_p', no: 'قضية طباعة 95002', client: 'موكل الطباعة', court: 'محكمة أسيوط', date: iso(1), action: 'مرافعة', branchId: 'main' }];
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions });
const dir = `/tmp/printMenu-${Date.now()}`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4509;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch {} await sleep(250); }
let secret = ''; for (let i = 0; i < 40; i++) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
if (secret) process.env.__LEGALAI_UI_SECRET = secret;
const { browser, page } = await openApp(base, { viewport: { width: 1440, height: 950 } });
await page.waitForTimeout(4000);
await page.getByText('التقويم الرقمي ورول الجلسات', { exact: false }).first().click({ timeout: 15000 });
await page.waitForTimeout(2500);
const printButtons = await page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.offsetParent !== null && (b.textContent || '').trim() === 'طباعة').length);
await page.evaluate(() => {
  const btn = Array.from(document.querySelectorAll('button')).find((b) => b.offsetParent !== null && (b.textContent || '').trim() === 'طباعة');
  if (btn) btn.click();
});
await page.waitForTimeout(600);
const menu = await page.evaluate(() => Array.from(document.querySelectorAll('button')).filter((b) => b.offsetParent !== null).map((b) => (b.textContent || '').trim()).filter((t) => /رول الأسبوع|رول الشهر|رول اليوم/.test(t)));
console.log('PRINT_BUTTONS=' + printButtons + ' MENU_ITEMS=' + JSON.stringify(menu));
await page.screenshot({ path: '/downloads/print-menu.png' });
await browser.close(); child.kill('SIGKILL');
console.log('PRINT_MENU_OK');
