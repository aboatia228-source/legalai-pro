/**
 * قاعدة مقفولة بقرار محمد (19 ديسمبر): المحامي المساعد ما يدخلش الربط والمزامنة
 * ولا النسخ الاحتياطي. وإعدادات المستخدم والواجهة تفضل مفتوحة له (ثيم/تكبير/صوت).
 * القاعدة دي موجودة عشان أي تغيير مستقبلي ما يفتحهمش بصمت.
 */
import { canAccessModule, ALL_MODULES } from '../../src/auth/roles';

const lawyer = { uid: 'u_law', email: '', displayName: 'محامي', role: 'assistant_lawyer' as const, branchId: 'main' };
const mustBeClosed = ['users-sync', 'mesh-sync', 'backup'];
const mustStayOpen = ['settings'];

let failed = 0;
for (const module of mustBeClosed) {
  const open = canAccessModule(lawyer, module);
  console.log(`${open ? 'FAIL' : 'PASS'}  المحامي المساعد ممنوع من ${module}  (open=${open})`);
  if (open) failed += 1;
}
for (const module of mustStayOpen) {
  const open = canAccessModule(lawyer, module);
  console.log(`${open ? 'PASS' : 'FAIL'}  المحامي المساعد مسموح له ${module}  (open=${open})`);
  if (!open) failed += 1;
}
// المدير لازم يفضل داخل الثلاثة — القاعدة مقفولة على المحامي بس.
for (const module of mustBeClosed) {
  const open = canAccessModule({ ...lawyer, role: 'general_manager' as const }, module);
  console.log(`${open ? 'PASS' : 'FAIL'}  المدير العام لسه داخل ${module}  (open=${open})`);
  if (!open) failed += 1;
}
console.log('MODULES=' + ALL_MODULES.length);
console.log(failed === 0 ? 'ROLE_ACCESS_RULES_OK' : `ROLE_ACCESS_RULES_FAILED ${failed}`);
process.exit(failed === 0 ? 0 : 1);
