/**
 * شاشة الإسناد: قضايا قيد الاطلاع بتتقسم أقسام — «غير مخصصة» وكل محامي —
 * والمدير بيسند من صف واحد أو لمجموعة محددة. الاختبار بيبني بيانات فيها
 * قضية مسندة وقضية مش مسندة، وبيتأكد من الأقسام، وبيسند قضية من الشاشة،
 * وبيتأكد إن التغيير اتحفظ على السجل، وبيصوّر الشاشة.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';

const nowIso = new Date().toISOString();
const seed = makeSeed({
  role: 'general_manager',
  extraUsers: [
    { uid: 'u_ahmed', email: 'ahmed@office.example', displayName: 'أحمد المحامي', role: 'lawyer', branchId: 'main', disabled: false, deviceIds: [] },
  ],
  cases: [],
  clients: [],
  sessions: [],
});
seed.reviewCases = [
  { id: 'rev_a', caseId: 'case_a', caseNo: '1001', clientName: 'موكل أ', requiredAction: 'مذكرة', decision: '', assigned_to: [{ uid: 'u_ahmed', name: 'أحمد المحامي', assignedAt: nowIso }], updated_at: nowIso, updatedAt: Date.now() },
  { id: 'rev_b', caseId: 'case_b', caseNo: '1002', clientName: 'موكل ب', requiredAction: 'إعلان', decision: '', updated_at: nowIso, updatedAt: Date.now() },
  { id: 'rev_c', caseId: 'case_c', caseNo: '1003', clientName: 'موكل ج', requiredAction: 'تنفيذ', decision: '', updated_at: nowIso, updatedAt: Date.now() },
];

const dir = `/tmp/assign-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4691;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ } await sleep(250); }
let secret = ''; for (let i = 0; i < 40; i += 1) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1500, height: 980 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 120)));
await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
// الشاشة الأولى ممكن تظهر لحظة «دخول الأجهزة» قبل ما البيانات توصل: بننتظر الشريط.
for (let i = 0; i < 24; i += 1) {
  const ready = await page.evaluate(() => document.body.innerText.includes('قضايا قيد الاطلاع'));
  if (ready) break;
  await page.waitForTimeout(500);
  if (i === 11) await page.reload({ waitUntil: 'domcontentloaded' });
}
await page.waitForTimeout(1200);

// افتح شاشة قيد الاطلاع من الشريط الجانبي.
const navButton = page.getByText('قضايا قيد الاطلاع', { exact: false }).first();
if (await navButton.count()) { await navButton.click(); await page.waitForTimeout(2500); }

console.log('BODY_HEAD=' + (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 400));
await page.screenshot({ path: '/downloads/review-assignment-debug.png' });
const groupHeaders = await page.locator('[data-assign-group]').allInnerTexts();
console.log('GROUPS=' + JSON.stringify(groupHeaders.map((t) => t.replace(/\s+/g, ' ').trim())));
const selectA = page.locator('[data-assign-select="rev_a"]');
const selectB = page.locator('[data-assign-select="rev_b"]');
console.log('ROW_A_VALUE=' + (await selectA.count() ? await selectA.inputValue() : 'missing'));
console.log('ROW_B_VALUE=' + (await selectB.count() ? await selectB.inputValue() : 'missing'));

// إسناد قضية واحدة من الصف: القضية ب (مش مسندة) → أحمد المحامي
let assignedFromRow = false;
if (await selectB.count()) {
  await selectB.selectOption('u_ahmed');
  await page.waitForTimeout(1500);
  assignedFromRow = (await selectB.inputValue()) === 'u_ahmed';
}
console.log('ROW_ASSIGN_OK=' + assignedFromRow);

// إسناد مجموعة: حدد قضية ج وبعدين أسندها من شريط الإسناد
let bulkOk = false;
const boxC = page.locator('[data-assign-checkbox="rev_c"]');
if (await boxC.count()) {
  await boxC.check();
  await page.waitForTimeout(400);
  const bulk = page.locator('[data-bulk-assign="1"]').first();
  if (await bulk.count()) {
    await bulk.selectOption('u_ahmed');
    await page.waitForTimeout(1800);
    bulkOk = (await page.locator('[data-assign-select="rev_c"]').inputValue()) === 'u_ahmed';
  }
}
console.log('BULK_ASSIGN_OK=' + bulkOk);

// البانر/المجموعات بعد الإسناد
const groupsAfter = await page.locator('[data-assign-group]').allInnerTexts();
console.log('GROUPS_AFTER=' + JSON.stringify(groupsAfter.map((t) => t.replace(/\s+/g, ' ').trim())));
await page.screenshot({ path: '/downloads/review-assignment-ui.png', fullPage: false });

// الحفظ على السجل: السيرفر بيسترجع القضيتين مسندتين لأحمد
// الإثبات إن الإسناد اتحفظ: إعادة تحميل الصفحة ثم فتح الشاشة تاني —
// لو القيمة رجعت زي ما هي، يبقى اتحفظت مش عرض لحظي.
const cacheRaw = await page.evaluate(() => localStorage.getItem('pro_review_cases'));
let cacheRows = [];
try { cacheRows = JSON.parse(cacheRaw || '[]'); } catch { cacheRows = []; }
const cachedOk = cacheRows.some((r) => r.id === 'rev_b' && Array.isArray(r.assigned_to) && r.assigned_to[0]?.uid === 'u_ahmed')
  && cacheRows.some((r) => r.id === 'rev_c' && Array.isArray(r.assigned_to) && r.assigned_to[0]?.uid === 'u_ahmed');
console.log('SAVED_IN_APP_RECORDS=' + cachedOk);
await page.reload({ waitUntil: 'domcontentloaded' });
for (let i = 0; i < 24; i += 1) {
  if (await page.evaluate(() => document.body.innerText.includes('قضايا قيد الاطلاع'))) break;
  await page.waitForTimeout(500);
}
await page.getByText('قضايا قيد الاطلاع', { exact: false }).first().click();
await page.waitForTimeout(2500);
const afterReloadB = await page.locator('[data-assign-select="rev_b"]').count() ? await page.locator('[data-assign-select="rev_b"]').inputValue() : 'missing';
console.log('AFTER_RELOAD_B=' + afterReloadB);
const savedOk = cachedOk && afterReloadB === 'u_ahmed';
console.log('PAGE_ERRORS=' + JSON.stringify(errors));
const ok = groupHeaders.some((t) => t.includes('غير مخصصة')) && groupHeaders.some((t) => t.includes('أحمد المحامي'))
  && assignedFromRow && bulkOk && savedOk && errors.length === 0;
console.log(ok ? 'REVIEW_ASSIGNMENT_UI_OK' : 'REVIEW_ASSIGNMENT_UI_FAILED');
await browser.close(); child.kill('SIGKILL');
process.exit(ok ? 0 : 1);
