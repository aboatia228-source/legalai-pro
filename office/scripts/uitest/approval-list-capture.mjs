/**
 * تصوير قائمة الاعتماد: بند مفتوح فيه تعديلين على نفس الحقل من محاميين
 * مختلفين، والقيمة المكتبية الحالية ظاهرة جنب كل واحد فيهم حقل بحقل.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const officeRow = { id: 'k_appr', no: 'قضية 91002', client: 'موكل المستندات', court: 'محكمة أسيوط', caseType: 'مدني', status: 'متداولة', version: 4 };
seed.cases = [officeRow];
seed.reviews = [{
  collection: 'cases',
  id: 'k_appr',
  baseVersion: 4,
  baseRow: officeRow,
  status: 'open',
  openedAt: new Date().toISOString(),
  changeKind: 'update',
  candidates: [
    { deviceId: 'ph_hussam', channel: 'موبايل حسام', authorUid: 'u_hussam', authorName: 'حسام', submittedAt: new Date().toISOString(), row: { ...officeRow, caseType: 'جنائي' }, fields: [{ field: 'caseType', oldValue: 'مدني', newValue: 'جنائي' }] },
    { deviceId: 'ph_mohamed', channel: 'موبايل محمد', authorUid: 'u_mohamed', authorName: 'محمد', submittedAt: new Date().toISOString(), row: { ...officeRow, caseType: 'إداري', court: 'محكمة القضاء الإداري' }, fields: [{ field: 'caseType', oldValue: 'مدني', newValue: 'إداري' }, { field: 'court', oldValue: 'محكمة أسيوط', newValue: 'محكمة القضاء الإداري' }] },
  ],
}];
const dir = `/tmp/apprcap-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4541;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch {} await sleep(250); }
let secret = ''; for (let i = 0; i < 40; i++) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron: true, platform: 'win32' }; });
await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(6000);
const side = page.getByRole('button', { name: 'المستخدمون والمزامنة', exact: false }).first();
if (await side.count().catch(() => 0)) { await side.click({ timeout: 4000 }).catch(() => {}); await page.waitForTimeout(3500); console.log('CLICKED_SIDE'); }
const tabs = await page.evaluate(() => Array.from(document.querySelectorAll('[role=tab]')).map((t) => (t.textContent || '').trim()));
console.log('TABS=' + JSON.stringify(tabs));
const tab = page.getByRole('tab', { name: 'قائمة الاعتماد', exact: false }).first();
if (await tab.count().catch(() => 0)) { await tab.click({ timeout: 4000 }).catch(() => {}); await page.waitForTimeout(2500); console.log('CLICKED_TAB'); }
const item = page.locator('[data-approval-item]').first();
const count = await item.count();
console.log('APPROVAL_ITEMS=' + count);
if (count) {
  const wrap = page.locator('[data-approval-item]').first().locator('xpath=..');
  const box = await wrap.boundingBox();
  await page.screenshot({ path: '/downloads/approval-list.png', clip: { x: Math.max(0, box.x - 12), y: Math.max(0, box.y - 12), width: Math.min(1320, box.width + 24), height: Math.min(940, box.height + 24) } });
  const text = (await item.innerText()).replace(/\s+/g, ' ');
  console.log('ITEM_TEXT=' + text.slice(0, 300));
  console.log('APPROVAL_LIST_CAPTURE_OK');
} else {
  const body = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 300));
  console.log('BODY_HEAD=' + body);
  await page.screenshot({ path: '/downloads/approval-list-context.png' });
}
await browser.close(); child.kill('SIGKILL');
