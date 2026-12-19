/** شاشة قائمة الاعتماد لما التعارض على حقل واحد: قيمتين جنب بعض. */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';

const now = Date.now();
const iso = (t) => new Date(t).toISOString();
const caseRow = { id: 'k1', caseNo: '1245', case_number: '1245', no: '1245', clientId: 'c1', clientName: 'أحمد عبد الله محمود', subject: 'تعويض عن حادث', caseType: 'مدني', branchId: 'main', updatedAt: now, updated_at: iso(now), version: 2 };
const seed = makeSeed({ role: 'general_manager', clients: [{ id: 'c1', name: 'أحمد عبد الله محمود', client_name: 'أحمد عبد الله محمود', branchId: 'main', updatedAt: now, updated_at: iso(now), version: 1 }], cases: [caseRow] });
seed.reviews = [{
  collection: 'cases', id: 'k1', baseVersion: 1, baseRow: { ...caseRow, caseType: 'مدني' }, status: 'open',
  openedAt: iso(now - 9e5), changeKind: 'update', conflictFields: ['caseType'],
  candidates: [
    { deviceId: 'phone_bm', uid: 'u_bm', authorName: 'مدير الفرع', channel: 'قناة مدير الفرع', submittedAt: iso(now - 9e5), row: { ...caseRow, caseType: 'تجاري' }, fields: [{ field: 'caseType', oldValue: 'مدني', newValue: 'تجاري' }] },
    { deviceId: 'phone_law', uid: 'u_law', authorName: 'المحامي المساعد', channel: 'قناة المحامي المساعد', submittedAt: iso(now - 6e5), row: { ...caseRow, caseType: 'إداري' }, fields: [{ field: 'caseType', oldValue: 'مدني', newValue: 'إداري' }] },
  ],
}];
const dir = `/tmp/reviewconflict-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4821;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 140; i += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch {} await sleep(250); }
let secret = '';
for (let i = 0; i < 60; i += 1) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
// نسخة المكتب: قشرة سطح المكتب. من غيرها الشاشة بتبقى «جهاز بعرض سطح مكتب»
// وبساعتها سطر الحالة بيقول «متصل بالمكتب» — وده كلام جهاز، مش كلام المكتب.
await ctx.addInitScript(() => { window.electronAPI = { isElectron: true, openPdf: async () => ({ success: true }) }; });
const page = await ctx.newPage();
await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 60; i += 1) { if (await page.evaluate(() => document.body.innerText.includes('قائمة الاعتماد'))) break; await page.waitForTimeout(250); }
await page.waitForTimeout(1500);
await page.evaluate(() => {
  const hit = Array.from(document.querySelectorAll('aside button, nav button')).find((b) => (b.textContent || '').includes('قائمة الاعتماد'));
  if (hit) hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
});
await page.waitForTimeout(2000);
const table = await page.locator('[data-conflict-fields]').count();
await page.screenshot({ path: '/downloads/review-conflict-field.png' });
console.log(JSON.stringify({ table, text: (await page.evaluate(() => document.body.innerText)).slice(0, 300) }));
await browser.close();
child.kill('SIGKILL');
