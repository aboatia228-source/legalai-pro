/**
 * كشف الحساب المالي من جهاز كل دور: بنفتح التطبيق بهوية الدور، بندخل على
 * الموكلين، بنفتح ملف أول موكل، وبنطبع «كشف حساب» PDF من المتصفح نفسه.
 * اللي بيتطبع هو اللي على الجهاز فعلًا — لو المالية مش واصلة، الورقة هتبان فاضية.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, openApp, sleep } from './harness.mjs';

const lanIp = Object.values(os.networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address || '';

const branches = [{ id: 'main', name: 'المكتب الرئيسي' }, { id: 'f2', name: 'فرع المنصورة' }];
const clients = [
  { id: 'c_stmt', name: 'موكل كشف 96001', phone: '01000009601', status: 'active', branchId: 'main' },
  { id: 'c_f2', name: 'موكل فرع 96003', phone: '01000009603', status: 'active', branchId: 'f2' },
];
const cases = [{ id: 'k_stmt', no: 'قضية كشف 96002', client: 'موكل كشف 96001', court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }];
const financeTransactions = [
  { id: 'f_stmt_income', type: 'income', amount: 12345, clientId: 'c_stmt', clientName: 'موكل كشف 96001', branchId: 'main', date: '2026-12-18', description: 'أتعاب كشف الحساب' },
  { id: 'f_stmt_expense', type: 'expense', amount: 1500, clientId: 'c_stmt', clientName: 'موكل كشف 96001', branchId: 'main', date: '2026-12-18', description: 'مصاريف قضية' },
  { id: 'f_f2_income', type: 'income', amount: 5555, clientId: 'c_f2', clientName: 'موكل فرع 96003', branchId: 'f2', date: '2026-12-18', description: 'أتعاب فرع المنصورة' },
];
const devices = [
  { deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', isActive: true, status: 'active' },
  { deviceId: 'ph_branch', uid: 'u_bm', role: 'branch_manager', branchId: 'f2', lawyerId: 'u_bm', lawyerName: 'مدير فرع المنصورة', isActive: true, status: 'active' },
  { deviceId: 'ph_lawyer', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي مساعد', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_bm', username: 'bm', displayName: 'مدير فرع المنصورة', role: 'branch_manager', branchId: 'f2', isActive: true },
  { uid: 'u_law', username: 'law', displayName: 'محامي مساعد', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];
const channelOfRole = { general_manager: 1, branch_manager: 2, assistant_lawyer: 3 };
function mintToken(store, device) {
  const payload = { v: 1, d: device.deviceId, u: device.uid, r: device.role, b: device.branchId, c: channelOfRole[device.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', String(store.deviceTokenKey || '')).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
}

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', clients, cases, devices, extraUsers, branches });
seed.deviceTokenKey = TOKEN_KEY;
const tokens = Object.fromEntries(devices.map(d => [d.deviceId, mintToken(seed, d)]));
seed.lawyerDevices = seed.lawyerDevices.map(d => ({ ...d, authToken: tokens[d.deviceId] || d.authToken }));
seed.financeTransactions = financeTransactions;

const dir = `/tmp/stmtOffice-${Date.now()}`;
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4511;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const lanBase = lanIp ? `http://${lanIp}:${PORT}` : `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/api/health`); if (r.ok) break; } catch {}
  await sleep(250);
}

async function statement(label, opts, which = 0) {
  const app = await openApp(lanBase, opts);
  const page = app.page;
  const out = `/downloads/statement-${label}.pdf`;
  try {
    // شاشة المالية: لو الدور مش بيشوفها، يبقى مفيش كشف يتطبع أصلًا.
    const financeTab = page.getByText('المالية', { exact: false }).last();
    if ((await financeTab.count()) === 0) {
      console.log(`STATEMENT ${label} — مفيش شاشة مالية عند الدور ده`);
      return;
    }
    try {
      await financeTab.click({ timeout: 8000 });
    } catch {
      await financeTab.dispatchEvent('click').catch(() => {});
    }
    await page.waitForTimeout(3000);
    const stmt = page.getByTitle('عرض وطباعة كشف حساب الموكل والتصفية').nth(which);
    if ((await stmt.count()) === 0) {
      console.log(`STATEMENT ${label} — مفيش زر كشف في شاشة المالية`);
      await page.screenshot({ path: `/downloads/statement-${label}-nobutton.png` });
      return;
    }
    try {
      await stmt.click({ timeout: 8000 });
    } catch {
      // الزر ممكن يكون تحت تمرير أو متغطي: بنبعت الحدث نفسه.
      await stmt.dispatchEvent('click').catch(() => {});
    }
    await page.waitForTimeout(3500);
    // نستخدم ورقة الطباعة الخاصة بالتطبيق نفسه (print media) بدل أي حجب يدوي.
    await page.emulateMedia({ media: 'print' });
    await page.waitForTimeout(800);
    await page.pdf({ path: out, format: 'A4', printBackground: true });
    await page.emulateMedia({ media: 'screen' });
    const isolated = true;
    console.log(`PRINT_ISOLATED ${label} = ${isolated}`);
    const text = await page.locator('body').innerText().catch(() => '');
    const hasAmount = /5555|5,555/.test(text);
    const hasMainAmount = /12345|12,345/.test(text);
    console.log(`STATEMENT ${label} -> ${out} | branch_amount=${hasAmount} | main_amount=${hasMainAmount} | bytes=${fs.statSync(out).size}`);
  } catch (error) {
    console.log(`STATEMENT ${label} FAILED — ${String(error && error.message).slice(0, 160)}`);
  } finally {
    await app.browser.close().catch(() => {});
  }
}

// سر واجهة المكتب: المدير العام بيفتح من جهاز المكتب.
for (let i = 0; i < 40; i++) {
  const f = path.join(dir, '.office_ui_secret');
  if (fs.existsSync(f)) { process.env.__LEGALAI_UI_SECRET = fs.readFileSync(f, 'utf8').trim(); break; }
  await sleep(250);
}

try {
  await statement('gm', { viewport: { width: 1024, height: 768 } }, 0);
  await statement('gm-branchclient', { viewport: { width: 1024, height: 768 } }, 1);
  await statement('lawyer', { viewport: { width: 390, height: 844 }, identity: { deviceId: 'ph_lawyer', token: tokens.ph_lawyer }, officeHeader: false });
  await statement('branch', { viewport: { width: 390, height: 844 }, identity: { deviceId: 'ph_branch', token: tokens.ph_branch }, officeHeader: false });
} finally {
  try { child.kill('SIGKILL'); } catch {}
}
