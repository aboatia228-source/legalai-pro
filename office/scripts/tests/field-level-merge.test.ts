/**
 * الدمج على مستوى الحقل — على المسار الحقيقي (mergeStore).
 * جهازين عدّلوا حقلين مختلفين: الاتنين بيتطبقوا. نفس الحقل: تعارض على الحقل ده
 * وحده وباقي الحقول بتتطبق. وكل تعديل بيتسجل في أثر الحقل: مين وامتى ومن أي جهاز.
 */
import assert from 'node:assert/strict';
import { mergeStore } from '../../src/core/authority/merge';

const baseSession: any = {
  id: 's1', caseId: 'k1', subject: 'موضوع أصلي', notes: 'ملاحظات أصلية', date: '2027-01-10',
  branchId: 'main', version: 1, updatedAt: 1000, updated_at: new Date(1000).toISOString(),
};
const store = () => ({ sessions: [{ ...baseSession }], reviews: [], editBases: {} });
const push = (incoming: any, deviceId: string) => mergeStore(
  store() as any,
  { sessions: [{ ...incoming, __base: baseSession }] } as any,
  { deviceId, isOffice: false, at: new Date(2000).toISOString(), authorUid: 'u_a' } as any,
);
const rowOf = (s: any) => (s.sessions as any[]).find((r) => r.id === 's1');

// ١) جهاز أ عدّل «الموضوع» بس.
const a = push({ ...baseSession, subject: 'موضوع أ' }, 'dev_a');
assert.equal(rowOf(a.store).subject, 'موضوع أ', 'تعديل الحقل ما اتطبقش');
assert.equal(a.report.underReview.length, 0, 'تعديل حقل واحد دخل المراجعة');

// ٢) جهاز ب عدّل «الملاحظات» بس من نفس الأساس: يتطبق، والموضوع بتاع أ يفضل.
const storeAfterA = { ...a.store, reviews: a.store.reviews, editBases: a.store.editBases };
const b = mergeStore(storeAfterA as any, { sessions: [{ ...baseSession, notes: 'ملاحظات ب', __base: baseSession }] } as any,
  { deviceId: 'dev_b', isOffice: false, at: new Date(3000).toISOString(), authorUid: 'u_b' } as any);
assert.equal(rowOf(b.store).notes, 'ملاحظات ب', 'تعديل الملاحظات ما اتطبقش');
assert.equal(rowOf(b.store).subject, 'موضوع أ', 'الموضوع اللي عدّله أ اتغيّر');
assert.equal(b.report.underReview.length, 0, 'حقلين مختلفين اتحسبوا تعارض');

// ٣) نفس الحقل من جهاز تالت: تعارض على «الموضوع» بس.
const storeAfterB = { ...b.store, reviews: b.store.reviews, editBases: b.store.editBases };
const c = mergeStore(storeAfterB as any, { sessions: [{ ...baseSession, subject: 'موضوع ج', __base: baseSession }] } as any,
  { deviceId: 'dev_c', isOffice: false, at: new Date(4000).toISOString(), authorUid: 'u_c' } as any);
assert.equal(rowOf(c.store).subject, 'موضوع أ', 'الحقل المتعارض اتغيّر من غير قرار');
assert.equal(rowOf(c.store).notes, 'ملاحظات ب', 'الملاحظات اتغيّرت من غير قرار');
const review = (c.store.reviews as any[]).find((r) => r.id === 's1' && r.status === 'open');
assert.ok(review, 'مفيش بند اعتماد للحقل المتعارض');
assert.deepEqual((review as any).conflictFields, ['subject'], `حقول التعارض: ${JSON.stringify((review as any).conflictFields)}`);

// ٤) الأثر لكل حقل.
const audit = (rowOf(b.store).fieldAudit || []) as any[];
const notesEntry = audit.find((x) => x.field === 'notes');
assert.ok(notesEntry, 'مفيش أثر لتعديل الملاحظات');
assert.equal(notesEntry.deviceId, 'dev_b');
assert.ok(notesEntry.at && notesEntry.uid, 'الأثر ناقص وقت أو مستخدم');

// ٥) من غير أساس مفيش دمج حقل بحقل: الصف بيتطبق كوحدة، ومفيش تعارض على حقل.
const d = mergeStore(store() as any, { sessions: [{ ...baseSession, subject: 'بدون أساس' }] } as any,
  { deviceId: 'dev_d', isOffice: false, at: new Date(5000).toISOString() } as any);
assert.equal(rowOf(d.store).subject, 'بدون أساس', 'التعديل من غير أساس ما اتطبقش');
assert.equal((d.store.reviews as any[]).length, 0, 'فتح تعارض من غير أساس');

console.log('FIELD_LEVEL_MERGE_UNIT_OK');
