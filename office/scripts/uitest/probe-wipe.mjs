import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/wp-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4661;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch {} await sleep(250); }
let secret = ''; for (let i = 0; i < 40; i++) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => {
  const log = (window.__removals = []);
  const wrap = (obj, name) => {
    const orig = obj[name];
    if (!orig) return;
    obj[name] = function (...args) {
      try { log.push({ op: name, key: String(args[0] ?? ''), stack: (new Error().stack || '').split('\n').slice(1, 6).join(' | ') }); } catch {}
      return orig.apply(this, args);
    };
  };
  wrap(Storage.prototype, 'removeItem');
  wrap(Storage.prototype, 'clear');
  wrap(Storage.prototype, 'setItem');
  localStorage.setItem('app_system_palette', 'rgold');
  localStorage.setItem('legalai_pending_rows', JSON.stringify(['x1']));
});
await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(6000);
const out = await page.evaluate(() => ({
  removals: window.__removals || [],
  palette: localStorage.getItem('app_system_palette'),
  pending: localStorage.getItem('legalai_pending_rows'),
  cls: document.documentElement.className,
}));
console.log('PALETTE_AFTER=' + out.palette + ' PENDING_AFTER=' + out.pending + ' CLASS=' + out.cls);
const interesting = out.removals.filter((r) => /app_system_palette|legalai_pending_rows|app_|pro_|legalai_/.test(r.key) || r.op === 'clear');
console.log('REMOVALS_TOTAL=' + out.removals.length + ' INTERESTING=' + interesting.length);
for (const r of interesting.slice(0, 8)) console.log('OP ' + r.op + ' key=' + r.key + ' :: ' + r.stack.slice(0, 260));
const sets = out.removals.filter((r) => r.op === 'setItem' && /app_system_palette/.test(r.key));
for (const r of sets.slice(0, 4)) console.log('SET key=' + r.key + ' :: ' + r.stack.slice(0, 200));
await browser.close(); child.kill('SIGKILL');
