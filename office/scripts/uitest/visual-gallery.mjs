/**
 * حزمة صور للبرنامج: كل دور، كل شاشة، حالات المزامنة، وخطوات الربط.
 * بتحفظ PNG لكل شاشة + manifest.json (الدور، الشاشة، اللي بتثبته الصورة).
 */
import fs from 'node:fs';
import path from 'node:path';
import { officeRoot, makeSeed, sleep, officeSecretHeader } from './harness.mjs';
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { spawn } from 'node:child_process';

const OUT = '/downloads/gallery';
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png') || f === 'manifest.json') fs.unlinkSync(path.join(OUT, f));

const iso = (t) => new Date(t).toISOString();
const now = Date.now();
const clients = [
  { id: 'c1', name: 'أحمد عبد الله محمود', client_name: 'أحمد عبد الله محمود', phone: '01001234567', status: 'نشط', address: 'أسيوط — شارع الجمهورية', branchId: 'main', updatedAt: now, updated_at: iso(now), created_at: iso(now - 9e7), version: 1 },
  { id: 'c2', name: 'سميرة حسن علي', client_name: 'سميرة حسن علي', phone: '01107654321', status: 'نشط', address: 'أسيوط — الوليدية', branchId: 'main', updatedAt: now, updated_at: iso(now), created_at: iso(now - 8e7), version: 1 },
];
const cases = [
  { id: 'k1', caseNo: '1245', case_number: '1245', no: '1245', clientId: 'c1', client_id: 'c1', subject: 'تعويض عن حادث', caseType: 'مدني', court: 'محكمة أسيوط الابتدائية', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المحامي محمد عطية', assigned_to: 'u_gm', updatedAt: now, updated_at: iso(now), created_at: iso(now - 7e7), version: 1 },
  { id: 'k2', caseNo: '1246', case_number: '1246', no: '1246', clientId: 'c2', client_id: 'c2', subject: 'نزاع عقاري', caseType: 'عقاري', court: 'محكمة أسيوط الابتدائية', branchId: 'main', lawyerId: 'u_bm', lawyerName: 'مدير الفرع', assigned_to: 'u_bm', updatedAt: now, updated_at: iso(now), created_at: iso(now - 6e7), version: 1 },
];
const sessions = [
  { id: 's1', caseId: 'k1', case_id: 'k1', subject: 'تعويض عن حادث', date: '2026-12-20', session_date: '2026-12-20', court: 'محكمة أسيوط الابتدائية', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المحامي محمد عطية', updatedAt: now, updated_at: iso(now), created_at: iso(now - 5e7), version: 1 },
  { id: 's2', caseId: 'k2', case_id: 'k2', subject: 'نزاع عقاري', date: '2026-12-22', session_date: '2026-12-22', court: 'محكمة أسيوط الابتدائية', branchId: 'main', lawyerId: 'u_bm', lawyerName: 'مدير الفرع', updatedAt: now, updated_at: iso(now), created_at: iso(now - 4e7), version: 1 },
];
const extraUsers = [
  { uid: 'u_gm', email: 'gm@office.example', username: 'gm', displayName: 'المحامي محمد عطية', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: [] },
  { uid: 'u_bm', email: 'bm@office.example', username: 'bm', displayName: 'مدير الفرع', role: 'branch_manager', branchId: 'main', disabled: false, deviceIds: [] },
  { uid: 'u_law', email: 'law@office.example', username: 'law', displayName: 'المحامي المساعد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
];
const seed = makeSeed({ role: 'general_manager', extraUsers, clients, cases, sessions });
seed.users[0].displayName = 'المحامي محمد عطية';
seed.financeTransactions = [
  { id: 'f1', amount: 1500, description: 'رسوم قضية 1245', scope: 'office', branchId: 'main', date: iso(now), created_at: iso(now), updated_at: iso(now), updatedAt: now, version: 1 },
  { id: 'f2', amount: 300, description: 'مصروف ميداني — تصوير مستندات', scope: 'field', device_type: 'mobile', branchId: 'main', lawyerId: 'u_law', date: iso(now), created_at: iso(now), updated_at: iso(now), updatedAt: now, version: 1 },
];
seed.pendingApprovals = [{
  id: 'ap1', kind: 'edit', entityType: 'cases', entityId: 'k1', recordId: 'k1',
  requestedBy: 'المحامي المساعد', requestedByUid: 'u_law', deviceId: 'phone_law', createdAt: iso(now - 36e5),
  summary: 'تعديل نوع القضية', payload: { caseType: 'تجاري' }, status: 'pending_review',
}];
seed.reviews = [{
  collection: 'cases', id: 'k1', baseVersion: 1, baseRow: cases[0], status: 'open', openedAt: iso(now - 12e5), changeKind: 'update',
  conflictFields: ['caseType'],
  candidates: [
    { deviceId: 'phone_bm', uid: 'u_bm', authorName: 'مدير الفرع', channel: 'قناة مدير الفرع', submittedAt: iso(now - 12e5), row: { ...cases[0], caseType: 'تجاري' }, fields: [{ field: 'caseType', oldValue: 'مدني', newValue: 'تجاري' }] },
    { deviceId: 'phone_law', uid: 'u_law', authorName: 'المحامي المساعد', channel: 'قناة المحامي المساعد', submittedAt: iso(now - 9e5), row: { ...cases[0], caseType: 'إداري' }, fields: [{ field: 'caseType', oldValue: 'مدني', newValue: 'إداري' }] },
  ],
}];
seed.pendingConflicts = [{
  id: 'cf_seed_1', collection: 'cases', recordId: 'k1', createdAt: iso(now - 18e5), deviceId: 'phone_law',
  reason: 'concurrent-edit', field: 'caseType', baseValue: 'مدني', existingValue: 'مدني', incomingValue: 'تجاري',
  existing: cases[0], incoming: { ...cases[0], caseType: 'تجاري' },
}];

// وضعان: (١) بنقوم بمكتب من الشجرة (الافتراضي)، (٢) بنتعلّق بمكتب البرنامج
// المثبّت نفسه — نفس الخدمة ونفس الواجهة اللي صاحب المكتب بيفتحها، عشان
// صور المعرض تبقى من الحزمة اللي هتتسلّم مش من نسخة جانبية.
const attach = (process.argv.find((a) => a.startsWith('--attach=')) || '').split('=')[1] || '';
const attachSecret = (process.argv.find((a) => a.startsWith('--secret=')) || '').split('=')[1] || '';
const PORT = attach ? Number(new URL(attach).port) : 4801;
let dir = '';
let child = null;
if (!attach) {
  dir = `/tmp/gallery-${Date.now()}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
  child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
}
const base = attach || `http://127.0.0.1:${PORT}`;
// الأجهزة بتكلم المكتب على عنوان الشبكة، مش loopback: من الـloopback المكتب
// بيعتبر الطلب من نفسه (سلطة المكتب) وده بيلغي فحص الصلاحيات.
const lanIp = (() => {
  const os = require('node:os');
  for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) if (!i.internal && i.family === 'IPv4') return i.address;
  return '127.0.0.1';
})();
const lanBase = `http://${lanIp}:${PORT}`;
for (let i = 0; i < 160; i += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch {} await sleep(250); }
let secret = attachSecret;
if (!secret) {
  for (let i = 0; i < 60; i += 1) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
}
const hdr = secret ? { 'x-legalai-office-ui': secret } : {};
const manifest = [];
const slug = (s) => s.replace(/[^\u0621-\u064Aa-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

async function capture(page, role, screen, proves, note) {
  const file = `${role}-${slug(screen) || 'screen'}.png`;
  await page.screenshot({ path: path.join(OUT, file) });
  manifest.push({ role, screen, file, proves, ...(note ? { note } : {}) });
}

const browser = await chromium.launch();

// ── المكتب (سطح المكتب) ────────────────────────────────────────────
const officeCtx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: hdr });
// نسخة المكتب: قشرة سطح المكتب. من غيرها الشاشة بتطلع «جهاز بعرض سطح مكتب»
// وسطر الحالة بيقول «متصل بالمكتب» — كلام جهاز مش كلام مكتب.
await officeCtx.addInitScript(() => { window.electronAPI = { isElectron: true, openPdf: async () => ({ success: true }) }; });
const officePage = await officeCtx.newPage();
await officePage.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 60; i += 1) { if (await officePage.evaluate(() => document.body.innerText.includes('الرئيسية'))) break; await officePage.waitForTimeout(250); }
await officePage.waitForTimeout(1500);
await capture(officePage, 'office', 'الرئيسية', 'شاشة المكتب الأولى بعد الفتح: المخزن مقروء، وضوء الحالة في الشريط السفلي.');

const officeNav = await officePage.evaluate(() => Array.from(document.querySelectorAll('aside button, nav button'))
  .map((b) => (b.textContent || '').trim()).filter((t) => t && t.length < 30));
const uniqueNav = [...new Set(officeNav)].filter((t) => t.length > 2 && !/^\d+$/.test(t));
for (const label of uniqueNav) {
  const clicked = await officePage.evaluate((t) => {
    const hit = Array.from(document.querySelectorAll('aside button, nav button')).find((b) => (b.textContent || '').trim() === t);
    if (!hit) return false;
    hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    return true;
  }, label);
  if (!clicked) continue;
  await officePage.waitForTimeout(1200);
  await capture(officePage, 'office', label, `شاشة «${label}» على المكتب.`);
}

// حالات المزامنة: «غير متصل» بتغيير قراءة الحالة المحلية.
const offlineCtx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: hdr });
await offlineCtx.addInitScript(() => { window.electronAPI = { isElectron: true, openPdf: async () => ({ success: true }) }; });
await offlineCtx.route('**/api/office/self-status', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, tailscale: false, interfacesUp: 1, at: iso(Date.now()) }) }));
const offlinePage = await offlineCtx.newPage();
await offlinePage.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
await offlinePage.waitForTimeout(3000);
await capture(offlinePage, 'office', 'حالة غير متصل', 'ضوء الحالة «غير متصل» لما شبكة المكتب واقفة — والبرنامج شغال عادي.');
await offlineCtx.close();

