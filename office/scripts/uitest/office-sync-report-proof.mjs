import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { startOffice } from './harness.mjs';

const office = await startOffice({ role: 'general_manager', port: 4467, clients: [{ id: 'client_proof', fullName: 'موكل اختبار التقرير', name: 'موكل اختبار التقرير', branchId: 'main' }] });
let browser;
try {
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  // Supply the same office bridge contract as the shell, with this fixture's credentials.
  await page.addInitScript(secret => {
    window.electronAPI = {
      isElectron: true, edition: 'main', platform: 'win32',
      getOfficeUiSecret: async () => secret,
      getAppVersion: async () => '1.0.0T',
    };
  }, office.officeUiSecret);
  await page.goto(office.base + '/');
  const menu = page.getByTitle('حالة الأجهزة والمزامنة', { exact: true });
  const sync = page.getByTitle('مزامنة الآن', { exact: true });
  await menu.click();
  await sync.click();
  await menu.click();
  await page.getByText('إعدادات المستخدم والواجهة', { exact: true }).filter({ visible: true }).first().click();
  await page.getByText('تقرير المزامنة', { exact: true }).click();
  const report = page.locator('details').filter({ exact: false, hasText: 'تقرير المزامنة' });
  await report.getByText(/الموكلون: 1/).waitFor({ timeout: 12000 });
  await report.getByText(/الحفظ على القرص: تم/).waitFor({ timeout: 12000 });
  await page.screenshot({ path: '/downloads/office-sync-report.png' });

  let refused = 0;
  await page.route('**/api/sync', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    refused++;
    await route.fulfill({ status: 403, json: { success: false, error: 'TEST_REFUSAL' } });
  });
  await menu.click();
  await sync.click();
  await menu.click();
  await report.getByText(/HTTP 403/).waitFor({ timeout: 12000 });
  const strip = page.locator('footer').getByText(/المكتب الرئيسي.*خطوة فشلت/);
  await strip.waitFor({ timeout: 12000 });
  assert.ok(refused > 0);
  await page.screenshot({ path: '/downloads/office-sync-amber-browser.png' });
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'تنزيل تشخيص المزامنة' }).click();
  const download = await pending;
  assert.equal(download.suggestedFilename(), 'legalai-office-diagnostics.json');
  const payload = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  assert.deepEqual(Object.keys(payload), ['schema', 'exportedAt', 'appVersion', 'officeStoreRead', 'officeStoreWrite']);
  for (const step of [payload.officeStoreRead, payload.officeStoreWrite]) {
    assert.deepEqual(Object.keys(step), ['at', 'elapsedMs', 'httpStatus', 'completed']);
  }
  assert.equal(payload.officeStoreRead.httpStatus, 200);
  assert.equal(payload.officeStoreWrite.httpStatus, 403);
  const compact = JSON.stringify(payload);
  assert.ok(!compact.includes('موكل اختبار التقرير') && !compact.includes(office.officeUiSecret) && !compact.includes('client_proof'));
  console.log('OFFICE_DIAGNOSTIC_EXPORT_PROOF_OK one download, allowlisted fields only');

  console.log('OFFICE_SYNC_REPORT_PROOF_OK read=200 write=200 rejected=403 amber=visible');
} finally {
  await browser?.close();
  office.child.kill();
}
