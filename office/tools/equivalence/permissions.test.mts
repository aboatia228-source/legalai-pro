// قواعد الصلاحيات: الاختبار بيثبّت القواعد اللي بتفرق بين مدير ومحامي وبين
// المكتب والجهاز، عشان تعديل مستقبلي ما يوسّعش الصلاحية من غير ما حد ياخد باله.
import { canAccessModule, isFullAccessRole, isManager, isActiveProfile, normalizeRole, allowedModules, roleDefaultModules, canRoleDelete } from '../../src/auth/roles';

let failures = 0;
const check = (n: string, ok: boolean, d?: unknown) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };
const p = (role: any, extra: any = {}) => ({ uid: 'u1', email: 'a@b', role, branchId: 'main', ...extra });

const gm = p('general_manager');
const officeRole = p('office');
const lawyer = p('assistant_lawyer');

check('the general manager sees finance', canAccessModule(gm, 'finance'));
check('a branch manager sees finance (add/edit within the opened permission)', canAccessModule(officeRole, 'finance'));
check('an assistant lawyer does not see finance', !canAccessModule(lawyer, 'finance'));
check('an assistant lawyer has field expenses', canAccessModule(lawyer, 'field-expenses'));
// المدير العام مايتقيّدش بمصفوفة الأدوار: بيشوف كل شاشة في المصفوفة.
check('the general manager is never restricted', canAccessModule(gm, 'field-expenses') && canAccessModule(gm, 'users-permissions'));
check('the office opens every screen the head opens', ['field-expenses', 'finance', 'users-permissions', 'mesh-sync'].every((m) => canAccessModule(officeRole, m) === canAccessModule(gm, m)));
check('the office and the head both manage users, the lawyer does not', canAccessModule(gm, 'users-permissions') && canAccessModule(officeRole, 'users-permissions') && !canAccessModule(lawyer, 'users-permissions'));
check('a disabled account has nothing', !canAccessModule(p('general_manager', { disabled: true }), 'finance'));
check('a corrupted role grants nothing', !canAccessModule({ ...p('general_manager'), role: 'root' as any }, 'finance'));
check('a missing profile grants nothing', !canAccessModule(null, 'clients'));

// التجاوز لكل حساب بياخد الأولوية، إلا للمدير العام
const overridden = p('assistant_lawyer', { modules: ['clients'] as any });
check('a per-account override can grant a module', canAccessModule(overridden, 'clients'));
check('a per-account override cannot take finance from a lawyer', !canAccessModule(overridden, 'finance'));
const gmOverridden = p('general_manager', { modules: [] as any });
check('the general manager is never restricted by an override', canAccessModule(gmOverridden, 'finance'));

check('isFullAccessRole is exactly the office and the head', isFullAccessRole('office') && isFullAccessRole('general_manager') && !isFullAccessRole('assistant_lawyer') && !isFullAccessRole(null));
check('isManager covers the office and the head only', isManager(gm) && isManager(officeRole) && !isManager(lawyer));
check('an inactive profile is not a profile', !isActiveProfile(p('general_manager', { disabled: true })));
check('a role name is only accepted if it is known', normalizeRole('general_manager') === 'general_manager' && normalizeRole('admin') === null);

check('the module list for a lawyer excludes finance', !allowedModules(lawyer).includes('finance'));
check('a lawyer can open execution notices and borrowing (open in everything but deletion)',
  canAccessModule(lawyer, 'execution-notices') && canAccessModule(lawyer, 'borrowing'));
check('office finance accounts are hard-closed to the assistant, even with the permission opened',
  !canAccessModule({ ...lawyer, modules: ['clients', 'finance', 'field-expenses'] as any }, 'finance'));
check('deletion belongs to the general manager only',
  canRoleDelete('general_manager') && !canRoleDelete('branch_manager') && !canRoleDelete('assistant_lawyer') && !canRoleDelete(null));
check('role defaults ignore overrides', !roleDefaultModules('assistant_lawyer').includes('finance'));

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
