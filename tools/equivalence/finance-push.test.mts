// المالية على جهاز: مايضيعش صف بصمت، ومايتخمّنش دور.
import { resolveFinanceForPush } from '../../src/lib/financePushScope';
let failures = 0;
const check = (n: string, ok: boolean, d?: unknown) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };

const rows = [
  { id: 'i1', type: 'income', amount: 5000, created_by_uid: 'gm1' },
  { id: 'f1', type: 'expense', scope: 'field', amount: 300, created_by_uid: 'law1' },
  { id: 'f2', type: 'expense', scope: 'field', amount: 90, created_by_uid: 'gm1' },
  { id: 'o1', type: 'expense', scope: 'office', amount: 100, created_by_uid: 'gm1' },
];
const gmCache = JSON.stringify({ profile: { role: 'general_manager', uid: 'gm1' } });
const lawyerCache = JSON.stringify({ profile: { role: 'lawyer', uid: 'law1' } });

const gm = resolveFinanceForPush({ rows, isPairedDevice: false, roleCacheRaw: gmCache });
check('a general manager pushes everything', gm.mode === 'all' && gm.rows.length === 4, gm);

const lawyer = resolveFinanceForPush({ rows, isPairedDevice: false, roleCacheRaw: lawyerCache });
check('a lawyer pushes only their own field expenses', lawyer.mode === 'field-only' && lawyer.rows.map((r) => r.id).join(',') === 'f1', lawyer);

const paired = resolveFinanceForPush({ rows, isPairedDevice: true, roleCacheRaw: gmCache });
check('a paired device never pushes office finance', paired.mode === 'field-only' && !paired.rows.some((r) => r.id === 'o1'), paired);

// الحالة اللي كانت بتضيع: كاش الدور تالف
const broken = resolveFinanceForPush({ rows, isPairedDevice: false, roleCacheRaw: '{"profile":{"role":"general_man' });
check('a corrupt role cache refuses instead of guessing', broken.mode === 'refuse' && broken.reason === 'ROLE_CACHE_UNREADABLE', broken);
check('the refusal names the reason in words he can read', broken.mode === 'refuse' && /صلاحية|سجّل|الدخول/.test(broken.message), broken.mode === 'refuse' ? broken.message : null);
check('a refusal sends nothing rather than a wrong subset', broken.mode === 'refuse' && broken.rows.length === 0, broken);

const empty = resolveFinanceForPush({ rows, isPairedDevice: false, roleCacheRaw: null });
check('a missing role cache refuses too, with its own reason', empty.mode === 'refuse' && empty.reason === 'ROLE_CACHE_EMPTY', empty);

// المكتب نفسه: كل المالية بتوصل مخزنه، حتى من غير كاش دور
const office = resolveFinanceForPush({ rows, isPairedDevice: false, roleCacheRaw: null, isOfficeAuthority: true });
check('the office itself pushes every finance row with no role cache at all', office.mode === 'all' && office.rows.length === 4, office);

// ولا صف بيتشال من غير ما يبان
const all = resolveFinanceForPush({ rows, isPairedDevice: false, roleCacheRaw: gmCache });
check('nothing is filtered out for a manager', all.rows.length === rows.length, all.rows.length);

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
