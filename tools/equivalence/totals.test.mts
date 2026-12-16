// شاشة واحدة، رقم واحد. الاختبار بيبني مكتب فيه كل أنواع الحركة اللي بتكسّر
// الحساب، وبيتأكد إن الحساب المشترك بيدي رقم واحد، وإن مفيش شاشة لسه بتجمع لوحدها.
import fs from 'node:fs';
import { computeFinanceTotals, computeClientBalance } from '../../src/lib/financeTotals';

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : '  -> ' + JSON.stringify(detail)}`);
};

const rows = [
  { id: 'r1', type: 'income', category: 'اتعاب محصلة', amount: 5000, clientId: 'c1' },
  { id: 'r2', type: 'income', category: 'اتعاب محصلة', amount: '2500', clientId: 'c1' },       // مبلغ نصّي
  { id: 'e1', type: 'expense', category: 'مصروفات مكتب عمومية', amount: 1200 },
  { id: 'f1', type: 'expense', category: 'انتقالات', scope: 'field', amount: 300, clientId: 'c1', caseId: 'cs1' },
  { id: 'f2', type: 'expense', category: 'بوفيه', scope: 'field', amount: 90 },                  // ميداني بلا قضية
  { id: 'd1', type: 'income', category: 'اتعاب محصلة', amount: 9999, isDeleted: true },           // محذوف
  { id: 'x1', type: 'transfer', amount: 700 },                                                    // اتجاه مش معروف
  { id: 'b1', type: 'expense', amount: 'غير رقم' },                                               // مبلغ تالف
];

const totals = computeFinanceTotals(rows);
check('income counts every receipt once', totals.income === 7500, totals.income);
check('expense counts ordinary and field expenses', totals.expense === 1590, totals.expense);
check('net is income minus expense', totals.net === 5910, totals.net);
check('a deleted row is never counted', !JSON.stringify(totals).includes('9999'), totals);
check('a row with no direction is reported, not silently counted', totals.ignored === 1, totals.ignored);
check('an unreadable amount counts as zero rather than NaN', Number.isFinite(totals.expense), totals.expense);

const balance = computeClientBalance({ agreedFees: '10000', rows, clientId: 'c1' });
check('client paid is the receipts linked to that client', balance.paid === 7500, balance.paid);
check('client expenses are the expenses linked to that client', balance.expenses === 300, balance.expenses);
check('remaining is agreed minus paid', balance.remaining === 2500, balance.remaining);
check('credit is zero while anything remains', balance.credit === 0, balance.credit);
check('settled is false while anything remains', balance.settled === false, balance);

const overpaid = computeClientBalance({ agreedFees: 5000, rows, clientId: 'c1' });
check('overpayment shows as credit, not as a negative remainder', overpaid.remaining === 0 && overpaid.credit === 2500, overpaid);

// مفيش شاشة لسه بتجمع لوحدها: كل ملف من اللي كان بيجمع لازم يستخدم الدالة الواحدة.
const screens = [
  'src/components/FinanceTab.tsx',
  'src/components/Modals/CaseDetailsModal.tsx',
  'src/components/Modals/ClientStatementModal.tsx',
  'src/components/FieldExpensesTab.tsx',
  'src/components/FloatingLegalRobot.tsx',
  'src/lib/printPdfUtils.ts',
];
for (const file of screens) {
  const text = fs.readFileSync('/downloads/legalai-local-reminders/' + file, 'utf8');
  const ownSum = /type === 'income'\)\s*\.reduce|type === 'expense'\)\s*\.reduce/.test(text);
  check(`${file} computes through the shared function`, text.includes('computeFinanceTotals') && !ownSum, ownSum ? 'still sums on its own' : undefined);
}

// صفر صفوف مالية: صفر وصفر، مش عجز. «عجز» بيتكتب لما المصروف يزيد على المقبوض بس.
const zero = computeFinanceTotals([]);
check('zero rows total to zero, never a negative', zero.income === 0 && zero.expense === 0, zero);
const expensesOnly = computeFinanceTotals([{ id: 'e1', type: 'expense', amount: 5500 } as any]);
check('expenses without receipts is the only way the balance goes negative', expensesOnly.income - expensesOnly.expense < 0, expensesOnly);

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
