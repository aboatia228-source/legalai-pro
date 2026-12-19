/** جهاز بعرض سطح المكتب: إيه الشاشات اللي بتظهر لكل دور؟ */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep, officeSecretHeader } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({
  role: 'general_manager',
  extraUsers: [
    { uid: 'u_bm', email: 'bm@office.example', username: 'bm', displayName: 'مدير الفرع', role: 'branch_manager', branchId: 'main', disabled: false, deviceIds: [] },
    { uid: 'u_law', email: 'law@office.example', username: 'law', displayName: 'المحامي المساعد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
  ],
  clients: [{ id: 'c1', name: 'موكل', client_name: 'موكل', branchId: 'main', updatedAt: Date.now(), updated_at: new Date().toISOString(), version: 1 }],
});
const dir = `/tmp/desktoprole-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4831;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
const lanIp = (() => { for (const l of Object.values(os.networkInterfaces())) for (const i of l || []) if (!i.internal && i.family === 'IPv4') return i.address; return '127.0.0.1'; })();
const lan = `http://${lanIp}:${PORT}`;
for (let i = 0; i < 140; i += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch {} await sleep(250); }
let secret = '';
for (let i = 0; i < 60; i += 1) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
const hdr = secret ? { 'x-legalai-office-ui': secret } : {};
const out = {};
const browser = await chromium.launch();
for (const [role, uid] of [['branch_manager', 'u_bm'], ['assistant_lawyer', 'u_law']]) {
  const code = (await (await fetch(`${base}/api/access/pairing-token`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...hdr }, body: JSON.stringify({ uid }) })).json())?.pairing?.code;
  const deviceId = `pc_${role}`;
  const token = (await (await fetch(`${lan}/api/access/pair-device`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': deviceId, ...hdr }, body: JSON.stringify({ deviceId, code, deviceName: `كمبيوتر ${role}` }) })).json())?.deviceToken || '';
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.addInitScript(({ deviceId, token }) => {
    localStorage.setItem('legalai_device_id', deviceId);
    localStorage.setItem('legalai_device_token', token);
    localStorage.setItem('legalai_auth_token', token);
  }, { deviceId, token });
  const page = await ctx.newPage();
  await page.goto(`${lan}/`, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 60; i += 1) { if (await page.evaluate(() => document.body.innerText.length > 200)) break; await page.waitForTimeout(250); }
  await page.waitForTimeout(2500);
  out[role] = await page.evaluate(() => Array.from(document.querySelectorAll('aside button, nav button'))
    .map((b) => (b.textContent || '').trim()).filter((t) => t.length > 2));
  await page.screenshot({ path: `/downloads/desktop-${role}.png` });
  await ctx.close();
}
await browser.close();
child.kill('SIGKILL');
console.log(JSON.stringify(out, null, 1));
