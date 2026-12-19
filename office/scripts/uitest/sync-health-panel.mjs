/**
 * لوحة حالة الأجهزة والمزامنة: النقطة الحمراء بتظهر لما فيه فحص فشل فعلاً بس،
 * وجنبها وقت الفحص وسببه بلغة بسيطة. الاختبار بيلعب على حالتين: فشل ونجاح،
 * وبيتأكد إن الحالتين مختلفتين، وبيصوّر حالة العطل.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
// جهازين على المكتب: واحد ظهر قريب وواحد آخر ظهوره قديم — ده اللي بيخلي
// النقطة الحمراء معناها حاجة (فحص فاشل أو انقطاع)، مش زينة.
seed.devices = {
  'legalai_master_office_dev_fresh': { officeId: 'legalai_master_office', deviceId: 'dev_fresh', deviceName: 'كمبيوتر الاستقبال', platform: 'windows', appVersion: '1.2.55', lastSeen: new Date(Date.now() - 60 * 1000).toISOString(), revoked: false },
  'legalai_master_office_dev_stale': { officeId: 'legalai_master_office', deviceId: 'dev_stale', deviceName: 'تابلت المحامي', platform: 'android', appVersion: '1.2.54', lastSeen: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(), revoked: false },
};
const dir = `/tmp/synchealth-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
// الأجهزة بتتقرا من مخزن المكتب المحلي (ملف تاني)، مش من مخزن المزامنة.
fs.writeFileSync(path.join(dir, 'local_offices_store.json'), JSON.stringify({
  offices: {},
  profiles: {},
  devices: seed.devices,
}, null, 2));
const PORT = 4697;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ } await sleep(250); }
let secret = ''; for (let i = 0; i < 40; i += 1) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }

const browser = await chromium.launch();
const openPanel = async (reach, diag, hubUrl = '') => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
  await ctx.addInitScript(({ reach, diag, hubUrl }) => {
    if (hubUrl) localStorage.setItem('legalai_hub_url', hubUrl);
    localStorage.setItem('legalai_hub_reachability', JSON.stringify(reach));
    localStorage.setItem('legalai_sync_diagnostic', JSON.stringify(diag));
  }, { reach, diag, hubUrl });
  const page = await ctx.newPage();
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 24; i += 1) {
    if (await page.evaluate(() => document.body.innerText.includes('المستخدمون والمزامنة'))) break;
    await page.waitForTimeout(500);
  }
  const clickByText = async (label) => page.evaluate((text) => {
    const nodes = Array.from(document.querySelectorAll('button, a, div, span'));
    const hit = nodes.find((n) => (n.textContent || '').trim() === text && n.getBoundingClientRect().width > 0);
    if (!hit) return false;
    hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    return true;
  }, label);
  console.log('NAV_CLICK=' + await clickByText('المستخدمون والمزامنة'));
  await page.waitForTimeout(2000);
  console.log('SYNC_TAB_CLICK=' + await clickByText('الربط والمزامنة'));
  await page.waitForTimeout(2000);
  return { ctx, page };
};

const minutesAgo = (m) => new Date(Date.now() - m * 60000).toISOString();
const failing = {
  reach: { at: minutesAgo(7), hubUrl: 'http://100.64.0.9:3000', ok: false, reason: 'المكتب مش بيرد على الشبكة', detail: 'timeout', status: 0, ms: 8000 },
  diag: { at: minutesAgo(3), url: 'http://100.64.0.9:3000/api/sync', kind: 'delta', status: 503, bytes: 0, ms: 1240, aborted: false, error: 'STORE_NOT_LOADED', hubVersion: '', hubApiVersion: '', financeStatus: { included: false, reason: '', role: '' }, hubStartedAt: '', collections: {}, short: [], fullPullTriggered: false, finance: null, applyTrace: {}, reachability: null, role: 'general_manager' },
};
const healthy = {
  reach: { at: minutesAgo(1), hubUrl: 'http://100.64.0.9:3000', ok: true, reason: '', detail: '', status: 200, ms: 240 },
  diag: { ...failing.diag, at: minutesAgo(1), status: 200, ms: 310, error: '' },
};

const bad = await openPanel(failing.reach, failing.diag);
const badDot = await bad.page.locator('[data-sync-fault-dot]').count();
const badReport = await bad.page.locator('[data-sync-fault-report]').count();
const badText = badReport ? (await bad.page.locator('[data-sync-fault-report]').innerText()).replace(/\s+/g, ' ') : '';
console.log('PANEL_COUNT=' + await bad.page.locator('[data-sync-health-panel="1"]').count());
console.log('BODY=' + (await bad.page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 400));
await bad.page.screenshot({ path: '/downloads/sync-health-debug.png' });
console.log('FAULT_DOT=' + badDot);
console.log('FAULT_REPORT=' + badReport);
console.log('FAULT_TEXT=' + badText.slice(0, 220));
const msText = await bad.page.locator('[data-sync-health-reach-ms]').innerText().catch(() => '');
console.log('LATENCY_SHOWN=' + msText);
const deviceRows = await bad.page.locator('[data-sync-device-row]').count();
const deviceStates = await bad.page.locator('[data-sync-device-state]').evaluateAll((els) => els.map((e) => e.getAttribute('data-sync-device-state')));
console.log('DEVICE_ROWS=' + deviceRows);
console.log('DEVICE_STATES=' + JSON.stringify(deviceStates));
if (badReport) {
  const box = await bad.page.locator('[data-sync-health-panel="1"]').boundingBox();
  if (box) await bad.page.screenshot({ path: '/downloads/sync-health-fault.png', clip: { x: Math.max(0, box.x - 6), y: Math.max(0, box.y - 6), width: Math.min(1200, box.width + 12), height: box.height + 12 } });
}
await bad.ctx.close();

const good = await openPanel(healthy.reach, healthy.diag, base);
const goodDot = await good.page.locator('[data-sync-fault-dot]').count();
const goodOk = await good.page.locator('[data-sync-ok]').count();
console.log('HEALTHY_FAULT_DOT=' + goodDot);
console.log('HEALTHY_OK_BADGE=' + goodOk);
await good.ctx.close();

const ok = badDot === 1 && badReport === 1 && badText.includes('فشل')
  && msText.includes('مفيش رد')
  && deviceRows === 2 && deviceStates.includes('stale') && deviceStates.includes('fresh')
  && goodDot === 0 && goodOk === 1;
console.log(ok ? 'SYNC_HEALTH_PANEL_OK' : 'SYNC_HEALTH_PANEL_FAILED');
await browser.close(); child.kill('SIGKILL');
process.exit(ok ? 0 : 1);
