/**
 * تنبيهات الجلسات المحلية: الجدول بيتحسب من جلسات التليفون نفسه، من غير أي
 * اتصال بالمكتب. الاختبار بيتأكد من المواعيد الافتراضية (8 مساءً الليلة اللي
 * قبل، و8 صباح يوم الجلسة)، ومن إن الإعداد بيغيّرها، ومن إن الملغي والمؤرشف
 * والمرفوض ما بيدخلوش الجدول.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const requireCjs = createRequire(import.meta.url);
// الملف TypeScript — بنشغّله بـtsx، فبنستورده مباشرة.
import { buildLocalAgendaPlan, DEFAULT_REMINDER_SETTINGS } from '../../src/lib/sessionReminders';

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) { failures += 1; console.log(`FAIL  ${name} — متوقع ${JSON.stringify(expected)}، طلع ${JSON.stringify(actual)}`); }
  else console.log(`PASS  ${name} — ${JSON.stringify(actual)}`);
}

const sessions = [
  { id: 'sess-1', date: '2026-12-20', status: 'قيد النظر', client: 'موكل', caseNo: '123' },
];

const plan = buildLocalAgendaPlan(sessions, DEFAULT_REMINDER_SETTINGS);
check('جلسة واحدة بتعمل تذكيرين', plan.length, 2);
check('تذكير الليلة اللي قبل الساعة 20:00', plan[0], { sessionId: 'sess-1', date: '2026-12-20', clock: '20:00', morning: false });
check('تذكير صباح يوم الجلسة الساعة 08:00', plan[1], { sessionId: 'sess-1', date: '2026-12-20', clock: '08:00', morning: true });

const custom = buildLocalAgendaPlan(sessions, { ...DEFAULT_REMINDER_SETTINGS, nightBefore: '21:30', sameDay: '07:15' });
check('الإعداد بيغيّر المواعيد', custom.map((r: any) => r.clock), ['21:30', '07:15']);

check('التنبيهات مقفولة = جدول فاضي', buildLocalAgendaPlan(sessions, { ...DEFAULT_REMINDER_SETTINGS, enabled: false }).length, 0);
check('وقت مش على شكله = جدول فاضي', buildLocalAgendaPlan(sessions, { ...DEFAULT_REMINDER_SETTINGS, sameDay: '8:00' }).length, 0);

const dismissed = { 'sess-sess-1-2026-12-20-night_before': true };
check('تذكير اتقفل ما بيرجعش', buildLocalAgendaPlan(sessions, DEFAULT_REMINDER_SETTINGS, dismissed as any).map((r: any) => r.morning), [true]);

const skipped = [
  { id: 'sess-2', date: '2026-12-21', status: 'ملغاة' },
  { id: 'sess-3', date: '2026-12-22', status: 'تمت' },
  { id: 'sess-4', date: '2026-12-23', isArchived: true },
  { id: 'sess-5', date: '2026-12-24', isDeleted: true },
  { id: 'sess-6', date: 'مش تاريخ' },
];
check('الملغي والمؤرشف والمحذوف والتاريخ الغلط ما بيدخلوش', buildLocalAgendaPlan(skipped, DEFAULT_REMINDER_SETTINGS).length, 0);

const many = buildLocalAgendaPlan(
  [{ id: 'a', date: '2026-12-25' }, { id: 'b', date: '2026-12-24' }],
  DEFAULT_REMINDER_SETTINGS
);
check('الجدول مرتب بالتاريخ', many.map((r: any) => r.date), ['2026-12-24', '2026-12-24', '2026-12-25', '2026-12-25']);

// البند اللي المطلوب إثباته: التنبيه محلي بالكامل — مفيش أي نداء للمكتب في الملف.
const source = fs.readFileSync(path.join(process.cwd(), 'src/lib/sessionReminders.ts'), 'utf8');
check('مفيش نداء شبكة في مسار التنبيه', /fetch\s*\(|\/api\//.test(source), false);
check('مفيش اعتماد على hubClient', /hubClient/.test(source), false);

if (failures > 0) { console.log(`\n${failures} فشل`); process.exitCode = 1; }
else console.log('\nALL PASS  تنبيهات الجلسات بتتحسب محلياً بمواعيدها الافتراضية والإعداد بيغيّرها');
