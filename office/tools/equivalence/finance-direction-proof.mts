// أرقامه بالحرف: 11 سند قبض بـ79,000 و2 سند صرف بـ5,500. التليفون لازم
// يستقبلهم 79,000 داخل و5,500 خارج، ورصيد +73,500 — مش 84,500 مصروفات.
import assert from 'node:assert/strict';
import { decideDirection, mergeCollection, type MergeReport } from '../../src/core/authority/merge';
import { normalizeFieldExpenseRecord } from '../../src/utils/syncNormalizer';
import { computeFinanceTotals } from '../../src/lib/financeTotals';

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('PASS ', name); }
  catch (error) { failures += 1; console.log('FAIL ', name, '->', (error as Error).message); }
};
const emptyReport = (): MergeReport => ({ applied: [], unchanged: 0, conflicts: [], underReview: [] });
const arrive = (rows: any[]) => {
  const normalized = rows.map((raw) => normalizeFieldExpenseRecord(raw, 'desktop')).filter(Boolean) as any[];
  return mergeCollection('financeTransactions', [], normalized, emptyReport());
};

// 10 سندات × 7,000 + سند بـ9,000 = 79,000 بالظبط.
const receipts = Array.from({ length: 11 }, (_, i) => ({
  id: `rc-${i + 1}`, type: 'income', category: 'أتعاب محاماة', amount: i === 10 ? 9000 : 7000, date: '2026-12-10',
  description: `سند قبض ${i + 1}`, clientName: 'موكل',
}));
const payments = [
  { id: 'pv-1', type: 'expense', category: 'مصاريف قضائية ورسوم محكمة', amount: 3000, date: '2026-12-11', description: 'رسوم' },
  { id: 'pv-2', type: 'expense', category: 'مصاريف خبراء ومحضرين', amount: 2500, date: '2026-12-12', description: 'أمانة خبير' },
];

check('11 receipts and 2 payments arrive as 79,000 in and 5,500 out with a +73,500 balance', () => {
  const merged = arrive([...receipts, ...payments]);
  const totals = computeFinanceTotals(merged);
  assert.equal(totals.income, 79000, `income ${totals.income}`);
  assert.equal(totals.expense, 5500, `expense ${totals.expense}`);
  assert.equal(totals.net, 73500, `net ${totals.net}`);
  assert.equal(totals.counted, 13);
  assert.equal(totals.ignored, 0);
});

check('every receipt is income with its own category intact', () => {
  const merged = arrive(receipts);
  assert.equal(merged.length, 11);
  for (const row of merged) {
    assert.equal(row.type, 'income');
    assert.equal(row.category, 'أتعاب محاماة');
    assert.ok(!row.direction_unclassified, `row ${row.id} marked unclassified`);
  }
});

check('the office type wins over a category the phone does not know', () => {
  const merged = arrive([{ id: 'x1', type: 'income', category: 'تحصيل من موكل', amount: 1000 }]);
  assert.equal(merged[0].type, 'income');
});

check('a category-only receipt is still income', () => {
  const merged = arrive([{ id: 'x2', category: 'دفعة مقدمة أتعاب', amount: 500 }]);
  assert.equal(merged[0].type, 'income');
});

check('a missing type and an unknown category is unclassified, never an expense', () => {
  const merged = arrive([{ id: 'x3', category: 'بند غريب', amount: 900 }]);
  assert.equal(merged[0].type, '');
  assert.equal(merged[0].direction_unclassified, true);
  const totals = computeFinanceTotals(merged);
  assert.equal(totals.income, 0);
  assert.equal(totals.expense, 0);
  assert.equal(totals.ignored, 1);
});

check('a field expense stays an expense whatever it says', () => {
  const row = normalizeFieldExpenseRecord({ id: 'f1', type: 'income', amount: 200, category: 'أتعاب محاماة' }, 'mobile', { forceExpense: true }) as any;
  const decided = decideDirection(row) as any;
  assert.equal(decided.type, 'expense');
});

check('a phone row already stored as an expense is repaired when the office row arrives', () => {
  const wrong = { id: 'rc-1', type: 'expense', category: 'أتعاب محاماة', amount: 7000, version: 1 };
  const merged = mergeCollection('financeTransactions', [wrong], arrive(receipts), emptyReport());
  const fixed = merged.find((row) => row.id === 'rc-1') as any;
  assert.equal(fixed.type, 'income');
  assert.equal(computeFinanceTotals(merged).income, 79000);
});

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
