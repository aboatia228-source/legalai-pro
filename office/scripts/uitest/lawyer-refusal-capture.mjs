/**
 * لقطة رسالة الرفض على شاشة المحامي: يعدّل قرار قضية قيد الاطلاع مش بتاعته،
 * والمكتب يرفض، والرسالة تظهر بالعربي على الشاشة.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, openApp, sleep } from './harness.mjs';

const lanIp = Object.values(os.networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address || '';
const clients = [{ id: 'c_cap', name: 'موكل الرفض', phone: '01000009222', status: 'active', branchId: 'main' }];
const cases = [{ id: 'k_cap', no: 'قضية رفض 92002', client: 'موكل الرفض', court: 'محكمة أسيوط', sub: 'تعويض', status: 'متداولة', branchId: 'main' }];
const reviewCases = [
  { id: 'rc_office', caseId: 'k_cap', caseNo: 'قضية رفض 92002', client: 'موكل الرفض', clientName: 'موكل الرفض', court: 'محكمة أسيوط', caseType: 'تعويض', status: 'open', branchId: 'main', requiredAction: 'مراجعة', decision: 'قيد الاطلاع', created_by: 'المدير العام', created_by_uid: 'u_gm' },
  { id: 'rc_mine', caseId: 'k_cap', caseNo: 'قضية رفض 92002', client: 'موكل الرفض', clientName: 'موكل الرفض', court: 'محكمة أسيوط', caseType: 'تعويض', status: 'open', branchId: 'main', requiredAction: 'مراجعة', decision: 'قيد الاطلاع', created_by: 'محامي مساعد', created_by_uid: 'u_law' },
];
const devices = [
  { deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', isActive: true, status: 'active' },
  { deviceId: 'ph_lawyer', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي مساعد', deviceName: 'تليفون محامي', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_law', username: 'law', displayName: 'محامي مساعد', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];
const channelOfRole = { general_manager: 1, branch_manager: 2, assistant_lawyer: 3 };
const mint = (store, d) => {
  const payload = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: channelOfRole[d.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `lai1.${body}.${crypto.createHmac('sha256', String(store.deviceTokenKey || '')).update(body).digest('base64url')}`;
};
const KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', clients, cases, devices, extraUsers });
seed.deviceTokenKey = KEY;
seed.reviewCases = reviewCases;
const tokens = Object.fromEntries(devices.map(d => [d.deviceId, mint(seed, d)]));
seed.lawyerDevices = seed.lawyerDevices.map(d => ({ ...d, authToken: tokens[d.deviceId] || d.authToken }));
const dir = `/tmp/refCap-${Date.now()}`;
fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4497;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
child.stdout.on('data', (d) => (serverLog += d));
child.stderr.on('data', (d) => (serverLog += d));
const lanBase = lanIp ? `http://${lanIp}:${PORT}` : `http://127.0.0.1:${PORT}`;
const loopBase = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) { try { const r = await fetch(loopBase + '/api/health'); if (r.ok) break; } catch {} await sleep(250); }

const { browser, page, errors } = await openApp(lanBase, {
  viewport: { width: 430, height: 932 },
  identity: { deviceId: 'ph_lawyer', token: tokens.ph_lawyer },
  officeHeader: false,
});
try {
  const probe = await page.evaluate(() => ({
    body: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 400),
    btns: Array.from(document.querySelectorAll('button,a,[role="button"]')).filter(b => b.offsetParent !== null).map(b => (b.textContent || '').trim()).filter(Boolean).slice(0, 40),
  }));
  console.log('PROBE_BODY: ' + probe.body);
  console.log('PROBE_BTNS: ' + probe.btns.join(' | '));
  // شاشة قيد الاطلاع على التليفون تحت «المزيد»
  await page.locator('button:has-text("المزيد"):visible, a:has-text("المزيد"):visible').first().click({ timeout: 12000 });
  await page.waitForTimeout(1200);
  const sheet = await page.evaluate(() => Array.from(document.querySelectorAll('button,a,[role="button"]')).filter(b => b.offsetParent !== null).map(b => (b.textContent || '').trim()).filter(Boolean).slice(0, 40));
  console.log('MORE_SHEET: ' + sheet.join(' | '));
  const clicked = await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll('button,a,[role="button"],div'))
      .find((b) => b.offsetParent !== null && (b.textContent || '').trim().startsWith('قضايا قيد الاطلاع'));
    if (!el) return false;
    el.click();
    return true;
  });
  console.log('REVIEW_CLICK=' + clicked);
  await page.waitForTimeout(2500);
  const afterNav = await page.evaluate(() => ({
    body: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 500),
    inputs: Array.from(document.querySelectorAll('input,textarea')).filter(i => i.offsetParent !== null).length,
  }));
  console.log('AFTER_NAV: ' + afterNav.body);
  console.log('VISIBLE_INPUTS: ' + afterNav.inputs);
  // نعدّل القرار في صف مش بتاع المحامي
  const row = page.locator('tr', { hasText: '92002', exact: false }).first();
  const inputs = row.locator('input, textarea');
  const count = await inputs.count();
  console.log('inputs in row:', count);
  const target = count > 0 ? inputs.nth(count - 1) : row.locator('[contenteditable="true"]').first();
  await target.click({ timeout: 8000 });
  await target.fill('تعديل من المحامي على قرار مش قراره');
  await page.keyboard.press('Tab');
  // الزرار اللي بيبعت للمكتب: التعديل لوحده مش بيعمل مزامنة.
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => b.offsetParent !== null && (b.textContent || '').includes('مزامنة المكتب'));
    if (btn) btn.click();
  });
  let seen = '';
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(400);
    const t = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
    if (/اترفض|تقدر تعدّل/.test(t)) {
      seen = t;
      const geo = await page.evaluate(() => {
        const el = Array.from(document.querySelectorAll('div')).filter((d) => (d.textContent || '').trim().startsWith('⚠️')).pop();
        const nav = document.querySelector('nav') || document.querySelector('[class*="bottom-0"]');
        const r = el ? el.getBoundingClientRect() : null;
        const n = nav ? nav.getBoundingClientRect() : null;
        return { toast: r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height) } : null, navTop: n ? Math.round(n.top) : null, viewport: window.innerHeight };
      });
      console.log('TOAST_GEOMETRY: ' + JSON.stringify(geo));
      await page.waitForTimeout(900);
      await page.screenshot({ path: '/downloads/lawyer-refusal-toast.png' });
      const opacity = await page.evaluate(() => {
        const el = Array.from(document.querySelectorAll('div')).filter((d) => (d.textContent || '').trim().startsWith('⚠️')).pop();
        return el ? getComputedStyle(el).opacity : 'no-el';
      });
      console.log('TOAST_OPACITY=' + opacity);
      try {
        const toastEl = page.locator('div', { hasText: 'اترفض عند المكتب', exact: false }).last();
        await toastEl.screenshot({ path: '/downloads/lawyer-refusal-toast-element.png' });
        console.log('TOAST_ELEMENT_SHOT=ok');
      } catch (e) { console.log('TOAST_ELEMENT_SHOT=fail ' + String(e.message).slice(0, 80)); }
      break;
    }
  }
  if (seen) console.log('TOAST_TEXT_FOUND: ' + seen.slice(Math.max(0, seen.search(/اترفض|تقدر تعدّل/) - 60), seen.search(/اترفض|تقدر تعدّل/) + 140));
  // مزامنة تانية: الصف المرفوض لازم يرجع لقيمة المكتب
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => b.offsetParent !== null && (b.textContent || '').includes('مزامنة المكتب'));
    if (btn) btn.click();
  });
  await page.waitForTimeout(6000);
  const cellValues = await page.evaluate(() => Array.from(document.querySelectorAll('textarea, input')).map((i) => (i.value || '').trim()).filter(Boolean));
  console.log('CELL_VALUES_AFTER_SYNC: ' + JSON.stringify(cellValues));
  await page.screenshot({ path: '/downloads/lawyer-refusal-row-restored.png' });
  await page.waitForTimeout(500);
  const bodyText = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  const hit = /تقدر تعدّل اللي أنت كتبته بس|اترفض عند المكتب|SESSION_OWNER_ONLY/.test(bodyText);
  await page.screenshot({ path: '/downloads/lawyer-refusal-toast.png', fullPage: false });
  console.log('TOAST_HIT=' + (hit ? 'yes' : 'no'));
  const idx = bodyText.indexOf('اترفض');
  console.log('نص حول الرسالة: ' + (idx >= 0 ? bodyText.slice(Math.max(0, idx - 120), idx + 160) : '(مش لاقي)'));
} finally {
  await browser.close();
  const pageErrs = errors.filter((e) => !/favicon|ERR_ABORTED/.test(e)).slice(0, 6);
  console.log('PAGE_ERRORS: ' + (pageErrs.length ? pageErrs.join(' || ') : '(none)'));
  const refusalLines = serverLog.split('\n').filter((l) => l.includes('role rule') || l.includes('refuse'));
  console.log('SERVER_REFUSALS: ' + (refusalLines.length ? refusalLines.slice(-3).join(' || ') : '(مفيش رفض في اللوج)'));
  child.kill('SIGKILL');
}
