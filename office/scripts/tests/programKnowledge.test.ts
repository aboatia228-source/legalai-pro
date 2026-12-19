/**
 * معرفة المستشار بالبرنامج: الأسئلة الشائعة عن الشاشات والصلاحيات لازم تتعرّف
 * عليها وتتجاوب من حقائق البرنامج، مش من الموسوعة القانونية.
 */
import { isProgramQuestion, findProgramFacts, buildProgramContext } from '../../src/lib/program/programKnowledge';

let failures = 0;
const check = (name: string, ok: boolean, detail: unknown) => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + JSON.stringify(detail) : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${JSON.stringify(detail)}`); }
};

const programQuestions = [
  'منين أقفل صلاحية المالية لمحامي؟',
  'مدير الفرع مايشوفش إيه؟',
  'إزاي أضيف مستخدم وأربط له تليفونه؟',
  'التنبيهات بتتظبط من فين؟',
  'البرنامج بيشتغل من غير نت؟',
];
programQuestions.forEach((q) => {
  check(`سؤال برنامج: ${q}`, isProgramQuestion(q), findProgramFacts(q, 1).map((f) => f.id));
});

const legalQuestion = 'ما هي مدة الطعن بالنقض في الأحكام المدنية؟';
check('سؤال قانوني مش سؤال برنامج', !isProgramQuestion(legalQuestion), null);

const branch = findProgramFacts('مدير الفرع مايشوفش إيه؟', 1)[0];
check('سؤال مدير الفرع بيروح لحقيقة صلاحياته', branch?.id === 'branch-manager-limits', branch?.id);
check('الحقيقة بتقول الشاشة', Boolean(branch?.screen && branch.screen.length > 3), branch?.screen);

const pair = findProgramFacts('إزاي أضيف مستخدم وأربط له تليفونه؟', 1)[0];
check('سؤال إضافة مستخدم وربط بيروح لخطواته', pair?.id === 'add-user-pair-phone', pair?.id);

const ctx = buildProgramContext('منين أقفل صلاحية المالية لمحامي؟');
check('السياق فيه الشاشة وقاعدة عدم الاختراع', ctx.includes('الشاشة:') && ctx.includes('ما تخترعش'), ctx.slice(0, 80));

if (failures > 0) { console.log(`\n${failures} فشل`); process.exitCode = 1; }
else console.log('\nPROGRAM_KNOWLEDGE_OK — المستشار بيعرف يفرّق سؤال البرنامج عن سؤال القانون');
