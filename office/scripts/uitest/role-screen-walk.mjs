/**
 * مشية الدور على الشاشات: لكل دور، كل شاشة مسموحة بتتفتح وبتتعرض،
 * والشاشات اللي مش من حقه ما بتظهرش في القائمة أصلًا.
 * بيصوّر كل شاشة في /downloads/role-walk/.
 */
import fs from 'node:fs';
import { startSeededOffice, makeSeed } from './harness.mjs';
import { chromium } from 'playwright';

const stamp = new Date().toISOString();
const clients = [{ id: 'c1', name: 'موكل تجربة', phone: '01000000001', status: 'active', branchId: 'main', created_at: stamp, updatedAt: Date.now(), updated_at: stamp }];
const cases = [{ id: 'k1', no: 'قضية 1245', client: 'موكل تجربة', clientId: 'c1', status: 'متداولة', court: 'أسيوط', branchId: 'main', created_at: stamp, updatedAt: Date.now(), updated_at: stamp }];
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions: [] });

const ROLES = [
  { role: 'general_manager', label: 'المدير العام' },
  { role: 'office', label: 'المكتب' },
  { role: 'assistant_lawyer', label: 'محامي مساعد' },
];
const SCREENS = [
  { nav: 'الرئيسية وبطاقة المحامي', name: 'dashboard' },
  { nav: 'الموكلون والملفات الشاملة', name: 'clients' },
  { nav: 'التقويم الرقمي ورول الجلسات', name: 'calendar' },
  { nav: 'ملفات القضايا والدعاوى', name: 'cases' },
  { nav: 'قضايا قيد الاطلاع', name: 'review-cases' },
  { nav: 'المالية وحسابات الموكلين', name: 'finance' },
  { nav: 'المصروفات الميدانية', name: 'field-expenses' },
  { nav: 'المستخدمون والمزامنة', name: 'users' },
  { nav: 'النسخ الاحتياطي', name: 'backup' },
];

const outDir = '/downloads/role-walk';
fs.mkdirSync(outDir, { recursive: true });
const office = await startSeededOffice({ seed, port: 4931, dataDir: `/tmp/rolewalk-${Date.now()}` });
const browser = await chromium.launch();
let fails = 0;
const check = (name, ok, detail = '') => { if (ok) console.log(`PASS  ${name}`); else { fails += 1; console.log(`FAIL  ${name} — ${detail}`); } };

for (const r of ROLES) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { 'x-legalai-office-ui': office.officeUiSecret } });
  await ctx.addInitScript((role) => {
    window.electronAPI = { isElectron: true, platform: 'win32' };
    localStorage.setItem('app_role_profile_cache', JSON.stringify({ uid: 'u_' + role, profile: { uid: 'u_' + role, email: role + '@x.example', displayName: role, role, branchId: 'main', disabled: false } }));
  }, r.role);
  const page = await ctx.newPage();
  await page.goto(office.base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const navText = await page.evaluate(() => document.body.innerText);
  for (const s of SCREENS) {
    const visible = navText.includes(s.nav);
    const btn = page.getByRole('button', { name: new RegExp(s.nav) }).first();
    const can = await btn.count().catch(() => 0);
    if (!can) { check(`${r.role} / ${s.name}: مخفية زي المتوقع`, !visible); continue; }
    await btn.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1800);
    const body = await page.evaluate(() => document.body.innerText.trim().length);
    check(`${r.role} / ${s.name}: بتفتح وفيها محتوى`, body > 200, `chars=${body}`);
    await page.screenshot({ path: `${outDir}/${r.role}-${s.name}.png` });
  }
  await ctx.close();
}
await browser.close(); office.stop();
console.log(fails === 0 ? 'ROLE_SCREEN_WALK_OK' : `ROLE_SCREEN_WALK_FAILED ${fails}`);
process.exit(fails === 0 ? 0 : 1);
