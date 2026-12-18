/**
 * بوابة القواعد: كل قاعدة اتفقنا عليها ليها اختبار باسمها. أي واحدة تفشل،
 * السكربت بيقف بكود غير صفر — يعني البناء ما يطلعش إصدار بقاعدة مش مضمونة.
 */
import { spawnSync } from 'node:child_process';

const rules = [
  ['صلاحيات الأدوار الستة (١١ بند)', 'scripts/uitest/permission-matrix-proof.mjs'],
  ['المالية والمصروف الميداني وقيد الاطلاع', 'scripts/uitest/finance-review-matrix-proof.mjs'],
  ['المحامي يعدّل اللي كتبه بس وما بيحذفش', 'scripts/uitest/lawyer-ownership-proof.mjs'],
  ['مدير الفرع شايف كل الموكلين والقضايا', 'scripts/uitest/branch-scope-check.mjs'],
  ['المخزن اللي ما اتحمّلش ما بيتخدمش فاضي', 'scripts/uitest/store-guard-test.mjs'],
  ['الكتابة على المخزن ما بتطلعش ملف نصّه مكتوب', 'scripts/uitest/store-atomicity-test.mjs'],
  ['المستندات: ملف القضية والرول وورقة الموكل وقيد الاطلاع', 'scripts/uitest/document-prints-proof.mjs'],
];

let failed = 0;
for (const [name, script] of rules) {
  const started = Date.now();
  const res = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 240000 });
  const out = `${res.stdout || ''}${res.stderr || ''}`;
  const ok = res.status === 0;
  if (!ok) failed += 1;
  const tail = out.trim().split('\n').filter(Boolean).slice(-2).join(' | ');
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${Date.now() - started}ms)${ok ? '' : '  → ' + tail.slice(0, 300)}`);
}
console.log(failed === 0 ? `RULES_MATRIX_OK ${rules.length}/${rules.length}` : `RULES_MATRIX_FAILED ${failed}/${rules.length}`);
process.exit(failed === 0 ? 0 : 1);
