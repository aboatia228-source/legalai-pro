import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { startOffice, officeSecretHeader } from './harness.mjs';

const office = await startOffice({ role: 'general_manager', port: 4466, extraUsers: [{ uid: 'u_sp', email: 'sp@example.test', username: 'sp', displayName: 'محامي الاختبار', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }] });
let browser;
try {
  const post = (path, body, headers = {}) => fetch(office.base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office), ...headers }, body: JSON.stringify(body) }).then(r => r.json());
  const { pairing } = await post('/api/access/pairing-token', { username: 'sp', role: 'assistant_lawyer', hubUrl: office.lanBase });
  assert.ok(pairing?.code);
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const readAt = () => page.evaluate(() => {
    const deviceId = localStorage.getItem('legalai_device_id');
    return localStorage.getItem(`legalai_last_successful_upload:${deviceId}:u_sp`);
  });
  const readPhoneRows = () => page.evaluate(() => JSON.parse(localStorage.getItem('pro_finance_transactions') || '[]'));
  const accounting = () => {
    const store = JSON.parse(fs.readFileSync(path.join(office.dataDir, '.office_sync_db.json'), 'utf8'));
    const rows = (store.financeTransactions || []).filter(row => !row.isDeleted && !row.is_deleted);
    return {
      rows: rows.length,
      expenses: rows.filter(row => row.type === 'expense').reduce((sum, row) => sum + Number(row.amount), 0),
      net: rows.reduce((sum, row) => sum + Number(row.amount) * (row.type === 'income' ? 1 : -1), 0),
      deletes: Object.keys(store.deletedIds || {}).length + Object.keys(store.tombstones || {}).length,
    };
  };
  const ageSweep = () => page.evaluate(() => localStorage.setItem('legalai_field_purge_last', String(Date.now() - 8 * 86400000)));
  const field = page.getByRole('heading', { name: 'تسجيل مصروفات العمل الميداني' });
  const openField = async () => {
    await page.getByText('مصروفاتي', { exact: true }).filter({ visible: true }).first().click({ timeout: 12000 });
    await field.waitFor({ timeout: 10000 });
  };
  const expense = async (label) => {
    await page.locator('input[type=number]').filter({ visible: true }).first().fill('45');
    await page.getByPlaceholder('اكتبها بكلامك:', { exact: false }).fill(label);
    await page.getByRole('button', { name: 'تسجيل المصروف' }).click();
  };
  page.on('response', async r => { if (r.request().method()==='POST' && new URL(r.url()).pathname==='/api/sync') { const j=await r.json().catch(()=>({})); console.log('ACK',JSON.stringify({applied:j.applied, saved:j.savedFieldExpenseIds?.length, persisted:j.persisted, refused:j.refused, rejected:j.rejected, conflicts:j.conflicts, dropped:j.droppedByScope, reviews:j.underReview?.length, revival:j.refusedRevival?.length})); } });
  await page.goto(office.lanBase + '/?phone=1');
  await page.getByLabel('عنوان جهاز المكتب').fill(office.lanBase);
  await page.getByLabel('كود الربط').fill(pairing.code);
  await page.getByRole('button', { name: 'اربط الجهاز بالمكتب' }).click();
  await page.getByText('مصروفاتي', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 9000 }).catch(async e => { console.log((await page.locator('body').innerText()).slice(0, 700)); throw e; });
  await page.getByText('لسه مفيش رفع ناجح', { exact: true }).waitFor();
  assert.equal(await readAt(), null, 'pull must not record a successful upload');
  await page.screenshot({ path: '/downloads/last-upload-never.png' });
  await openField();
  await expense('مواصلات اختبار الرفع');
  for (let i=0; i<40 && !(await readAt()); i++) await page.waitForTimeout(250);
  const first = await readAt();
  assert.ok(Number.isFinite(Date.parse(first)));
  await page.locator('footer').getByText(/^آخر رفع ناجح:/).waitFor({ timeout: 12000 });
  await page.screenshot({ path: '/downloads/last-upload-success.png' });
  await page.route('**/api/sync', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    await route.fulfill({ status: 403, json: { success: false, error: 'TEST_REFUSAL' } });
  });
  const rejection = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/sync') && r.status() === 403);
  await expense('مصروف اختبار الرفض');
  await rejection;
  assert.equal(await readAt(), first, 'rejected push must not advance last successful upload');
  const before = accounting();
  assert.deepEqual(before, { rows: 1, expenses: 45, net: -45, deletes: 0 });
  await ageSweep();
  await page.reload();
  assert.equal(await readAt(), first, 'last successful upload must survive reload');
  await openField();
  await page.getByText('مصروف اختبار الرفض', { exact: true }).waitFor({ timeout: 10000 });
  assert.equal(await page.getByText('مواصلات اختبار الرفع', { exact: true }).count(), 0);
  const pendingRows = await readPhoneRows();
  assert.deepEqual(pendingRows.map(row => row.description), ['مصروف اختبار الرفض']);
  assert.ok(!pendingRows[0].office_received_at, 'refused row must not be acknowledged');
  assert.deepEqual(accounting(), before, 'weekly sweep must not remove office accounting');
  await page.screenshot({ path: '/downloads/sweep-unconfirmed-retained.png' });
  console.log('FIELD_SWEEP_PROOF_OK confirmed 1→0; rejected 1→1; accounting expense 45→45, net -45→-45, no deletes');
  console.log('LAST_UPLOAD_PROOF_OK pull=no stamp, write=stamp, 403=unchanged, reload=retained');
} finally {
  await browser?.close();
  office.child.kill();
}
