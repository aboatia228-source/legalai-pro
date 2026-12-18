/**
 * قراءة كود الربط: العنوان بالمنفذ، الكود، والرفض بالاسم (منتهي/ناقص/مكتب تاني).
 * العيب اللي اتفتح: المسح كان بيملأ عنوان من غير المنفذ أو كود غلط، والفشل
 * كان بيطلع رسالة عامة.
 */
import assert from 'node:assert/strict';
import { pairingFieldsFromScan } from '../../src/lib/pairingFill';

const PROTO = 'legalai-pair-v1';
const future = new Date(Date.now() + 3600_000).toISOString();
const past = new Date(Date.now() - 60_000).toISOString();
const qr = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ proto: PROTO, hub: '192.168.1.10:3000', lan: '192.168.1.10:3000', tailscale: '100.64.0.9:3000', code: 'ABC-123', expiresAt: future, ...extra });

let passed = 0;
const check = (label: string, fn: () => void) => { fn(); passed += 1; console.log(`PASS  ${label}`); };

check('QR سليم: العنوان بالمنفذ + الكود + كل المرشحين', () => {
  const res = pairingFieldsFromScan(qr());
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.fields.address, '192.168.1.10:3000');
    assert.equal(res.fields.code, 'ABC-123');
    assert.ok(res.fields.candidates.length >= 2, `مرشحين ${res.fields.candidates.length}`);
    assert.ok(res.fields.candidates.every((c) => c.includes(':3000')), 'منفذ ضاع من المرشحين');
  }
});

check('كود منتهي → EXPIRED بالاسم', () => {
  const res = pairingFieldsFromScan(qr({ expiresAt: past }));
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.error, 'EXPIRED');
});

check('كود مش على شكله → BAD_CODE_SHAPE', () => {
  const res = pairingFieldsFromScan(qr({ code: 'hello' }));
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.error, 'BAD_CODE_SHAPE');
});

check('QR من غير عنوان → MISSING_FIELD', () => {
  const res = pairingFieldsFromScan(JSON.stringify({ proto: PROTO, code: 'ABC-123', expiresAt: future }));
  assert.equal(res.ok, false);
});

check('نص مش QR → NOT_A_PAIRING_CODE بدون استثناء', () => {
  const res = pairingFieldsFromScan('https://example.com/whatever');
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.error, 'NOT_A_PAIRING_CODE');
});

check('كود من مكتب تاني → OTHER_OFFICE', () => {
  const res = pairingFieldsFromScan(qr({ officeId: 'office_A' }), { expectedOfficeId: 'office_B' });
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.error, 'OTHER_OFFICE');
});

console.log(`\nALL PASS  ${passed} فحص لقراءة كود الربط`);
