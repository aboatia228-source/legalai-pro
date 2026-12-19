/**
 * قرار الإقلاع: مخزن المكتب هو المصدر الوحيد؛ لو فاضي البرنامج بيبدأ فاضي.
 * مفيش ترحيل من المخزن المحلي — ده اتشال بقرار المستخدم (نسخة جديدة من غير قراءة بيانات قديمة).
 */
import assert from 'node:assert/strict';
import { countRecordRows, decideBootstrap } from '../../src/lib/officeBootstrap';

let passed = 0;
const check = (label: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`PASS  ${label}`);
};

check('العدّ بيجمع السجلات بس', () => {
  assert.equal(countRecordRows({ clients: [1, 2], cases: [1], sessions: [] }), 3);
  assert.equal(countRecordRows({ applicationSettings: { a: 1 }, devices: [1, 2, 3] }), 0);
  assert.equal(countRecordRows(null), 0);
  assert.equal(countRecordRows('x'), 0);
});

check('مخزن المكتب فيه سجلات → هو المصدر', () => {
  assert.equal(decideBootstrap(77), 'hub');
  assert.equal(decideBootstrap(1), 'hub');
});

check('مخزن المكتب فاضي → البرنامج بيبدأ فاضي', () => {
  assert.equal(decideBootstrap(0), 'empty');
  assert.equal(decideBootstrap(Number.NaN), 'empty');
  assert.equal(decideBootstrap(-3), 'empty');
});

console.log(`\nALL PASS  ${passed} فحص لقرار الإقلاع`);