// ── الأدوار على التليفون ──────────────────────────────────────────
for (const [role, label] of [['general_manager', 'المدير العام'], ['branch_manager', 'مدير الفرع'], ['assistant_lawyer', 'المحامي المساعد']]) {
  const code = (await (await fetch(`${base}/api/access/pairing-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...hdr }, body: JSON.stringify({ role, username: `phone_${role}`, displayName: label }) })).json()).pairing?.code;
  const deviceId = `phone_${role}`;
  const paired = await (await fetch(`${lanBase}/api/access/pair-device`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': deviceId, ...hdr }, body: JSON.stringify({ deviceId, code, deviceName: `تليفون ${label}` }) })).json();
  const token = paired?.deviceToken || '';
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(({ deviceId, token }) => {
    localStorage.setItem('legalai_device_id', deviceId);
    localStorage.setItem('legalai_device_token', token);
    localStorage.setItem('legalai_auth_token', token);
  }, { deviceId, token });
  const page = await ctx.newPage();
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 60; i += 1) { if (await page.evaluate(() => document.body.innerText.trim().length > 200)) break; await page.waitForTimeout(250); }
  await page.waitForTimeout(2000);
  await capture(page, `phone-${role}`, 'الشاشة الأولى', `أول شاشة على تليفون ${label} بعد الربط.`);
  const navs = await page.evaluate(() => Array.from(document.querySelectorAll('nav button, footer button, button'))
    .map((b) => (b.textContent || '').trim()).filter((t) => t && t.length < 20));
  for (const nav of [...new Set(navs)].filter((t) => t.length > 2 && !/^\d+$/.test(t))) {
    const clicked = await page.evaluate((t) => {
      const hit = Array.from(document.querySelectorAll('nav button, footer button, button')).find((b) => (b.textContent || '').trim() === t);
      if (!hit) return false;
      hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return true;
    }, nav);
    if (!clicked) continue;
    await page.waitForTimeout(1000);
    await capture(page, `phone-${role}`, nav, `شاشة «${nav}» على تليفون ${label}.`);
  }
  await ctx.close();
}

// ── الربط خطوة بخطوة + الرفض بالاسم ───────────────────────────────
const pairPage = await officeCtx.newPage();
await pairPage.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
await pairPage.waitForTimeout(2500);
await pairPage.evaluate(() => {
  const hit = Array.from(document.querySelectorAll('aside button, nav button')).find((b) => (b.textContent || '').includes('المستخدمون'));
  if (hit) hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
});
await pairPage.waitForTimeout(1500);
await capture(pairPage, 'pairing', 'شاشة الأجهزة في المكتب', 'المكتب بيعرض الأجهزة اللي اتقبلت ومين صاحب كل جهاز ودوره.');
const qrShot = await (await fetch(`${base}/api/access/pairing-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...hdr }, body: JSON.stringify({ uid: 'u_law' }) })).json();
if (qrShot?.qrDataUrl) {
  const qrPage = await officeCtx.newPage();
  await qrPage.setContent(`<html dir="rtl"><body style="font-family:sans-serif;padding:24px"><h3>رمز ربط جهاز جديد (من المكتب)</h3><img src="${qrShot.qrDataUrl}" style="width:320px;height:320px"/><p>الرمز: ${qrShot.pairing?.code || ''}</p></body></html>`);
  await capture(qrPage, 'pairing', 'رمز الربط QR', 'المكتب بيصدر رمز ربط لجهاز جديد؛ الرمز بيتقرأ من التليفون.');
  await qrPage.close();
}
// الرفض بالاسم: جهاز المحامي المساعد بيحاول يضيف موكل.
const lawToken = (await (await fetch(`${lanBase}/api/access/pair-device`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_refusal', ...hdr }, body: JSON.stringify({ deviceId: 'phone_refusal', code: qrShot?.pairing?.code, deviceName: 'تليفون الرفض' }) })).json())?.deviceToken || '';
const refusalRes = await fetch(`${lanBase}/api/sync`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_refusal', ...(lawToken ? { authorization: `Bearer ${lawToken}` } : {}) },
  body: JSON.stringify({ device_id: 'phone_refusal', clients: [{ id: 'c_refused', name: 'موكل من المحامي', client_name: 'موكل من المحامي', branchId: 'main', updatedAt: Date.now(), updated_at: iso(Date.now()), version: 1 }] }),
});
const refusal = await refusalRes.json().catch(() => ({}));
const refusalPage = await officeCtx.newPage();
await refusalPage.setContent(`<html dir="rtl"><body style="font-family:sans-serif;padding:24px;line-height:1.9"><h3>محاولة إضافة موكل من تليفون المحامي المساعد</h3><p>رد المكتب:</p><pre style="background:#f6f6f6;padding:12px;border-radius:8px;white-space:pre-wrap">${JSON.stringify(refusal, null, 2).slice(0, 1200)}</pre><p>الرفض بالاسم، والصف ما اتضافش للمخزن.</p></body></html>`);
await capture(refusalPage, 'pairing', 'رفض إضافة موكل من المحامي', 'جهاز المحامي المساعد بيحاول يضيف موكل: المكتب بيرفض بالاسم (CLIENT_MANAGER_ONLY) والسجل ما بيتضافش.');
await refusalPage.close();

const seen = new Set();
const deduped = manifest.filter((m) => (seen.has(m.file) ? false : (seen.add(m.file), true)));
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(deduped, null, 1));
manifest.length = 0;
manifest.push(...deduped);
console.log(JSON.stringify({ shots: manifest.length, roles: [...new Set(manifest.map((m) => m.role))] }, null, 1));
await browser.close();
// في وضع التعلّق مفيش عملية مكتب قايمة من هنا، فمفيش حاجة تتقفل.
if (child) child.kill('SIGKILL');
