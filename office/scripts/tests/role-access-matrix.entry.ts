/**
 * جدول الوصول من الدالة اللي البرنامج نفسه بيستخدمها (canAccessModule).
 * ده مش دليل واجهة: ده بيقول القاعدة المكتوبة، والاختبار الحقيقي للواجهة
 * لازم يتعمل بالمتصفح بدور كل مستخدم.
 */
const roles = require('../../src/auth/roles');
const profiles = [
  { role: 'general_manager', label: 'المدير العام' },
  { role: 'branch_manager', label: 'مدير الفرع' },
  { role: 'assistant_lawyer', label: 'محامي مساعد' },
].map((r) => ({ ...r, profile: { uid: 'u_' + r.role, role: r.role, branchId: 'main', displayName: r.label, active: true } }));

const modules = roles.ALL_MODULES as string[];
const header = ['module', ...profiles.map((p) => p.role)].join('\t');
console.log(header);
for (const module of modules) {
  const row = [module, ...profiles.map((p) => (roles.canAccessModule(p.profile, module) ? 'نعم' : 'لأ'))];
  console.log(row.join('\t'));
}
console.log('ROLE_ACCESS_MATRIX_OK modules=' + modules.length);
