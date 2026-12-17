/**
 * قرار الإقلاع: مخزن المكتب هو المصدر، والمحلي بيتقري مرة واحدة بس لو المكتب فاضي.
 * الاختبار ده بيقفل الباب على الليلة اللي ضاع فيها المخزن وبان كأن البيانات راحت.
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

check('مخزن المكتب فيه سجلات → هو المصدر والمحلي مايتقراش', () => {
  assert.equal(decideBootstrap(77, 77), 'hub');
  assert.equal(decideBootstrap(1, 0), 'hub');
  assert.equal(decideBootstrap(5, 900), 'hub');
});

check('مخزن المكتب فاضي والمحلي فيه سجلات → ترحيل مرة واحدة', () => {
  assert.equal(decideBootstrap(0, 77), 'migrate-local');
  assert.equal(decideBootstrap(0, 1), 'migrate-local');
});

check('الاتنين فاضيين → مفيش حاجة تتحمّل', () => {
  assert.equal(decideBootstrap(0, 0), 'empty');
  assert.equal(decideBootstrap(Number.NaN, 0), 'empty');
  assert.equal(decideBootstrap(-3, -3), 'empty');
});

check('أرقام مش صحيحة بتتعامل كصفر مش كترحيل', () => {
  assert.equal(decideBootstrap(0, Number.NaN), 'empty');
});

console.log(`\nALL PASS  ${passed} فحص لقرار الإقلاع`);
