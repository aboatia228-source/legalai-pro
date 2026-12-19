/**
 * جهاز عميل والمكتب مش واصل: البرنامج لازم يفتح ببياناته المحلية.
 * القاعدة: كل جهاز بيسجّل لوحده ويزامن بعدين. الاختبار بيحاول يفتح
 * البرنامج في تلات حالات وبيقيس هل وصل لشاشة شغالة ولا وقف على التحضير.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/offline-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4707;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ } await sleep(250); }
let secret = ''; for (let i = 0; i < 40; i += 1) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }

const browser = await chromium.launch();
const cases = [
  { key: 'cached_profile_gm', profile: { uid: 'u_cached', role: 'general_manager', branchId: 'main', displayName: 'مدير مخزّن' } },
  { key: 'cached_profile_lawyer', profile: { uid: 'u_cached_law', role: 'assistant_lawyer', branchId: 'main', displayName: 'محامي مخزّن' } },
  { key: 'no_profile', profile: null },
];

const results = [];
for (const c of cases) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
  await ctx.addInitScript(({ c }) => {
    // مكتب مش واصل: عنوان مستحيل الوصول.
    localStorage.setItem('legalai_hub_url', 'http://127.0.0.1:59999');
    localStorage.setItem('legalai_device_id', 'dev_offline');
    localStorage.setItem('legalai_device_token', 'lai1.offline.token');
    if (c.profile) localStorage.setItem('app_role_profile_cache', JSON.stringify({ uid: c.profile.uid, profile: c.profile }));
    localStorage.setItem('pro_clients', JSON.stringify([{ id: 'c_off', name: 'موكل أوفلاين', phone: '0100', status: 'active' }]));
    localStorage.setItem('pro_cases', JSON.stringify([{ id: 'k_off', no: '9001', client: 'موكل أوفلاين', court: 'محكمة أسيوط', status: 'متداولة' }]));
  }, { c });
  const page = await ctx.newPage();
  const started = Date.now();
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  let reachedShell = false;
  let text = '';
  for (let i = 0; i < 30; i += 1) {
    text = await page.evaluate(() => document.body.innerText);
    if (text.includes('الرئيسية') && !text.includes('بنجهّز مكتبك')) { reachedShell = true; break; }
    await page.waitForTimeout(500);
  }
  const elapsed = Date.now() - started;
  // هل البيانات المحلية ظاهرة فعلاً؟ مش بس الشل فتح.
  let localDataVisible = false;
  if (reachedShell) {
    await page.evaluate(() => {
      const nodes = Array.from(document.querySelectorAll('button, a, div, span'));
      const hit = nodes.find((n) => (n.textContent || '').trim() === 'الموكلون والملفات الشاملة' && n.getBoundingClientRect().width > 0);
      if (hit) hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await page.waitForTimeout(2000);
    const afterClick = await page.evaluate(() => document.body.innerText);
    localDataVisible = afterClick.includes('موكل أوفلاين');
  }
  const banner = await page.locator('[data-offline-local-mode]').first();
  const bannerVisible = await banner.count();
  const bannerText = bannerVisible ? (await banner.innerText()).replace(/\s+/g, ' ') : '';
  console.log(`CASE=${c.key} REACHED_SHELL=${reachedShell} LOCAL_DATA=${localDataVisible} OFFLINE_BANNER=${bannerVisible} MS=${elapsed}`);
  console.log(`BANNER_TEXT=${bannerText.slice(0, 220)}`);
  results.push({ key: c.key, reachedShell, localDataVisible, bannerVisible });
  await page.screenshot({ path: `/downloads/offline-boot-${c.key}.png` });
  await ctx.close();
}
await browser.close(); child.kill('SIGKILL');

// القاعدة: جهاز عليه بروفايل بيفتح محلياً ويقولها؛ الجهاز الجديد بيروح للربط.
const profiled = results.filter((r) => r.key !== 'no_profile');
const fresh = results.find((r) => r.key === 'no_profile');
const ok = profiled.length === 2
  && profiled.every((r) => r.reachedShell && r.localDataVisible && r.bannerVisible === 1)
  && Boolean(fresh) && fresh.reachedShell === false && fresh.bannerVisible === 0;
console.log(ok ? 'OFFLINE_CLIENT_BOOT_OK' : 'OFFLINE_CLIENT_BOOT_FAILED');
process.exit(ok ? 0 : 1);
