// مين يشوف مالية المكتب في السحب: القاعدة واحدة، والمدير العام ما بيتقيّدش.
import { canReadOfficeFinance } from '../../src/lib/financeVisibility';
import { canAccessModule } from '../../src/auth/roles';
let failures = 0;
const check = (n: string, ok: boolean, d?: unknown) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };

const gm = { uid: 'u1', email: '', role: 'general_manager' as const, branchId: 'main' };
check('the general manager sees the office finance', canReadOfficeFinance(gm));
check('even when an override tries to close it', canReadOfficeFinance({ ...gm, modules: ['clients'] as any }));
const assistant = { uid: 'u2', email: '', role: 'assistant_lawyer' as const, branchId: 'main' };
check('an assistant does not see it by default', !canReadOfficeFinance(assistant));
check('وحتى لو المكتب فتحله صلاحية المالية على حسابه: ما يوصلش لحسابات المكتب', !canReadOfficeFinance({ ...assistant, modules: ['clients', 'finance'] as any }));
check('والمصروفات الميدانية مفتوحة له', canAccessModule({ ...assistant, modules: ['clients', 'finance', 'field-expenses'] as any }, 'field-expenses'));
check('a branch manager sees it (المدير الفرعي بيضيف ويعدّل المالية لما المكتب يفتحها)', canReadOfficeFinance({ uid: 'u3', email: '', role: 'branch_manager' as const, branchId: 'main' }));
check('an unknown device sees nothing', !canReadOfficeFinance(null));
check('a disabled account sees nothing', !canReadOfficeFinance({ ...gm, disabled: true }));

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
