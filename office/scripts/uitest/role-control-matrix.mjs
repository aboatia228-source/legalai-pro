/**
 * جدول الأدوار × الشاشات × الأزرار.
 *
 * لكل دور: بندخل البرنامج بالبروفايل بتاعه، بنفتح كل شاشة من الشريط،
 * وبنسجّل الأزرار الظاهرة بالنص. الهدف: نشوف الزرار اللي بيظهر لدور
 * ومش من حقه — لأن الزرار اللي بيظهر وبعدين يترفض عيب زي الصلاحية الناقصة.
 *
 * الحالة: الأداة لسه مش بتشتغل صح. لما البذرة بتحتوي على أكتر من جهاز/دور،
 * البرنامج بيفتح شاشة «دخول الأجهزة» بدل المكتب، فالخلية بتطلع nav=false.
 * اللي اتثبت منها: جدول الوصول من `canAccessModule` في scripts/tests/role-access-matrix.entry.ts.
 * المطلوب بعد كده: مصادقة المتصفح بدور (توكن موقّع مقبول من /api/sync) قبل ما نثق بأي خلية هنا.
 *
 * المخرجات: جدول Markdown في /downloads/role-control-matrix.md + سطور JSON.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import crypto from 'node:crypto';
import { chromium } from 'playwright';

const TEST_ROLE_MODE = process.argv.includes('--test-role');
const ALL_ROLES = [
  { role: 'general_manager', uid: 'u_gm', name: 'المدير العام', deviceId: 'pc_gm' },
  { role: 'branch_manager', uid: 'u_bm', name: 'مدير الفرع', deviceId: 'pc_bm' },
  { role: 'assistant_lawyer', uid: 'u_law', name: 'محامي مساعد', deviceId: 'pc_law' },
];
const onlyRole = process.argv.includes('--role') ? process.argv[process.argv.indexOf('--role') + 1] : '';
const roles = onlyRole ? ALL_ROLES.filter((r) => r.role === onlyRole) : ALL_ROLES;

const extraUsers = roles.map((r) => ({ uid: r.uid, email: `${r.uid}@office.example`, displayName: r.name, role: r.role, branchId: 'main', disabled: false, deviceIds: [r.deviceId] }));
const devices = roles.map((r) => ({ deviceId: r.deviceId, uid: r.uid, role: r.role, branchId: 'main', lawyerId: r.uid, lawyerName: r.name, deviceName: `كمبيوتر ${r.name}`, authToken: `TOK_${r.uid}`, isActive: true, status: 'active' }));

const seed = makeSeed({
  role: 'general_manager',
  extraUsers,
  devices,
  clients: [{ id: 'c1', name: 'موكل تجريبي', phone: '01000000001', status: 'active', branchId: 'main' }],
  cases: [{ id: 'k1', no: '1001', client: 'موكل تجريبي', court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }],
  sessions: [],
});

// مفتاح توقيع التوكنات: بنكتبه في المخزن قبل تشغيل السيرفر عشان نقدر نوقّع
// توكن لكل دور، وإلا البرنامج بيفتح شاشة «دخول الأجهزة».
if (!TEST_ROLE_MODE) seed.deviceTokenKey = crypto.randomBytes(32).toString('hex');

const dir = `/tmp/matrix-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4703;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: ['ignore','pipe','pipe'] });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ } await sleep(250); }
let secret = ''; for (let i = 0; i < 40; i += 1) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }

const SCREENS = [
  'الرئيسية وبطاقة المحامي', 'الموكلون والملفات الشاملة', 'التقويم الرقمي ورول الجلسات',
  'ملفات القضايا والدعاوى', 'مسح مستندات القضايا', 'قضايا قيد الاطلاع', 'قائمة الاعتماد',
  'المالية وحسابات الموكلين', 'المصروفات الميدانية', 'المفكرة وملاحظات القضايا',
  'الإعلانات والتنفيذ والخبراء', 'تتبع إعارة المستندات والتوكيلات', 'الذكاء الصناعي القضائي المتطور',
  'المتصفح الحكومي والنيابة', 'مفاتيح الإجراءات والموسوعة', 'إعدادات المستخدم والواجهة',
  'المستخدمون والمزامنة', 'النسخ الاحتياطي',
];

const clickText = (page, text) => page.evaluate((label) => {
  const nodes = Array.from(document.querySelectorAll('button, a, div, span'));
  const hit = nodes.find((n) => (n.textContent || '').trim() === label && n.getBoundingClientRect().width > 0);
  if (!hit) return false;
  hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  return true;
}, text);

const collectControls = (page) => page.evaluate(() => {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  };
  const names = Array.from(document.querySelectorAll('button, [role=button], a'))
    .filter(visible)
    .map((el) => ((el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim()))
    .filter((t) => t && t.length <= 40);
  return Array.from(new Set(names));
});

// توكن موقّع لكل دور: من غير توكن البرنامج بيفتح شاشة «دخول الأجهزة».
const storeNow = JSON.parse(fs.readFileSync(path.join(dir, '.office_sync_db.json'), 'utf8'));
const tokenKey = String(storeNow.deviceTokenKey || '');
const channelOfRole = { general_manager: 1, branch_manager: 2, assistant_lawyer: 3 };
const mintToken = (r) => {
  const payload = { v: 1, d: r.deviceId, u: r.uid, r: r.role, b: 'main', c: channelOfRole[r.role] || 3, iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', tokenKey).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
};
for (const r of roles) r.token = mintToken(r);

console.log('TOKEN_KEY_PRESENT=' + Boolean(tokenKey));

const browser = await chromium.launch();
const matrix = [];
for (const r of roles) {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1000 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
  await ctx.addInitScript(({ r, base, localOnly }) => {
    if (!localOnly) {
      localStorage.setItem('legalai_hub_url', base);
      localStorage.setItem('legalai_device_id', r.deviceId);
      localStorage.setItem('legalai_device_token', r.token);
    }
  }, { r, base, localOnly: TEST_ROLE_MODE });
  const page = await ctx.newPage();
  page.on('response', (res) => { const u = res.url(); if (u.includes('/api/')) console.log(`NET ${r.role} ${res.status()} ${u.replace(base, '')}`); });
  const url = TEST_ROLE_MODE ? `${base}/?test_role=${r.role}` : `${base}/`;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 40; i += 1) {
    const txt = await page.evaluate(() => document.body.innerText);
    if (txt.includes('الرئيسية') && !txt.includes('بنجهّز مكتبك')) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(2500);
  const seenRole = await page.evaluate(() => document.body.innerText.slice(0, 160));
  console.log(`ROLE ${r.role} LOADED ${JSON.stringify(seenRole.replace(/\s+/g, ' '))}`);
  const navVisible = await collectControls(page);
  for (const screen of SCREENS) {
    const opened = await clickText(page, screen);
    await page.waitForTimeout(900);
    const controls = opened ? await collectControls(page) : [];
    // النوافذ: الأزرار المهمة للصلاحيات (إضافة/تعديل/حذف) جوه الديالوج، مش في الشريط.
    let modalControls = [];
    let modalOpened = false;
    if (opened) {
      modalOpened = await page.evaluate(() => {
        const visible = (el) => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden'; };
        const pattern = /^(إضافة|إضافة جديد|جديد|إضافة قضية|إضافة موكل|إضافة عميل|إضافة جلسة)/;
        const btn = Array.from(document.querySelectorAll('button')).find((b) => visible(b) && pattern.test((b.textContent || '').trim()));
        if (!btn) return false;
        btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return true;
      });
      if (modalOpened) {
        await page.waitForTimeout(900);
        modalControls = await page.evaluate(() => {
          const candidates = Array.from(document.querySelectorAll('[role=dialog], [data-modal], .fixed.inset-0'));
          const dialog = candidates.filter((el) => { const r = el.getBoundingClientRect(); return r.width > 200 && r.height > 200; }).pop();
          if (!dialog) return [];
          const visible = (el) => { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); return r.width > 0 && r.height > 0 && st.visibility !== 'hidden'; };
          const names = Array.from(dialog.querySelectorAll('button, [role=button], a'))
            .filter(visible)
            .map((el) => ((el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim()))
            .filter((t) => t && t.length <= 40);
          return Array.from(new Set(names));
        });
        // إغلاق النافذة: زر إلغاء/إغلاق جواها، وبعده Escape، وبعده التأكد إنها قفلت.
        await page.evaluate(() => {
          const dialog = Array.from(document.querySelectorAll('[role=dialog], [data-modal], .fixed.inset-0'))
            .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 200 && r.height > 200; }).pop();
          if (!dialog) return;
          const close = Array.from(dialog.querySelectorAll('button')).find((b) => /^(إلغاء|إغلاق|×|✕)/.test((b.textContent || '').trim()));
          if (close) close.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        });
        await page.waitForTimeout(400);
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(500);
      }
    }
    matrix.push({ role: r.role, roleName: r.name, screen, navVisible: opened, controls, modalOpened, modalControls });
    console.log(`CELL ${r.role} | ${screen} | nav=${opened} controls=${controls.length} modal=${modalOpened} modalControls=${modalControls.length} | ${modalControls.slice(0, 8).join(' / ') || controls.slice(0, 8).join(' / ')}`);
  }
  await ctx.close();
}
await browser.close(); child.kill('SIGKILL');

// جدول Markdown
const lines = ['# جدول الأدوار × الشاشات × الأزرار', '', `وقت التشغيل: ${new Date().toLocaleString('ar-EG')}`, ''];
for (const r of roles) {
  lines.push(`## ${r.name} (${r.role})`, '', '| الشاشة | الشاشة ظاهرة؟ | عدد الأزرار | الأزرار |', '| --- | --- | --- | --- |');
  for (const cell of matrix.filter((m) => m.role === r.role)) {
    lines.push(`| ${cell.screen} | ${cell.navVisible ? 'نعم' : 'لأ'} | ${cell.controls.length} | ${cell.controls.join(' · ') || '—'} |`);
  }
  lines.push('');
}
fs.writeFileSync('/downloads/role-control-matrix.md', lines.join('\n'));
fs.writeFileSync('/tmp/matrix.json', JSON.stringify(matrix, null, 2));
console.log('MATRIX_ROWS=' + matrix.length);
console.log('ROLE_CONTROL_MATRIX_OK');
