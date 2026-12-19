import { startOffice, makeSeed, officeSecretHeader, openApp } from './harness.mjs';
const role = process.argv[2] || 'branch_manager';
const seedClients = [{ id: 'c1', name: 'موكل مكتب 1', client_name: 'موكل مكتب 1', phone: '01000000000', branchId: 'main', updatedAt: Date.now(), updated_at: new Date().toISOString(), created_at: new Date().toISOString(), version: 1 }];
const office = await startOffice({ role: 'general_manager', port: 4761, extraUsers: [{ uid: `u_${role}`, email: `${role}@office.example`, username: `phone_${role}`, displayName: `حساب ${role}`, role, branchId: 'main', disabled: false, deviceIds: [] }], clients: seedClients });
const pr = await fetch(office.base + '/api/access/pairing-token', { method: 'POST', headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) }, body: JSON.stringify({ role, username: `phone_${role}`, displayName: `حساب ${role}` }) });
const code = (await pr.json().catch(() => ({})))?.pairing?.code;
const deviceId = `phone_${role}`;
const dr = await fetch(office.lanBase + '/api/access/pair-device', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': deviceId, ...officeSecretHeader(office) }, body: JSON.stringify({ deviceId, code }) });
const token = (await dr.json().catch(() => ({})))?.deviceToken || '';
const { browser, page } = await openApp(office.lanBase + '/', { viewport: { width: 390, height: 844 }, identity: { deviceId, token }, officeHeader: false });
await page.getByText('الموكلون', { exact: true }).first().click({ timeout: 10000 }).catch(() => {});
await page.waitForTimeout(2000);
const found = await page.evaluate(() => Array.from(document.querySelectorAll('button, a, span, div'))
  .filter((n) => n.children.length === 0 && (n.textContent || '').includes('إضافة موكل') && n.getClientRects().length > 0)
  .map((n) => ({ tag: n.tagName, text: (n.textContent || '').trim().slice(0, 50), parent: (n.parentElement?.outerHTML || '').slice(0, 220) })));
const profile = await page.evaluate(() => ({ cache: localStorage.getItem('legalai_profile_cache'), dev: localStorage.getItem('legalai_device_id') }));
console.log(JSON.stringify({ role, found, profile: { dev: profile.dev, hasCache: Boolean(profile.cache) } }, null, 1));
await page.screenshot({ path: `/downloads/probe-phone-${role}.png` });
await browser.close();
office.child.kill('SIGKILL');
