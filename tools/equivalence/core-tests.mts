import { decideDirection, mergeStore, decideReview, decideRowWinner, decidePullApply } from '../../src/core/authority/merge';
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

// 4. two devices editing the same record: neither edit is applied, both go to review
const base5 = seed.clients[5];
const editedA = { ...base5, name: 'edited by phone 1', updated_at: T.t1 };
const editedB = { ...base5, name: 'edited by phone 2', updated_at: T.t1 };
const a = mergeStore(seed, { clients: [editedA] }, { deviceId: 'mob_1', at: T.t1 });
check('a lone device edit is applied', a.store.clients.find((c: any) => c.id === base5.id)?.name === 'edited by phone 1');
const b = mergeStore(a.store, { clients: [editedB] }, { deviceId: 'mob_2', at: T.t1 });
const afterBoth = b.store.clients.find((c: any) => c.id === base5.id)?.name;
const openReviews = (b.store.reviews || []).filter((r: any) => r.status === 'open');
check('neither competing edit is applied', afterBoth === base5.name, afterBoth);
check('exactly one review item is opened', openReviews.length === 1, openReviews.length);
check('the review carries both versions', openReviews[0]?.candidates?.length === 2 && openReviews[0].candidates.map((c: any) => c.row.name).sort().join('|') === 'edited by phone 1|edited by phone 2', openReviews[0]?.candidates);
check('the review carries the office record it started from', openReviews[0]?.baseRow?.name === base5.name);
check('both devices are told their edit is under review', b.report.underReview.filter((u) => u.id === base5.id).map((u) => u.deviceId).sort().join(',') === 'mob_1,mob_2', b.report.underReview);

// 4a. approving one applies exactly that one
const approved = decideReview(b.store, 'clients', base5.id, { approveDeviceId: 'mob_2' });
check('approving the second device applies its version', approved.store.clients.find((c: any) => c.id === base5.id)?.name === 'edited by phone 2');
check('the review closes as approved for that device', approved.item?.status === 'approved' && approved.item?.decidedDeviceId === 'mob_2');

// 4b. rejecting both leaves the office record exactly as it was
const rejected = decideReview(b.store, 'clients', base5.id, { rejectBoth: true });
check('rejecting both restores the office record', rejected.store.clients.find((c: any) => c.id === base5.id)?.name === base5.name);
check('the review closes as rejected', rejected.item?.status === 'rejected');
check('nothing else about the record moved', JSON.stringify(rejected.store.clients.find((c: any) => c.id === base5.id)) === JSON.stringify(base5));

// 4c. the office's own edit is not a conflict with itself
const officeEdit = mergeStore(b.store, { clients: [{ ...base5, name: 'edited at the office', updated_at: T.t1 }] }, { deviceId: 'pc_local', isOffice: true, at: T.t1 });
check('an office edit applies while a review is open', officeEdit.store.clients.find((c: any) => c.id === base5.id)?.name === 'edited at the office');
check('and settles the review instead of opening another', (officeEdit.store.reviews || []).every((r: any) => r.status !== 'open'));

// 4d. a device editing again while under review joins the same review
const again = mergeStore(b.store, { clients: [{ ...base5, name: 'phone 1 tries again', updated_at: T.t1 }] }, { deviceId: 'mob_1', at: T.t1 });
check('a repeat edit from the same device does not open a second review', (again.store.reviews || []).filter((r: any) => r.status === 'open').length === 1);

// 5. a deletion wins over a stale row from a device
const deleted = mergeStore(seed, { deletedIds: { [seed.clients[0].id]: T.t1 } });
const stale = mergeStore(deleted.store, { clients: [seed.clients[0]] });
const staleRow = stale.store.clients.find((c: any) => c.id === seed.clients[0].id);
check('a deleted client is not resurrected by a stale push', !staleRow || (staleRow.is_deleted === true && staleRow.isDeleted === true), staleRow);
check('and a stale push cannot clear the deletion mark', staleRow?.deletedAt === T.t1, staleRow?.deletedAt);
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

// 7. حكم الصف الواحد: نفس القاعدة اللي الدمج الكامل بيستخدمها
check('a new row is applied', decideRowWinner(null, { id: 'x' }).applyRemote);
check('an identical row changes nothing', decideRowWinner({ id: 'x', version: 2, name: 'a' }, { id: 'x', version: 2, name: 'a' }).reason === 'identical');
check('a higher version wins', decideRowWinner({ id: 'x', version: 1, name: 'a' }, { id: 'x', version: 3, name: 'b' }).applyRemote);
check('a lower version never overwrites', !decideRowWinner({ id: 'x', version: 3, name: 'a' }, { id: 'x', version: 1, name: 'b' }).applyRemote);
check('the same version with different content takes the office copy', decideRowWinner({ id: 'x', version: 2, name: 'a' }, { id: 'x', version: 2, name: 'b' }).applyRemote);

// 8. على الجهاز: تعديل لسه مرفوع مايتغطّاش بسحب أحدث
const localEdit = { id: 'c9', version: 1, name: 'تعديل الميدان', updatedAt: 2000 };
const officeOld = { id: 'c9', version: 3, name: 'نسخة المكتب القديمة', updatedAt: 1000 };
check('a pending local edit is kept on screen', !decidePullApply({ local: localEdit, remote: officeOld, pendingIds: ['c9'] }).applyRemote);
check('and the reason is named', decidePullApply({ local: localEdit, remote: officeOld, pendingIds: ['c9'] }).reason === 'pending-local-edit');
check('a pending edit is not overwritten even by a higher version', !decidePullApply({ local: localEdit, remote: { ...officeOld, version: 4 }, pendingIds: ['c9'] }).applyRemote);
check('once the office has settled it, the higher version lands', decidePullApply({ local: localEdit, remote: { ...officeOld, version: 4 }, pendingIds: [] }).applyRemote);
check('a row with no pending edit follows the version rule', decidePullApply({ local: localEdit, remote: officeOld, pendingIds: [] }).applyRemote);
check('an identical row changes nothing even when pending', !decidePullApply({ local: localEdit, remote: { ...localEdit }, pendingIds: ['c9'] }).applyRemote);

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
