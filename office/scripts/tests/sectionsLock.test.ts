/**
 * قفل قسم واحد على حساب المحامي: مفتاح مخزنه بيتفضّى، ومفتاح قسم تاني (هو
 * لسه مفتوح له) بيفضل زي ما هو. الاختبار بيقيس المجموعتين بس، مش كل حاجة على
 * الجهاز — لأن فلترة الملكية للمحامي بتشيل صفوف من مجموعات تانية، والعدّ الكلي
 * كان بيخلط الاتنين ببعض.
 */
import { pruneClosedModuleCaches } from '../../src/auth/syncScope';
import { ALL_MODULES, type RoleProfile } from '../../src/auth/roles';

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  get length() { return mem.size; },
};

const seed = () => {
  mem.clear();
  mem.set('pro_notes', JSON.stringify([{ id: 'n1', created_by_uid: 'u_al1' }]));
  mem.set('pro_cases', JSON.stringify([{ id: 'k1', created_by_uid: 'u_al1' }]));
};
const rows = (key: string) => {
  const raw = mem.get(key);
  if (!raw) return 0;
  try { return (JSON.parse(raw) as any[]).length; } catch { return -1; }
};

const lawyerWithNotesClosed: RoleProfile = {
  uid: 'u_al1',
  email: 'al1@x.example',
  role: 'assistant_lawyer',
  branchId: 'main',
  disabled: false,
  modules: ALL_MODULES.filter((m) => m !== 'notes'),
};

let failures = 0;
seed();
const before = { notes: rows('pro_notes'), cases: rows('pro_cases') };
const touched = pruneClosedModuleCaches(lawyerWithNotesClosed);
const after = { notes: rows('pro_notes'), cases: rows('pro_cases') };

const notesGone = after.notes === 0 && before.notes === 1;
const casesKept = after.cases === before.cases && after.cases === 1;
console.log(`قبل: ${JSON.stringify(before)} | بعد: ${JSON.stringify(after)} | الأقسام اللي اتقفلت: ${touched.join(',') || '—'}`);
if (!notesGone) { console.log('FAIL  صفوف القسم المقفول ما اتشالتش'); failures += 1; }
else console.log('PASS  صفوف القسم المقفول اتشالت');
if (!casesKept) { console.log('FAIL  قسم لسه مفتوح للمحامي اتأثر'); failures += 1; }
else console.log('PASS  القسم اللي لسه مفتوح فضل زي ما هو');
if (!touched.includes('notes')) { console.log('FAIL  القفل ما اتسجلش على قسم المفكرة'); failures += 1; }

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
if (failures > 0) process.exitCode = 1;
