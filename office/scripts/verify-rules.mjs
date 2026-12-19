/**
 * بوابة القواعد: كل قاعدة اتفقنا عليها ليها اختبار باسمها. أي واحدة تفشل،
 * السكربت بيقف بكود غير صفر — يعني البناء ما يطلعش إصدار بقاعدة مش مضمونة.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const officeRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const rules = [
  ['صلاحيات الأدوار الستة (١١ بند)', 'scripts/uitest/permission-matrix-proof.mjs'],
  ['المالية والمصروف الميداني وقيد الاطلاع', 'scripts/uitest/finance-review-matrix-proof.mjs'],
  ['المحامي يعدّل اللي كتبه بس وما بيحذفش', 'scripts/uitest/lawyer-ownership-proof.mjs'],
  ['مدير الفرع شايف كل الموكلين والقضايا', 'scripts/uitest/branch-scope-check.mjs'],
  ['المخزن اللي ما اتحمّلش ما بيتخدمش فاضي', 'scripts/uitest/store-guard-test.mjs'],
  ['الكتابة على المخزن ما بتطلعش ملف نصّه مكتوب', 'scripts/uitest/store-atomicity-test.mjs'],
  ['المستندات: ملف القضية والرول وورقة الموكل وقيد الاطلاع', 'scripts/uitest/document-prints-proof.mjs'],
  ['قائمة الاعتماد للتعارض بس: تعديل الجهاز بيوصل على طول، والحقل اللي اتنازع عليه جهازين هو اللي بيستنى القرار', 'scripts/tests/approval-list.test.ts'],
  ['الصف المحذوف ما بيرجعش لو جهاز بعته تاني', 'scripts/tests/deleted-row-cannot-return.test.ts'],
  ['زرار طباعة واحد بقائمة: أسبوع/شهر/يوم', 'scripts/uitest/print-menu-check.mjs'],
  ['زرار طباعة واحد لكل مخرج + قائمة مخرجاته', 'scripts/verify-print-controls.mjs'],
  ['الرئيسية: زرار رول بقائمة (يوم/أسبوع/شهر) + زرار كارت المحامي منفصل', 'scripts/uitest/dashboard-print-menu-check.mjs'],
  ['قضايا قيد الاطلاع: المحامي بياخد المخصص له بس — من رد السيرفر', 'scripts/uitest/review-assignment-scope.mjs'],
  ['اختيار اللوحة بينزل فعلًا: كلاس html ولون الأكسنت مطابقين للإعدادات', 'scripts/tests/palette-selection.test.ts'],
  ['بانر الاستعادة: مكتب قام من .bak بيقولها على الشاشة', 'scripts/uitest/recovered-store-banner.mjs'],
  ['مفيش هجرة مفاتيح قديمة: البادئة القديمة ما بتتقراش ولا بتتنقل، والقديم ما بيتمسحش', 'scripts/tests/storage-no-legacy-keys.test.ts'],
  ['قراءة تفضيل فاشلة: مفيش كتابة افتراضي فوق قيمة موجودة', 'scripts/tests/storage-failure.test.ts'],
  ['جهاز عليه بروفايل بيفتح بالبيانات المحلية لو المكتب مش واصل، وبيقوله', 'scripts/uitest/offline-client-boot.mjs'],
  ['الإسناد قرار إداري: المحامي ما يغيّرش إسناد قضية، والمدير بيمرّ', 'scripts/uitest/assignment-role-guard.mjs'],
  ['المحامي المساعد ممنوع من الربط والمزامنة والنسخ الاحتياطي (قرار محمد)', 'scripts/tests/role-access-rules.test.ts'],
  ['مسارات الربط والنسخ الاحتياطي بترفض المحامي على السيرفر', 'scripts/uitest/mesh-admin-guard.mjs'],
  ['نسخة المكتب: مسار الاتصال مش موجود — صفر فحص، مفيش سطر/بانر/لوحة اتصال', 'scripts/uitest/office-edition-no-connection.mjs'],
  ['ضوء المكتب: «متصل» مع إنترنت وTailscale، و«غير متصل» في أقل من ثانيتين لما أي واحد يقف — بلا فحص خارجي', 'scripts/uitest/office-self-status.mjs'],
  ['الدور من سجلات المكتب: جهاز بيقول دور أعلى بيترفض بالاسم، وسجلات المكتب ما بتتغيّرش بالتوكن', 'scripts/loadtest/role-claim-ignored.mjs'],
  ['مسح التليفون بالأدوار التلاتة: زرار إضافة موكل للمدير العام بس، والمالية مقفولة للمحامي المساعد', 'scripts/uitest/phone-role-gate-sweep.mjs'],
  ['قائمة الاعتماد حقل بحقل: حقلين مختلفين بيتطبقوا، والحقل المتنازع عليه بس بيتوقف بقيمتين جنب بعض', 'scripts/tests/field-level-merge.test.ts'],
  ['تعديل جهاز على الشبكة: بيتطبق على طول، والتنازع على نفس الحقل بس هو اللي بيروح للقائمة', 'scripts/loadtest/field-merge-e2e.mjs'],
  ['مستندات المكتب: البايتات ملك المكتب وبتفضل بعد إعادة التشغيل', 'scripts/loadtest/documents-lane-guards.mjs --only=1,4'],
  ['مستندات المكتب: الجهاز ماياخدش مستند مش من حقه — مرفوض بالاسم', 'scripts/loadtest/documents-lane-guards.mjs --only=2,3'],
  ['مستندات المكتب: حذف المستند بيشيل بايتاته وبيمنع تحميله', 'scripts/loadtest/documents-lane-guards.mjs --only=5'],
  ['قائمة الاعتماد للمدير العام على المكتب: مدير الفرع والمحامي مرفوضين من المسار، والجهاز بيعرف حسم بنده', 'scripts/uitest/approvals-role-guard.mjs'],
  ['مفيش Gemini: صفر ذكر في الـhub المبني وفي الواجهة المبنية', 'scripts/verify-no-gemini.mjs'],
  ['تنزيل الموديل بيرجع من مكانه: اتصال بيقطع ثم يكمل، والملف النهائي بالبصمة الصح', 'scripts/ai-download-resume-test.mjs'],
  ['حفظ مستند الماسح في مجلد القضية من غير غلاف إلكترون: المكتب بيكتب الملف، وغير المكتب مرفوض بالاسم', 'scripts/uitest/document-save-route.mjs'],
  ['أرقام ملفات الموكلين: رقم لكل موكل مرة واحدة، ثابت، وما بيتعادش استخدامه', 'scripts/uitest/client-file-numbers.mjs'],
  ['شكل المجلدات للجديد: خصم واحد → مجلد الخصم، وأكتر من خصم → «قضايا الخصوم المشتركة» وبس — والقضايا الموجودة ما بتتحركش ولا بتتنسخ', 'scripts/uitest/one-case-tree.mjs'],
  ['شجرة القرص: مسار الترحيل ودمج الخصوم متمسوحين، تقرير انحراف للملفات اليدوية، تسجيل الملف، والقرص ما بيتغيّرش', 'scripts/uitest/folder-tree.mjs'],
  ['الخصوم سجلات حقيقية بأرقام ملف وروابط قضاياهم، وكل اسم بيتكتب زي ما هو (مفيش دمج)', 'scripts/uitest/opponent-records.mjs'],
  ['إشعارات الترخيص: ZXing وllama.cpp وموديل Qwen — كل واحد بترخيصه ورابطه', 'scripts/uitest/notices-licenses.ts'],
  ['الربط على الكمبيوتر: البوابة فيها العنوان والكود والربط، مفيش زرار كاميرا، مفيش شغل قبل الربط، وكود صحيح بيفتح البرنامج — والتليفون بخاناته', 'scripts/uitest/pairing-form.mjs'],
  ['شجرة الملفات من شاشة القضايا مش من الشريط الجانبي، وبتفتح وتعرض «قضايا الخصوم المشتركة»', 'scripts/uitest/folder-tree-capture.mjs'],
  ['مسار البيانات بجسر Tauri (من غير getAllData): البرنامج بيفتح، بيقرا المخزن، وسجل جديد بيظهر بعد إعادة التحميل', 'scripts/uitest/tauri-data-path.mjs'],
  ['«افتح المجلد» من شاشة القضايا: المسار بيجي من سجل القضية — خصم واحد → مجلد الخصم، مشتركة → «قضايا الخصوم المشتركة»', 'scripts/uitest/case-folder-open.mjs'],
  ['المخزن على قرص المكتب مقفول بمفتاح ويندوز: سجل بيتكتب من البرنامج، الملف بيتفتح على طول، واسم الموكل مش مقروء جوه', 'scripts/tests/store-sealed-at-rest.mjs'],
  ['نسخة Tauri الاحتياطية بعبارة مرور بيكتبها صاحب المكتب: الملف مشفّر، العبارة مش مخزّنة، عبارة غلط بترفض برسالة، والاستعادة بتحفظ المخزن القديم', 'scripts/tests/tauri-backup-password.mjs'],
  ['المسحة الأسبوعية للمصروفات الميدانية على التليفون بس: صف المكتب بيفضل في سجل الخزنة، ومفيش حذف بيتبعت للمكتب', 'scripts/tests/field-sweep-local-only.test.ts'],
  ['الفرع اللي اتدفع فعلًا هو اللي بيتسمى: رأس الريموت = الكوميت اللي عندنا، ومفيش عيب معروف مفتوح قبل التسليم', 'scripts/tests/branch-pushed-is-the-branch-named.mjs'],
  ['مفيش اختبار بيدوّر على الحاجة الغلط: كل hasText جنبه exact، وكل قاعدة بتطبع سطر إثبات بنفسها', 'scripts/tests/rules-prove-themselves.mjs'],
  ['كل صفحة بيفتحها الغلاف موجودة في الحزمة: شاشة الإعداد مش بتقع على صفحة «تعذّر فتح المكتب»', 'scripts/tests/shell-pages-exist.mjs'],
];

// --from N / --to M: نطاق قواعد (للتحقق على دفعتين لما المصفوفة تطول).
const fromArg = process.argv.indexOf('--from');
const fromIndex = fromArg >= 0 ? Math.max(0, Number(process.argv[fromArg + 1] || 1) - 1) : 0;
const toArg = process.argv.indexOf('--to');
const toIndex = toArg >= 0 ? Math.min(rules.length, Number(process.argv[toArg + 1] || rules.length)) : rules.length;
const selected = rules.slice(fromIndex, toIndex);
let failed = 0;
for (const [name, script] of selected) {
  const started = Date.now();
  // على ويندوز مفيش npx كملف تنفيذي مباشر (npx.cmd) — النداء العادي كان
  // بيرجع فوراً ويفشل قواعد .ts كلها من غير سبب ظاهر. بنستخدم tsx من node_modules.
  // tsx بيتشغل بـnode نفسه (مش .cmd) — ده بيشتغل على ويندوز ولينكس بنفس الشكل.
  // السكربت ممكن يبقى معاه وسائط (زي --only=1,4) — بنفصلهم عن المسار.
  const [scriptPath, ...scriptArgs] = String(script).split(/\s+/).filter(Boolean);
  const isTs = scriptPath.endsWith('.ts');
  const tsxCli = path.join(officeRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const runner = process.execPath;
  const args = isTs ? [tsxCli, scriptPath, ...scriptArgs] : [scriptPath, ...scriptArgs];
  const res = spawnSync(runner, args, { encoding: 'utf8', timeout: 240000 });
  const out = `${res.stdout || ''}${res.stderr || ''}`;
  const ok = res.status === 0;
  if (!ok) failed += 1;
  const lines = out.trim().split('\n').filter(Boolean);
  const tail = lines.slice(-2).join(' | ');
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${Date.now() - started}ms)${ok ? '' : '  → ' + tail.slice(0, 300)}`);
  // سطر واحد مش كفاية لما القاعدة تفشل: بنطبع آخر 15 سطر من مخرجات الاختبار
  // نفسه، عشان السبب يبقى في اللوج مش في التخمين.
  if (!ok) {
    for (const line of lines.slice(-15)) console.log('      | ' + line.slice(0, 400));
  }
}
console.log(failed === 0 ? `RULES_MATRIX_OK ${selected.length}/${rules.length}` : `RULES_MATRIX_FAILED ${failed}/${selected.length} (from ${fromIndex + 1})`);
process.exit(failed === 0 ? 0 : 1);
