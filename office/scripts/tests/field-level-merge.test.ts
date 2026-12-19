/**
 * تعديلات الأجهزة على مستوى الحقل — على المسار الحقيقي (mergeStore).
 *
 * القاعدة اللي المستخدم كتبها: كل تعديل من أي جهاز بيدخل قائمة الاعتماد،
 * المكتب بيخدم نسخته لحد ما يقرر، والمرشح بيتعرض حقل بحقل (القديم ← الجديد)
 * باسم صاحبه. جهازين عدّلوا حقلين مختلفين: الاتنين بيظهروا في نفس البند
 * بحقولهم، ومفيش حقل بيتطبق قبل القرار. جهازين على نفس الحقل: الحقل ده
 * بيبان عند الاتنين، والمكتب بيختار واحد.
 */
import assert from 'node:assert/strict';
import { mergeStore, decideReview } from '../../src/core/authority/merge';

const baseSession: any = {
  id: 's1', caseId: 'k1', subject: 'موضوع أصلي', notes: 'ملاحظات أصلية', date: '2027-01-10',
  branchId: 'main', version: 1, updatedAt: 1000, updated_at: new Date(1000).toISOString(),
};
const store = () => ({ sessions: [{ ...baseSession }], reviews: [], editBases: {} });
const push = (incoming: any, deviceId: string, at = 2000) => mergeStore(
  store() as any,
  { sessions: [{ ...incoming, __base: baseSession }] } as any,
  { deviceId, isOffice: false, at: new Date(at).toISOString(), authorUid: `u_${deviceId}`, authorName: deviceId } as any,
);
const rowOf = (s: any) => (s.sessions as any[]).find((r) => r.id === 's1');
const openOf = (s: any) => (s.reviews as any[]).find((r) => r.id === 's1' && r.status === 'open');

// ١) جهاز أ عدّل «الموضوع»: بيتسجل مرشح، ومفيش حاجة اتطبقت.
const a = push({ ...baseSession, subject: 'موضوع أ' }, 'dev_a');
assert.equal(rowOf(a.store).subject, 'موضوع أصلي', 'تعديل الحقل ما كانش يتطبق قبل الاعتماد');
assert.equal(a.report.underReview.length, 1, 'تعديل جهاز ما دخلش قائمة الاعتماد');
const itemA = openOf(a.store);
assert.ok(itemA, 'مفيش بند اعتماد');
assert.deepEqual(
  itemA.candidates[0].fields?.filter((f: any) => f.field === 'subject'),
  [{ field: 'subject', oldValue: 'موضوع أصلي', newValue: 'موضوع أ' }],
  'الفرق مش مسجل حقل بحقل',
);

// ٢) جهاز ب عدّل «الملاحظات» من نفس الأساس: مرشح تاني في نفس البند، وبرضه
// مفيش حاجة اتطبقت — المكتب لسه بيخدم نسخته.
const storeAfterA = { ...a.store, reviews: a.store.reviews, editBases: a.store.editBases };
const b = mergeStore(storeAfterA as any, { sessions: [{ ...baseSession, notes: 'ملاحظات ب', __base: baseSession }] } as any,
  { deviceId: 'dev_b', isOffice: false, at: new Date(3000).toISOString(), authorUid: 'u_b', authorName: 'ب' } as any);
assert.equal(rowOf(b.store).notes, 'ملاحظات أصلية', 'تعديل ب اتطبق قبل القرار');
assert.equal(rowOf(b.store).subject, 'موضوع أصلي', 'الموضوع اتغيّر قبل القرار');
const itemB = openOf(b.store);
assert.equal(itemB.candidates.length, 2, 'المرشحين مش جنب بعض في نفس البند');
const candidateB = itemB.candidates.find((c: any) => c.deviceId === 'dev_b');
assert.deepEqual(
  candidateB.fields?.filter((f: any) => f.field === 'notes'),
  [{ field: 'notes', oldValue: 'ملاحظات أصلية', newValue: 'ملاحظات ب' }],
  'فرق المرشح التاني مش مسجل',
);

// ٣) جهاز ج عدّل نفس حقل «الموضوع»: تلات مرشحين، وحقل الموضوع عند اتنين.
const storeAfterB = { ...b.store, reviews: b.store.reviews, editBases: b.store.editBases };
const c = mergeStore(storeAfterB as any, { sessions: [{ ...baseSession, subject: 'موضوع ج', __base: baseSession }] } as any,
  { deviceId: 'dev_c', isOffice: false, at: new Date(4000).toISOString(), authorUid: 'u_c', authorName: 'ج' } as any);
const itemC = openOf(c.store);
assert.equal(itemC.candidates.length, 3, 'المرشح الثالث مش في نفس البند');
const fieldsWithSubject = itemC.candidates.filter((cand: any) => (cand.fields || []).some((f: any) => f.field === 'subject'));
assert.equal(fieldsWithSubject.length, 2, 'مش واضح إن اتنين عدّلوا نفس الحقل');

// ٤) المكتب يعتمد مرشح أ: بيتطبق هو بالظبط، والباقي بيترفض والجهاز بياخد المعتمد.
const approved = decideReview(c.store, 'sessions', 's1', { approveDeviceId: 'dev_a' });
assert.equal(approved.item?.status, 'approved');
assert.equal(rowOf(approved.store).subject, 'موضوع أ', 'المعتمد مش هو اللي اتطبق');
assert.equal(rowOf(approved.store).notes, 'ملاحظات أصلية', 'حقل تاني اتغيّر مع الاعتماد');
assert.equal(approved.item?.decidedDeviceId, 'dev_a');

// ٥) بوابة الصلاحية: تعديل غير مسموح ما بيدخلش القائمة أصلاً.
const notAllowed = mergeStore(storeAfterB as any, { sessions: [{ ...baseSession, subject: 'غير مسموح', __base: baseSession }] } as any,
  { deviceId: 'dev_x', isOffice: false, canEdit: () => false, at: new Date(5000).toISOString() } as any);
assert.equal((openOf(notAllowed.store) || { candidates: [] }).candidates.length, 2, 'مرشح غير مسموح دخل القائمة');
assert.equal(notAllowed.report.conflicts.length, 1, 'الرفض مش مسجل');

console.log('FIELD_LEVEL_MERGE_UNIT_OK queued=yes per_field_diff=yes two_candidates_same_field=yes approve_applies_one=yes unauthorised=refused');
