/**
 * ماركر «في انتظار الاعتماد»: صف بعته الجهاز ومستني قرار المكتب لازم يبان
 * متعلَّم على الشاشة. الاختبار بيحط معرّف الصف في نفس مفتاح المحرك، وبيتأكد
 * إن الشارة ظاهرة على الصف ده بس، ويصوّرها.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';
const clients = [{ id: 'c_pend', name: 'موكل الانتظار', phone: '01000009777', status: 'active', branchId: 'main' }];
const seed = makeSeed({ role: 'assistant_lawyer', clients, cases: [], sessions: [] });
seed.reviewCases = [
  { id: 'rv_pending', caseId: 'k1', caseNo: 'قضية مستنية الاعتماد', clientName: 'موكل الانتظار', requiredAction: 'مطلوب', decision: '', branchId: 'main', assigned_to: [{ uid: 'u_law', name: 'محامي مساعد' }] },
  { id: 'rv_plain', caseId: 'k2', caseNo: 'قضية معتمدة', clientName: 'موكل الانتظار', requiredAction: 'مطلوب', decision: '', branchId: 'main', assigned_to: [{ uid: 'u_law', name: 'محامي مساعد' }] },
];
const dir = `/tmp/pend-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4641;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch {} await sleep(250); }
let secret = ''; for (let i = 0; i < 40; i++) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
const page = await ctx.newPage();
// نفس بادئة النسخة اللي التطبيق بيقرا بيها.
await page.addInitScript(() => { localStorage.setItem('legalai-main::legalai_pending_rows', JSON.stringify(['rv_pending'])); });
await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(5000);
const nav = page.getByRole('button', { name: 'قضايا قيد الاطلاع', exact: false }).first();
if (await nav.count().catch(() => 0)) { await nav.click({ timeout: 4000 }).catch(() => {}); await page.waitForTimeout(2500); }
const body = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 300));
console.log('BODY=' + body);
const rows = await page.evaluate(() => document.querySelectorAll('tr').length);
console.log('TABLE_ROWS=' + rows);
const ls = await page.evaluate(() => localStorage.getItem('legalai-main::legalai_pending_rows'));
console.log('LS=' + ls);
const chips = await page.locator('[data-pending-approval]').count();
const ids = await page.locator('[data-pending-approval]').evaluateAll((els) => els.map((e) => e.getAttribute('data-pending-approval')));
console.log('PENDING_CHIPS=' + chips + ' ids=' + JSON.stringify(ids));
if (chips) {
  const el = page.locator('[data-pending-approval="rv_pending"]').first();
  const box = await el.boundingBox();
  await page.screenshot({ path: '/downloads/pending-approval-chip.png', clip: { x: Math.max(0, box.x - 120), y: Math.max(0, box.y - 40), width: 420, height: 120 } });
  console.log('PENDING_CHIP_CAPTURE_OK');
}
const ok = chips === 1 && ids[0] === 'rv_pending';
console.log(ok ? 'PENDING_APPROVAL_MARKER_OK' : 'PENDING_APPROVAL_MARKER_FAILED');
await browser.close(); child.kill('SIGKILL');
process.exit(ok ? 0 : 1);
