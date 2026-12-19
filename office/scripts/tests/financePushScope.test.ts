/**
 * فلترة الدفع حسب الصلاحيات: المصروف الميداني لازم يطلع من جهاز المحامي
 * المساعد حتى وهو مالوش «المالية». العيب اللي كان: المفتاح كله بيتشال،
 * فالمصروف بيتسجل على شاشته ويضيع قبل ما يوصل المكتب.
 */
import { filterSyncPayloadForProfile } from '../../src/auth/syncScope';

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown) => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + JSON.stringify(detail) : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${JSON.stringify(detail)}`); }
};

const assistant = {
  uid: 'u_as1', email: 'as1@x.example', role: 'assistant_lawyer' as const, branchId: 'main',
  disabled: false,
  modules: ['dashboard', 'clients', 'cases', 'calendar-sessions', 'field-expenses', 'notes'],
};
const manager = {
  uid: 'u_gm', email: 'gm@x.example', role: 'general_manager' as const, branchId: 'main',
  disabled: false,
};

const fieldRow = { id: 't1', type: 'expense', amount: 150, scope: 'field', created_by_uid: 'u_as1' };
const officeRow = { id: 't2', type: 'income', amount: 9000, scope: 'office', created_by_uid: 'u_gm' };

const assistantOut = filterSyncPayloadForProfile({ financeTransactions: [fieldRow, officeRow], clients: [] }, assistant as any);
check('مصروف المساعد الميداني بيطلع من جهازه', (assistantOut.payload.financeTransactions || []).length === 1, assistantOut.payload.financeTransactions);
check('المصروف اللي بيطلع هو الميداني بس', (assistantOut.payload.financeTransactions || [])[0]?.id === 't1', assistantOut.payload.financeTransactions);
check('الدخل المكتبي بيتشال من دفعة المساعد', !(assistantOut.payload.financeTransactions || []).some((r: any) => r.id === 't2'), null);

const managerOut = filterSyncPayloadForProfile({ financeTransactions: [fieldRow, officeRow] }, manager as any);
check('المدير العام بيطلع له الكل', (managerOut.payload.financeTransactions || []).length === 2, (managerOut.payload.financeTransactions || []).length);

const noFinanceModules = { ...assistant, modules: ['dashboard', 'clients'] };
const noneOut = filterSyncPayloadForProfile({ financeTransactions: [fieldRow] }, noFinanceModules as any);
check('اللي مالوش مالية ولا مصروفاتي ما بيطلعش مالية', !noneOut.payload.financeTransactions, noneOut.dropped);

if (failures > 0) { console.log(`\n${failures} فشل`); process.exitCode = 1; }
else console.log('\nFINANCE_PUSH_SCOPE_OK — المصروف الميداني بيطلع، والدخل المكتبي ما بيطلعش');
