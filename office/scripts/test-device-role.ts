/** فحص ربط الجهاز بحسابه ودور المالية — تشغيل: npx tsx scripts/test-device-role.ts */
import { createStoreRoleDirectory } from '../src/server/accessControl';
import { filterPayloadForProfile } from '../src/auth/access';

let pass = 0;
let fail = 0;
function check(name: string, got: any, want: any) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
}

const gm = { uid: 'user_gm', role: 'general_manager', branchId: 'main', disabled: false };
const users1 = [gm];
const users2 = [gm, { uid: 'user_gm2', role: 'general_manager', branchId: 'main', disabled: false }];

function dir(users: any[], devices: any[]) {
  const store = { users, lawyerDevices: devices };
  return createStoreRoleDirectory(() => store);
}

// 1) الجهاز مربوط بحساب عن طريق uid
check('device bound by uid', dir(users1, [{ deviceId: 'd1', uid: 'user_gm' }]).getProfileByDeviceId('d1')?.role, 'general_manager');
// 2) الربط القديم بيخزن الحساب في lawyerId
check('device bound by lawyerId', dir(users1, [{ deviceId: 'd2', lawyerId: 'user_gm' }]).getProfileByDeviceId('d2')?.role, 'general_manager');
// 3) ربط قديم جدًا: مفيش uid ولا دور مطابق، وفي المكتب مدير عام واحد
check('legacy device, single owner', dir(users1, [{ deviceId: 'd3', lawyerId: 'lawyer-1' }]).getProfileByDeviceId('d3')?.role, 'general_manager');
// 4) مكتب فيه أكتر من مدير عام: مفيش تخمين
check('two owners, no guess', dir(users2, [{ deviceId: 'd4', lawyerId: 'lawyer-1' }]).getProfileByDeviceId('d4'), null);
// 5) دور مخزّن على الجهاز
check('device role assistant', dir(users1, [{ deviceId: 'd5', role: 'assistant_lawyer' }]).getProfileByDeviceId('d5')?.role, 'assistant_lawyer');
// 6) المكتب بيشوف كل الفروع — قاعدة صاحب المكتب (20 ديسمبر): المكتب والرئيس
// صلاحياتهم واحدة بالكامل، ومفيش حاجة متخبية عن حد؛ القيد الوحيد على القراءة
// هو قائمة قيد الاطلاع. يعني سجل من فرع تاني بيفضل ظاهر للمكتب.
const office = { uid: 'u2', role: 'office', branchId: 'main', disabled: false };
const lawyer = { uid: 'u3', role: 'assistant_lawyer', branchId: 'main', disabled: false };
const payload: any = {
  financeTransactions: [
    { id: 'f1', amount: 100 },                       // بدون فرع
    { id: 'f2', amount: 100, branchId: 'main' },     // الفرع الرئيسي
    { id: 'f3', amount: 100, branchId: 'other' },    // فرع تاني
  ],
  fieldExpenses: [
    { id: 'e1', scope: 'field', created_by_uid: 'u3' },
    { id: 'e2', scope: 'field', created_by_uid: 'someone-else' },
    { id: 'e3', scope: 'office', created_by_uid: 'u3' },
  ],
  clientAgreedFees: [{ id: 'cf1' }],
  clients: [{ id: 'c1' }, { id: 'c2', branchId: 'other' }],
};
const out: any = filterPayloadForProfile(payload, office as any);
check('office keeps finance rows from every branch', out.financeTransactions.map((r: any) => r.id), ['f1', 'f2', 'f3']);
check('office keeps clients from every branch', out.clients.map((r: any) => r.id), ['c1', 'c2']);
check('office keeps agreed fees', out.clientAgreedFees.map((r: any) => r.id), ['cf1']);

// 7) المحامي: مصروفاته الميدانية اللي هو سجّلها بس، ومن غير مالية الموكلين.
const lo: any = filterPayloadForProfile(payload, lawyer as any);
check('lawyer keeps only own field expenses', lo.fieldExpenses.map((r: any) => r.id), ['e1']);
check('lawyer loses agreed fees', 'clientAgreedFees' in lo, false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
