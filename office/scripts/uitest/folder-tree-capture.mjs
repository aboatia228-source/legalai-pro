/**
 * تصوير شاشة «شجرة ملفات القضايا»: موكل بخصمين وقضية في كل واحد، وخصم تالت
 * عنده اختصار بس، وملف اتحط بالإيد مش مسجّل — الشاشة لازم تعرض ده كله
 * من القرص، وتقرير الترحيل يقول أنهي نسخة تفضل.
 *
 * التصوير ده هو الدليل: التغيير البصري ما بيتقالش من تعديل كود.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({
  role: 'general_manager',
  clients: [
    { id: 'c_nile', name: 'شركة النيل للتجارة', phone: '0100', branchId: 'main', fileNo: 101 },
    { id: 'c_hassan', name: 'حسن عبد الرحيم', phone: '0101', branchId: 'main', fileNo: 102 },
  ],
  cases: [
    { id: 'k_1245', no: '1245', client: 'شركة النيل للتجارة', opponents: [{ name: 'محمد فتحي' }], court: 'محكمة أسيوط', caseType: 'مدني', status: 'متداولة', version: 1 },
    // قضية بخصمين مكرّرة في مجلدين — الترحيل بيقترح نقلها للمشترك
    { id: 'k_1400', no: '1400', client: 'شركة النيل للتجارة', opponents: [{ name: 'محمد فتحي' }, { name: 'ورثة علي حسين' }], court: 'محكمة أسيوط', caseType: 'مدني', status: 'متداولة', version: 1 },
    // قضية بخصم واحد مكرّرة بنفس المحتوى — نسخة واحدة تفضل
    { id: 'k_1700', no: '1700', client: 'شركة النيل للتجارة', opponents: [{ name: 'محمد فتحى' }], court: 'محكمة أسيوط', caseType: 'مدني', status: 'متداولة', version: 1 },
    { id: 'k_1600', no: '1600', client: 'شركة النيل للتجارة', opponents: [{ name: 'محمد فتحي' }], court: 'محكمة أسيوط', caseType: 'مدني', status: 'متداولة', version: 1 },
  ],
});
const dir = `/tmp/foldertreecap-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));

const baseRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'clientsroot-'));
const mk = (p, name, bytes) => {
  fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(p, name), 'x'.repeat(bytes));
};
const keep = path.join(baseRoot, 'شركة النيل للتجارة', 'محمد فتحي', 'دعوى_1245', '1 - مستندات وأدلة الدعوى');
mk(keep, 'عقد_الإيجار.pdf', 120000);
mk(keep, 'صحيفة_الدعوى.pdf', 80000);
mk(keep, 'محضر_جلسة_يدوي.pdf', 34000);
const dupe = path.join(baseRoot, 'شركة النيل للتجارة', 'ورثة علي حسين', 'دعوى_1245', '1 - مستندات وأدلة الدعوى');
mk(dupe, 'عقد_الإيجار.pdf', 120000);
mk(dupe, 'إيصال_سداد.pdf', 40000);
// قضية بأكتر من خصم: مكانها «قضايا الخصوم المشتركة» وبس
const sh = path.join(baseRoot, 'شركة النيل للتجارة', 'قضايا الخصوم المشتركة', 'دعوى_1300', '1 - مستندات وأدلة الدعوى');
mk(sh, 'توكيل_خاص.pdf', 51000);
mk(sh, 'محضر_صلح.pdf', 23000);
mk(path.join(baseRoot, 'حسن عبد الرحيم', 'سامي محمود', 'دعوى_880'), 'توكيل.pdf', 22000);

// 1400: بخصمين، مكرّرة في مجلدين (بقايا البج القديم)
mk(path.join(baseRoot, 'شركة النيل للتجارة', 'محمد فتحي', 'دعوى_1400'), 'صحيفة_الدعوى.pdf', 61000);
mk(path.join(baseRoot, 'شركة النيل للتجارة', 'ورثة علي حسين', 'دعوى_1400'), 'صحيفة_الدعوى.pdf', 61000);
// 1600: بخصم واحد، نسختين بنفس المحتوى
mk(path.join(baseRoot, 'شركة النيل للتجارة', 'محمد فتحي', 'دعوى_1600'), 'توكيل.pdf', 18000);
mk(path.join(baseRoot, 'شركة النيل للتجارة', 'ورثة علي حسين', 'دعوى_1600'), 'توكيل.pdf', 18000);

const PORT = 4761;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: 'ignore',
});
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i += 1) {
  try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ }
  await sleep(250);
}
let secret = '';
for (let i = 0; i < 40; i += 1) {
  const f = path.join(dir, '.office_ui_secret');
  if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; }
  await sleep(250);
}

// مزامنة واحدة عشان سجلات الخصوم تتكوّن (اسمين متشابهين لمحمد فتحي/فتحى)
await fetch(`${base}/api/sync`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) },
  body: JSON.stringify({ deviceId: 'pc_local', data: { notes: [] } }),
}).catch(() => null);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
const page = await ctx.newPage();
await page.addInitScript((root) => {
  window.electronAPI = { isElectron: true, platform: 'win32' };
  localStorage.setItem('app_clients_base_path', root);
}, baseRoot);
await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(6500);

// الشريط الجانبي مبقاش فيه «شجرة ملفات القضايا»
const sidebarTree = await page.evaluate(() => {
  const side = document.querySelector('.app-sidebar');
  return (side?.textContent || '').includes('شجرة ملفات القضايا');
});
console.log('SIDEBAR_HAS_TREE=' + sidebarTree);

// من شاشة القضايا: زرار «شجرة الملفات»
const casesEntry = page.getByRole('button', { name: 'ملفات القضايا والدعاوى', exact: false }).first();
if (await casesEntry.count().catch(() => 0)) {
  await casesEntry.click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(3500);
}
const treeButton = page.getByRole('button', { name: 'شجرة الملفات', exact: false }).first();
const hasButton = await treeButton.count().catch(() => 0);
console.log('CASES_SCREEN_HAS_TREE_BUTTON=' + Boolean(hasButton));
if (hasButton) {
  await treeButton.click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(4000);
}
const heading = await page.evaluate(() => {
  const el = Array.from(document.querySelectorAll('h1,h2')).find((h) => /شجرة ملفات القضايا/.test(h.textContent || ''));
  return el ? (el.textContent || '').trim() : 'not-found';
});
console.log('HEADING=' + heading);
const body = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' '));
console.log('HAS_NILE=' + body.includes('شركة النيل للتجارة'));
console.log('HAS_SHARED=' + body.includes('قضايا الخصوم المشتركة'));
await page.screenshot({ path: '/downloads/folder-tree-screen.png' });

// افتح الموكل عشان يبان الخصوم والقضايا
const clientBtn = page.getByRole('button', { name: 'شركة النيل للتجارة', exact: false }).first();
if (await clientBtn.count().catch(() => 0)) {
  await clientBtn.click({ timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(1200);
  const oppBtn = page.getByRole('button', { name: 'محمد فتحي', exact: false }).first();
  if (await oppBtn.count().catch(() => 0)) { await oppBtn.click({ timeout: 4000 }).catch(() => {}); await page.waitForTimeout(1200); }
}
await page.screenshot({ path: '/downloads/folder-tree-expanded.png' });

// تقرير الترحيل
const mig = page.getByRole('button', { name: 'تقرير الترحيل', exact: false }).first();
if (await mig.count().catch(() => 0)) { await mig.click({ timeout: 4000 }).catch(() => {}); await page.waitForTimeout(2500); }
const migText = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' '));
console.log('MIGRATION_SHOWS_DUPLICATE=' + /قضية 1245/.test(migText));
console.log('MIGRATION_SHOWS_TARGET=' + /هتتنقل لـ/.test(migText));
console.log('MIGRATION_SHOWS_KEEP=' + /نسخة واحدة تفضل/.test(migText));
console.log('MIGRATION_SHOWS_DECISION=' + /محتاج قرارك/.test(migText));
await page.screenshot({ path: '/downloads/folder-tree-migration.png' });

// أسماء الخصوم المتشابهة
const oppBtn = page.getByRole('button', { name: 'أسماء الخصوم المتشابهة', exact: false }).first();
if (await oppBtn.count().catch(() => 0)) { await oppBtn.click({ timeout: 4000 }).catch(() => {}); await page.waitForTimeout(2500); }
const oppText = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' '));
console.log('OPPONENT_GROUP_SHOWN=' + /نفس الاسم مكتوب بشكل مختلف/.test(oppText));
console.log('OPPONENT_MERGE_BUTTON=' + /ادمج المجموعة/.test(oppText));
await page.evaluate(() => {
  const el = Array.from(document.querySelectorAll('h3')).find((h) => /أسماء الخصوم المتشابهة/.test(h.textContent || ''));
  el?.scrollIntoView({ block: 'center' });
});
await page.waitForTimeout(800);
await page.screenshot({ path: '/downloads/opponents-merge-report.png' });

// تقرير الانحراف
const dr = page.getByRole('button', { name: 'تقرير الانحراف', exact: false }).first();
if (await dr.count().catch(() => 0)) { await dr.click({ timeout: 4000 }).catch(() => {}); await page.waitForTimeout(2500); }
const driftText = await page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' '));
console.log('DRIFT_SHOWS_DROPPED=' + driftText.includes('محضر_جلسة_يدوي.pdf'));
console.log('DRIFT_HAS_REGISTER_BTN=' + driftText.includes('سجّل الملف'));
await page.screenshot({ path: '/downloads/folder-tree-drift.png' });

console.log('FOLDER_TREE_CAPTURE_OK');
await browser.close();
try { child.kill('SIGKILL'); } catch { /* ignore */ }
try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
try { fs.rmSync(baseRoot, { recursive: true, force: true }); } catch { /* ignore */ }
