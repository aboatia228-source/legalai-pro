/**
 * مفيش هجرة مفاتيح قديمة: البرنامج ما بيقراش المفتاح بالبادئة القديمة
 * (legalai-main::) وما بينسخش للمفتاح المجرّد. ولا بيمسح القديم —
 * إحنا ما بنمسحش حاجة تخص المستخدم، بس ما بنقراهاش.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { officeRoot, makeSeed, sleep } from '../uitest/harness.mjs';

const run = async () => {
  const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
  const dir = `/tmp/mig-${Date.now()}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
  const PORT = 4671;
  const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ } await sleep(250); }
  let secret = '';
  for (let i = 0; i < 40; i += 1) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    // مفتاح قديم بالبادئة بس، والمفتاح المجرّد مش موجود.
    localStorage.setItem('legalai-main::app_system_palette', 'legacy-only-palette');
    localStorage.setItem('legalai-main::app_active_theme', 'light');
  });
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4500);
  const seen = await page.evaluate(() => ({
    cls: document.documentElement.className,
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent-primary').trim(),
    plain: localStorage.getItem('app_system_palette'),
    legacy: localStorage.getItem('legalai-main::app_system_palette'),
  }));
  // المطلوب: المفتاح المجرّد ما اتكتبش (مفيش هجرة)، والقديم زي ما هو (مفيش مسح).
  const ok = seen.plain !== 'legacy-only-palette' && seen.legacy === 'legacy-only-palette';
  console.log(`cls=${seen.cls} accent=${seen.accent} plain=${seen.plain} legacy=${seen.legacy}`);
  console.log(ok ? 'STORAGE_NO_LEGACY_KEYS_OK' : 'STORAGE_NO_LEGACY_KEYS_FAILED');
  await browser.close();
  child.kill('SIGKILL');
  process.exit(ok ? 0 : 1);
};

run().catch((e) => { console.log('STORAGE_MIGRATION_ERROR ' + String(e)); process.exit(1); });
