/**
 * قفل الصلاحية على كل الأقسام (17): لكل قسم — مفتاح مخزنه على الجهاز بيتفضّى
 * لما القسم يتقفل، وباقي الأقسام ما تتأثرش. قسم قسم بسطر، والعدّاد قبل وبعد.
 * الأقسام اللي مالهاش مجموعة بيانات بتتسمّى صريح.
 */
import { pruneClosedModuleCaches, MODULE_CACHE_KEYS } from '../../src/auth/syncScope';

// localStorage صغير للاختبار
const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  get length() { return mem.size; },
};

const SEED: Record<string, any[]> = {
  pro_clients: [{ id: 'c1' }],
  pro_cases: [{ id: 'k1' }],
  pro_sessions: [{ id: 's1' }],
  pro_execution: [{ id: 'e1' }],
  pro_borrowing: [{ id: 'b1' }],
  pro_notes: [{ id: 'n1' }],
  pro_audio_notes: [{ id: 'a1' }],
  pro_review_cases: [{ id: 'r1' }],
  pro_phone_documents: [{ id: 'd1' }],
  pro_scanned_case_documents: [{ id: 'd2' }],
  pro_finance_transactions: [{ id: 'f1', scope: 'office' }, { id: 'f2', scope: 'field' }],
  pro_client_agreed_fees: [{ id: 'g1' }],
  pro_client_settlements: [{ id: 't1' }],
};

const MODULES: Array<{ module: string; label: string; keys: string[]; note?: string }> = [
  { module: 'clients', label: 'الموكلون والملفات الشاملة', keys: ['pro_clients'] },
  { module: 'cases', label: 'ملفات القضايا والدعاوى', keys: ['pro_cases'] },
  { module: 'calendar-sessions', label: 'التقويم الرقمي ورول الجلسات', keys: ['pro_sessions'] },
  { module: 'execution-notices', label: 'الإعلانات والتنفيذ والخبراء', keys: ['pro_execution'] },
  { module: 'borrowing', label: 'تتبع إعارة المستندات والتوكيلات', keys: ['pro_borrowing'] },
  { module: 'notes', label: 'المفكرة وملاحظات القضايا', keys: ['pro_notes', 'pro_audio_notes'] },
  { module: 'review-cases', label: 'قضايا قيد الاطلاع', keys: ['pro_review_cases'] },
  { module: 'case-document-scanner', label: 'مسح مستندات القضايا', keys: ['pro_phone_documents', 'pro_scanned_case_documents'] },
  { module: 'finance', label: 'المالية وحسابات الموكلين', keys: ['pro_finance_transactions', 'pro_client_agreed_fees', 'pro_client_settlements'] },
  { module: 'field-expenses', label: 'المصروفات الميدانية', keys: ['pro_finance_transactions'], note: 'سجلات scope=field جوه مجموعة المالية — بيتشال الميداني بس والمالية بتفضل' },
  { module: 'dashboard', label: 'الرئيسية وبطاقة المحامي', keys: [], note: 'شاشة محسوبة من باقي الأقسام — مفيش مجموعة بيانات خاصة بيها' },
  { module: 'ai-assistant', label: 'الذكاء الصناعي القضائي', keys: [], note: 'الموسوعة والموديل جوّه البرنامج — مفيش بيانات حساب على الجهاز' },
  { module: 'gov-browser', label: 'المتصفح الحكومي والنيابة', keys: [], note: 'مفيش مجموعة بيانات — كوكيز التصفح مش سجلات مكتب' },
  { module: 'encyclopedia', label: 'مفاتيح الإجراءات والموسوعة', keys: [], note: 'نفس بيانات المستشار — مفيش مجموعة على الجهاز' },
  { module: 'settings', label: 'إعدادات المستخدم والواجهة', keys: [], note: 'إعدادات محلية مش سجلات عمل — القفل بيمنع الشاشة' },
  { module: 'users-sync', label: 'المستخدمون والمزامنة', keys: [], note: 'قائمة المستخدمين بتيجي من المكتب على /api/access/users — مش مخزّنة كمجموعة' },
  { module: 'backup', label: 'النسخ الاحتياطي', keys: [], note: 'مفيش مجموعة على الجهاز — النسخة بتتعمل من مخزن المكتب' },
];

const ALL_MODULES = MODULES.map((m) => m.module);
let failures = 0;

const seedAll = () => {
  mem.clear();
  for (const [k, rows] of Object.entries(SEED)) mem.set(k, JSON.stringify(rows));
};
const count = (key: string) => {
  const raw = mem.get(key);
  if (!raw) return 0;
  try { return JSON.parse(raw).length; } catch { return -1; }
};

