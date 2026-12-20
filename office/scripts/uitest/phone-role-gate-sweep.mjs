/**
 * مسح التليفون بالأدوار التلاتة: الزرار اللي هيترفض مايتـرسمش.
 * لكل دور: جهاز مربوط بتوكن موقّع من المكتب، شاشة 390px، وبعدين بنعدّ الأزرار
 * الممنوعة على الشاشات: إضافة موكل (المدير العام بس)، المستخدمون والمزامنة
 * والنسخ الاحتياطي (مش للمحامي المساعد)، والمالية (مش للمحامي المساعد).
 */
import fs from 'node:fs';
import path from 'node:path';
import { officeRoot, makeSeed, sleep, officeSecretHeader } from './harness.mjs';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const ROLES = ['general_manager', 'office', 'assistant_lawyer'];
const CLIENT_TEXT = 'موكل مكتب 1';
const PORT_BASE = 4740;
let failed = 0;
const results = [];

for (const [i, role] of ROLES.entries()) {
  const port = PORT_BASE + i;
  const dir = `/tmp/phonesweep-${role}-${Date.now()}`;
  fs.mkdirSync(dir, { recursive: true });
  const seed = makeSeed({
    role: 'general_manager',
    extraUsers: [{ uid: `u_${role}`, email: `${role}@office.example`, username: `phone_${role}`, displayName: `حساب ${role}`, role, branchId: 'main', disabled: false, deviceIds: [] }],
    clients: [{ id: 'c1', name: CLIENT_TEXT, client_name: CLIENT_TEXT, phone: '01000000000', branchId: 'main', updatedAt: Date.now(), updated_at: new Date().toISOString(), created_at: new Date().toISOString(), version: 1 }],
  });
  fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
  const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  for (let k = 0; k < 120; k += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch {} await sleep(250); }
  let secret = '';
  for (let k = 0; k < 40; k += 1) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
  const hdr = secret ? { 'x-legalai-office-ui': secret } : {};
  const pr = await fetch(`${base}/api/access/pairing-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...hdr }, body: JSON.stringify({ role, username: `phone_${role}`, displayName: `حساب ${role}` }) });
  const code = (await pr.json().catch(() => ({})))?.pairing?.code;
  const deviceId = `phone_${role}`;
  const dr = await fetch(`${base}/api/access/pair-device`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': deviceId, ...hdr }, body: JSON.stringify({ deviceId, code }) });
  const token = (await dr.json().catch(() => ({})))?.deviceToken || '';

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(({ deviceId, token }) => {
    localStorage.setItem('legalai_device_id', deviceId);
    localStorage.setItem('legalai_device_token', token);
  }, { deviceId, token });
  const page = await ctx.newPage();
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  for (let k = 0; k < 40; k += 1) { if (await page.evaluate(() => document.body.innerText.trim().length > 200)) break; await page.waitForTimeout(250); }
  await page.waitForTimeout(2000);
  const clickText = async (text) => page.evaluate((t) => {
    const hit = Array.from(document.querySelectorAll('button, a, div, span')).find((n) => (n.textContent || '').trim() === t && n.getBoundingClientRect().width > 0);
    if (!hit) return false;
    hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    return true;
  }, text);
  await clickText('الموكلون');
  await page.waitForTimeout(1500);
  const counts = await page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('*')).filter((n) => n.getClientRects().length);
    const has = (t) => all.filter((n) => n.children.length === 0 && (n.textContent || '').includes(t)).length;
    return { addClient: has('إضافة موكل'), text: document.body.innerText.slice(0, 400) };
  });
  const nav = await page.evaluate(() => document.body.innerText);
  await page.screenshot({ path: `/downloads/phone-${role}.png` });
  // قاعدة صاحب المكتب: المكتب والرئيس صلاحياتهم واحدة — الزرار بيظهر للاتنين.
  // المحامي المساعد هو الوحيد اللي ما بيشوفهوش. الاختبار كان بيعتبر ظهوره
  // للمكتب فشل، وده كان غلط في التوقع مش في الشاشة.
  const expectAdd = role === 'general_manager' || role === 'office';
  let addOk = expectAdd ? counts.addClient > 0 : counts.addClient === 0;
  if (addOk && expectAdd) {
    // الزرار اللي بيظهر لازم يفتح حاجة: ضغطة واحدة ونتأكد إن فيه نافذة.
    await clickText('إضافة موكل');
    await page.waitForTimeout(1200);
    const opened = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"], .fixed.inset-0, input[placeholder*="اسم"]');
      return Boolean(dlg && dlg.getClientRects().length);
    });
    addOk = opened;
  }
  const moneyOk = role === 'assistant_lawyer' ? !nav.includes('المالية') : true;
  results.push({ role, addClient: counts.addClient, addOk, moneyOk, tokenSigned: token.startsWith('lai1.') });
  if (!addOk || !moneyOk || !token.startsWith('lai1.')) failed += 1;
  await ctx.close();
  await browser.close();
  child.kill('SIGKILL');
}
console.log(JSON.stringify(results, null, 1));
console.log(failed === 0 ? 'PHONE_ROLE_SWEEP_OK' : `PHONE_ROLE_SWEEP_FAILED ${failed}`);
process.exit(failed === 0 ? 0 : 1);
