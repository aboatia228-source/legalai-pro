/**
 * لقطات شاشة لكل دور، على نفس المخزن اللي اتعملت عليه المصفوفة:
 * المحامي ومدير الفرع من متصفح بحجم تليفون بهوية جهازهم الموقّعة (من غير سر
 * المكتب)، والمكتب من متصفح بحجم المكتب بهوية المكتب.
 * اللقطات بتتحفظ في /downloads.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, openApp, sleep, openScreen } from './harness.mjs';

const lanIp = Object.values(os.networkInterfaces())
  .flat()
  .find(i => i && i.family === 'IPv4' && !i.internal)?.address || '';

const clients = [
  { id: 'c_cap1', name: 'موكل لقطة 90001', phone: '01000009001', status: 'active', branchId: 'main' },
  { id: 'c_cap2', name: 'موكل لقطة 90002', phone: '01000009002', status: 'active', branchId: 'main' },
];
const cases = [{ id: 'k_cap', no: 'قضية لقطة 90003', client: 'موكل لقطة 90001', court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }];
const devices = [
  { deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', isActive: true, status: 'active' },
  { deviceId: 'ph_branch', uid: 'u_bm', role: 'branch_manager', branchId: 'main', lawyerId: 'u_bm', lawyerName: 'مدير الفرع', deviceName: 'تليفون مدير الفرع', isActive: true, status: 'active' },
  { deviceId: 'ph_lawyer', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي مساعد', deviceName: 'تليفون محامي', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_bm', username: 'bm', displayName: 'مدير الفرع', role: 'branch_manager', branchId: 'main', isActive: true },
  { uid: 'u_law', username: 'law', displayName: 'محامي مساعد', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];

const channelOfRole = { general_manager: 1, branch_manager: 2, assistant_lawyer: 3 };
function mintToken(store, device) {
  const payload = { v: 1, d: device.deviceId, u: device.uid, r: device.role, b: device.branchId, c: channelOfRole[device.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', String(store.deviceTokenKey || '')).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
}

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', clients, cases, devices, extraUsers });
seed.deviceTokenKey = TOKEN_KEY;
const tokens = Object.fromEntries(devices.map(d => [d.deviceId, mintToken(seed, d)]));
seed.lawyerDevices = seed.lawyerDevices.map(d => ({ ...d, authToken: tokens[d.deviceId] || d.authToken }));

const dir = `/tmp/capOffice-${Date.now()}`;
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4491;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const lanBase = lanIp ? `http://${lanIp}:${PORT}` : `http://127.0.0.1:${PORT}`;
const loopBase = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) {
  try { const r = await fetch(loopBase + '/api/health'); if (r.ok) break; } catch {}
  await sleep(250);
}
let officeSecret = '';
for (let i = 0; i < 40; i++) {
  const f = path.join(dir, '.office_ui_secret');
  if (fs.existsSync(f)) { officeSecret = fs.readFileSync(f, 'utf8').trim(); break; }
  await sleep(250);
}
process.env.__LEGALAI_UI_SECRET = officeSecret;

async function shoot(label, base, opts, screenName) {
  const app = await openApp(base, opts);
  try {
    if (screenName) {
      // على التليفون القائمة شريط سفلي: بنضغط آخر عنصر ظاهر بالنص ده.
      try {
        const tab = app.page.getByText(screenName, { exact: false }).last();
        await tab.click({ timeout: 8000 });
      } catch (e) {
        try { await openScreen(app.page, screenName); } catch (e2) { console.log(`NAV ${label}: ${e && e.message}`); }
      }
    }
    await app.page.waitForTimeout(2500);
    const file = `/downloads/perm-${label}.png`;
    await app.page.screenshot({ path: file });
    const text = (await app.page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
    console.log(`SHOT ${label} -> ${file} | add_client_visible=${/إضافة موكل|موكل جديد|إضافة عميل/.test(text)} | text=${text.slice(0, 120)}`);
  } finally {
    await app.browser.close().catch(() => {});
  }
}

try {
  await shoot('lawyer-clients', lanBase, { viewport: { width: 390, height: 844 }, identity: { deviceId: 'ph_lawyer', token: tokens.ph_lawyer }, officeHeader: false }, 'الموكلون');
  await shoot('branch-clients', lanBase, { viewport: { width: 390, height: 844 }, identity: { deviceId: 'ph_branch', token: tokens.ph_branch }, officeHeader: false }, 'الموكلون');
  await shoot('office-clients', loopBase, { viewport: { width: 1024, height: 768 } }, 'الموكلون');
} finally {
  try { child.kill('SIGKILL'); } catch {}
}
console.log('ROLE_CAPTURES_DONE');
