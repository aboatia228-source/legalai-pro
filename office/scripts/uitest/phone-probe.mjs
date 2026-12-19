import { chromium } from 'playwright';
import { startOffice, sleep } from './harness.mjs';

const extraUsers = [{ uid: 'u_as', email: 'as@office.example', displayName: 'محامي مساعد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }];
const office = await startOffice({ role: 'general_manager', port: 3141, extraUsers });
const code = await fetch(`${office.base}/api/access/pairing-token`, { method: 'POST', headers: { 'x-legalai-device-id': 'pc_local', 'content-type': 'application/json' }, body: JSON.stringify({ uid: 'u_as' }) }).then((r) => r.json());
const pair = await fetch(`${office.lanBase}/api/access/pair-device`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceId: 'dev_phone', code: code?.pairing?.code, deviceName: 'تليفون' }) }).then((r) => r.json());
console.log('pair role:', pair?.profile?.role, 'token?', Boolean(pair?.deviceToken));
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.addInitScript(({ base, token }) => {
  localStorage.setItem('legalai_hub_url', base);
  localStorage.setItem('legalai_device_id', 'dev_phone');
  localStorage.setItem('legalai_device_token', token);
  localStorage.setItem('legalai_device_role', 'assistant_lawyer');
}, { base: office.base, token: pair.deviceToken });
const page = await ctx.newPage();
await page.goto(`${office.base}/?demo=1&phone=1`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(4500);
const seen = await page.evaluate(async () => {
  const r = await fetch('/api/access/whoami', { headers: { authorization: `Bearer ${localStorage.getItem('legalai_device_token') || ''}`, 'x-legalai-device-id': 'dev_phone' } });
  const j = await r.json();
  return { role: j?.role, modules: (j?.modules || []).length, source: j?.source };
});
console.log('whoami as device:', JSON.stringify(seen));
const text = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
console.log('finance in menu?', text.includes('المالية وحسابات الموكلين'));
console.log('sample:', text.slice(0, 260));
await page.screenshot({ path: '/downloads/ui-phone-assistant.png' });
await browser.close(); office.child.kill('SIGKILL'); process.exit();