console.log('القسم | قبل | بعد القفل | باقي الأقسام اتأثرت؟ | ملاحظة');
for (const entry of MODULES) {
  seedAll();
  const before = entry.keys.map(count);
  const profile = {
    uid: 'u_bm1', email: 'bm1@x.example', role: 'branch_manager' as const, branchId: 'main', disabled: false,
    modules: ALL_MODULES.filter((m) => m !== entry.module),
  };
  const cleared = pruneClosedModuleCaches(profile as any);
  const after = entry.keys.map(count);
  const others = Object.entries(SEED)
    .filter(([k]) => !entry.keys.includes(k))
    .filter(([k, rows]) => count(k) !== rows.length)
    .map(([k]) => k);
  const clearedThis = cleared.includes(entry.module);

  if (entry.keys.length === 0) {
    console.log(`${entry.label} | — | — | ${others.length ? 'أيوه: ' + others.join(',') : 'لأ'} | ${entry.note}`);
    if (others.length) failures += 1;
    continue;
  }

  // المالية: صفوف المكتب بتتشال، وصفوف المصروفات الميدانية بتفضل (قسمها مفتوح)
  const ok = entry.module === 'field-expenses'
    ? after[0] === before[0] - 1 && count('pro_finance_transactions') >= 1
    : entry.module === 'finance'
    ? after[0] === 1 && after[1] === 0 && after[2] === 0
    : after.every((n) => n === 0) && before.some((n) => n > 0);
  if (!ok || !clearedThis || others.length) failures += 1;
  console.log(`${entry.label} | ${JSON.stringify(before)} | ${JSON.stringify(after)} | ${others.length ? 'أيوه: ' + others.join(',') : 'لأ'} | ${ok && clearedThis && !others.length ? 'تمام' : 'فشل'}${entry.note ? ' — ' + entry.note : ''}`);
}

// الحالة اللي المستخدم قالها بالحرف: المالية مقفولة والمصروفات الميدانية مفتوحة
seedAll();
const financeClosed = pruneClosedModuleCaches({
  uid: 'u_bm1', email: 'bm1@x.example', role: 'branch_manager' as const, branchId: 'main', disabled: false,
  modules: ALL_MODULES.filter((m) => m !== 'finance'),
} as any);
const financeRows = JSON.parse(mem.get('pro_finance_transactions') || '[]');
const fieldKept = financeRows.filter((r: any) => String(r.scope).includes('field')).length;
const officeKept = financeRows.filter((r: any) => !String(r.scope).includes('field')).length;
console.log(`المالية مقفولة والميداني مفتوح: office=${officeKept} (لازم 0) | field=${fieldKept} (لازم 1) | اتأثر: ${financeClosed.join(',')}`);
if (officeKept !== 0 || fieldKept !== 1) { console.log('FAIL  صفوف الميداني اتشالت مع قفل المالية'); failures += 1; }
else console.log('PASS  قفل المالية شال صفوف المكتب وساب صفوف الميداني');

// والعكس: الميداني مقفول والمالية مفتوحة
seedAll();
pruneClosedModuleCaches({
  uid: 'u_bm1', email: 'bm1@x.example', role: 'branch_manager' as const, branchId: 'main', disabled: false,
  modules: ALL_MODULES.filter((m) => m !== 'field-expenses'),
} as any);
const rows2 = JSON.parse(mem.get('pro_finance_transactions') || '[]');
const field2 = rows2.filter((r: any) => String(r.scope).includes('field')).length;
const office2 = rows2.filter((r: any) => !String(r.scope).includes('field')).length;
console.log(`الميداني مقفول والمالية مفتوحة: office=${office2} (لازم 1) | field=${field2} (لازم 0)`);
if (office2 !== 1 || field2 !== 0) { console.log('FAIL  قفل الميداني مسح صفوف المالية'); failures += 1; }
else console.log('PASS  قفل الميداني شال صفوفه وساب صفوف المالية');

// الأقسام اللي ليها مجموعة لازم تكون كلها معرّفة في الخريطة
const mapped = Object.keys(MODULE_CACHE_KEYS);
for (const entry of MODULES) {
  if (entry.keys.length && !mapped.includes(entry.module) && entry.module !== 'field-expenses') {
    console.log(`FAIL  ${entry.module} مش في MODULE_CACHE_KEYS`);
    failures += 1;
  }
}

console.log('');
if (failures > 0) { console.log(`${failures} قسم مش مظبوط`); process.exitCode = 1; }
else console.log('ALL_SECTIONS_LOCK_OK — كل قسم ليه مجموعة بيانات بيتفضّى عند القفل، والباقي ما بيتأثرش');
