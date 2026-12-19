import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';
const seed = makeSeed({ role: 'branch_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/probeadd-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4711;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production', LEGALAI_TEST_ROLE_ENTRY_V1: '1' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch {} await sleep(250); }
let secret=''; for (let i=0;i<40;i++){const f=path.join(dir,'.office_ui_secret'); if(fs.existsSync(f)){secret=fs.readFileSync(f,'utf8').trim();break;} await sleep(250);}
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 420, height: 900 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
await ctx.addInitScript(() => localStorage.setItem('legalai_test_role', 'branch_manager'));
const page = await ctx.newPage();
await page.goto(`${base}/?test_role=branch_manager&role=branch_manager`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(4000);
await page.getByText('الموكلون', { exact: true }).first().click({ timeout: 10000 }).catch(() => {});
await page.waitForTimeout(2000);
const hits = await page.evaluate(() => Array.from(document.querySelectorAll('*')).filter((n) => n.children.length === 0 && (n.textContent || '').includes('إضافة موكل') && n.getClientRects().length).map((n) => `${n.tagName}: ${(n.textContent||'').trim().slice(0,60)}`));
console.log(JSON.stringify(hits, null, 1));
await page.screenshot({ path: '/downloads/probe-addbtn-branch.png' });
await b.close(); child.kill('SIGKILL');
