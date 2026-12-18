import assert from 'node:assert/strict';
import { startOffice, openApp, officeSecretHeader } from './harness.mjs';

const roles = ['assistant_lawyer', 'branch_manager', 'general_manager'];
const users = roles.map((role, i) => ({ uid: `u_role_${i}`, username: `role${i}`, email: `role${i}@example.test`, displayName: `محامي الاختبار ${i + 1}`, role, branchId: 'main', disabled: false, deviceIds: [] }));
const office = await startOffice({ role: 'general_manager', port: 4468, extraUsers: users });
let browser;
try {
  const call = async (route, init = {}) => {
    const r = await fetch(office.base + route, init);
    assert.ok(r.ok || (route === '/api/mesh/approvals' && r.status === 403), `${init.method || 'GET'} ${route}: HTTP ${r.status}`);
    return r.json();
  };
  const post = (route, body, headers) => call(route, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } });
  const officeHeaders = officeSecretHeader(office);
  const deviceHeaders = [];
  for (const [i, user] of users.entries()) {
    const deviceId = `phone_role_${i}`;
    const { pairing } = await post('/api/access/pairing-token', { username: user.username, role: user.role, hubUrl: office.base }, officeHeaders);
    const { deviceToken } = await post('/api/access/pair-device', { deviceId, code: pairing.code }, { ...officeHeaders, 'x-legalai-device-id': deviceId });
    assert.ok(deviceToken);
    deviceHeaders.push({ Authorization: `Bearer ${deviceToken}`, 'x-legalai-device-id': deviceId });
  }
  const entry = { id: 'tx-field-private', scope: 'field', type: 'expense', created_by_uid: users[0].uid, created_by: users[0].displayName, branchId: 'main', amount: 45, description: 'مصروف خاص للاختبار', date: new Date().toISOString().slice(0, 10), category: 'أخرى' };
  const result = await post('/api/sync', { financeTransactions: [entry] }, deviceHeaders[0]);
  assert.equal(result.persisted, true);
  assert.deepEqual(result.savedFieldExpenseIds, [entry.id]);
  const main = await call('/api/sync', { headers: officeHeaders });
  assert.ok(main.financeTransactions.some(r => r.id === entry.id));
  for (const [i, headers] of deviceHeaders.entries()) {
    const actor = await call('/api/access/whoami', { headers });
    assert.equal(actor.role, roles[i]);
    assert.equal(actor.source, 'device');
    for (const route of ['/api/sync', '/api/sync/reviews', '/api/mesh/sync/pull', '/api/mesh/approvals']) {
      const result = await call(route, { headers });
      assert.ok(!JSON.stringify(result).includes(entry.id), `${roles[i]} must not receive the office field expense via ${route}`);
    }
  }
  const app = await openApp(office.base, { viewport: { width: 1024, height: 768 } });
  browser = app.browser;
  await app.page.getByText('المصروفات الميدانية', { exact: true }).filter({ visible: true }).first().click();
  await app.page.getByText(entry.description, { exact: true }).waitFor();
  assert.equal(await app.page.getByTitle('حذف المصروف').count(), 0);
  assert.equal(await app.page.getByRole('button', { name: 'تسجيل المصروف' }).count(), 0);
  await app.page.screenshot({ path: '/downloads/office-field-review-only-proof.png' });
  console.log('FIELD_OFFICE_VISIBILITY_PROOF_OK office=1 paired assistant/branch/general=0, review only');
} finally {
  await browser?.close();
  office.child.kill();
}
