/**
 * قاعدة «مفيش بديل ساكت»: لو قراءة التفضيل فشلت، البرنامج ما بيكتبش القيمة
 * الافتراضية فوق القيمة اللي ممكن تكون موجودة. الاختبار بيكسر getItem عمدًا
 * ويشوف: (١) مفيش كتابة على مفتاح اللوحة، (٢) الشاشة بتفتح عادي.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { officeRoot, makeSeed, sleep } from '../uitest/harness.mjs';

const run = async () => {
  const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
  const dir = `/tmp/fail-${Date.now()}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
  const PORT = 4681;
  const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ } await sleep(250); }
  let secret = '';
  for (let i = 0; i < 40; i += 1) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    const writes = (window.__writes = []);
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'app_system_palette' || k === 'app_active_theme') writes.push(k);
      return setItem.call(this, k, v);
    };
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k) {
      // قراءة التفضيلات بتفشل — زي تخزين مقفول أو محظور.
      if (k === 'app_system_palette' || k === 'app_active_theme') throw new Error('storage blocked');
      return getItem.call(this, k);
    };
  });
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  const out = await page.evaluate(() => ({
    writes: window.__writes || [],
    cls: document.documentElement.className,
    body: (document.body.innerText || '').slice(0, 60),
  }));
  const noWrites = out.writes.length === 0;
  const rendered = out.cls.includes('theme-') && out.body.length > 10;
  console.log(`WRITES=${JSON.stringify(out.writes)} CLASS=${out.cls} RENDERED=${rendered}`);
  const ok = noWrites && rendered;
  console.log(ok ? 'STORAGE_FAILURE_NO_SILENT_SUBSTITUTE_OK' : 'STORAGE_FAILURE_NO_SILENT_SUBSTITUTE_FAILED');
  await browser.close();
  child.kill('SIGKILL');
  process.exit(ok ? 0 : 1);
};

run().catch((e) => { console.log('STORAGE_FAILURE_ERROR ' + String(e)); process.exit(1); });
