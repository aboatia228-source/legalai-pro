import { decideDirection, mergeStore } from '../../src/core/authority/merge';
import { buildSeed } from './scenarios.mjs';

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : '  -> ' + JSON.stringify(detail)}`);
};
const T = { base: '2026-12-15T20:00:00.000Z', t1: '2026-12-15T20:05:00.000Z' };

// 1. a field expense is a disbursement, whatever the device called it
const field = decideDirection({ id: 'f', type: 'income', category: 'انتقالات', scope: 'field' });
check('field expense forced to expense', field.type === 'expense', field);

// 2. direction comes from the category, not from the row's own type
const wrong = decideDirection({ id: 'f', type: 'income', category: 'مصروفات مكتب عمومية' });
check('office expense category beats a wrong type', wrong.type === 'expense', wrong);
const receipt = decideDirection({ id: 'f', type: 'expense', category: 'اتعاب محصلة' });
check('receipt category beats a wrong type', receipt.type === 'income', receipt);
const unknown = decideDirection({ id: 'f', type: 'expense', category: 'حاجة تانية' });
check('an unrecognised category keeps the stored direction', unknown.type === 'expense', unknown);

// 3. a repeat of unchanged content changes nothing
const seed = buildSeed();
const first = mergeStore(seed, { ...seed, clients: seed.clients });
const second = mergeStore(first.store, { ...first.store });
check('repeat is a no-change', second.report.applied.length === 0 && second.report.conflicts.length === 0, second.report);
check('repeat leaves the store identical', JSON.stringify(second.store.clients) === JSON.stringify(first.store.clients));

// 4. two edits from the same base: one lands, the other is reported, not lost
const editedA = { ...seed.clients[5], name: 'edited by phone 1', updated_at: T.t1 };
const editedB = { ...seed.clients[5], name: 'edited by phone 2', updated_at: T.t1 };
const a = mergeStore(seed, { clients: [editedA] });
const b = mergeStore(a.store, { clients: [editedB] });
const keptName = b.store.clients.find((c: any) => c.id === seed.clients[5].id)?.name;
const reported = b.report.conflicts.find((c) => c.id === seed.clients[5].id);
check('the first edit lands', keptName === 'edited by phone 1', keptName);
check('the second edit is reported, not silently dropped', Boolean(reported) && reported?.rejected?.name === 'edited by phone 2', reported);

// 5. a deletion wins over a stale row from a device
const deleted = mergeStore(seed, { deletedIds: { [seed.clients[0].id]: T.t1 } });
const stale = mergeStore(deleted.store, { clients: [seed.clients[0]] });
check('a deleted client is not resurrected by a stale push', !stale.store.clients.some((c: any) => c.id === seed.clients[0].id));
check('the tombstone survives', Boolean(stale.store.tombstones[seed.clients[0].id]));

// 6. direction is decided on the way in, so the stored books are right the first time
const pushed = mergeStore(seed, {
  financeTransactions: [
    { id: 'f_field_x', type: 'income', category: 'انتقالات', scope: 'field', amount: 300, updated_at: T.t1 },
    { id: 'f_wrong_x', type: 'income', category: 'مصروفات مكتب عمومية', amount: 700, updated_at: T.t1 },
  ],
});
const stored = pushed.store.financeTransactions.filter((f: any) => f.id.startsWith('f_field_x') || f.id.startsWith('f_wrong_x'));
check('a field expense is stored as an expense', stored.find((f: any) => f.id === 'f_field_x')?.type === 'expense', stored);
check('a mislabelled office expense is stored as an expense', stored.find((f: any) => f.id === 'f_wrong_x')?.type === 'expense', stored);

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
