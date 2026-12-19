/**
 * الدمج على مستوى الحقل (قرار محمد 12:15):
 * - جهازين عدّلوا حقلين مختلفين في نفس السجل: الاتنين بيتطبقوا، ومفيش تعارض.
 * - نفس الحقل من الاتنين: تعارض واحد على الحقل ده، وباقي الحقول بتتطبق.
 * - من غير أساس التعديل: مفيش دمج حقل بحقل (قاعدة السجل زي ما هي).
 * - الأثر بيتسجل لكل حقل: مين، امتى، من أي جهاز.
 */
import assert from 'node:assert/strict';
import { applyVersionGuard } from '../../src/server/syncMerge';

const baseSession = {
  id: 's1', caseId: 'k1', subject: 'موضوع أصلي', notes: 'ملاحظات أصلية', date: '2027-01-10',
  version: 1, updatedAt: 1000, updated_at: new Date(1000).toISOString(),
};
const store = () => ({ sessions: [{ ...baseSession }] });
const push = (incoming: any, deviceId: string, base?: any) => {
  const data = { sessions: [{ ...incoming, ...(base ? { __base: base } : {}) }] };
  return applyVersionGuard(store() as any, data as any, deviceId, 'u_a', {});
};

// ١) جهاز أ عدّل «الموضوع» بس.
const a = push({ ...baseSession, subject: 'موضوع أ' }, 'dev_a', baseSession);
assert.equal(a.conflicts.length, 0, 'تعارض مش متوقع في تعديل حقل واحد');
assert.equal(a.accepted, 1, 'تعديل جهاز أ ما اتطبقش');
assert.equal((a.data.sessions as any[])[0].subject, 'موضوع أ');

// ٢) جهاز ب عدّل «الملاحظات» بس، على نفس الأساس: لازم يتطبق من غير تعارض.
const b = push({ ...baseSession, notes: 'ملاحظات ب' }, 'dev_b', baseSession);
assert.equal(b.conflicts.length, 0, 'حقلين مختلفين اتحسبوا تعارض');
assert.equal((b.data.sessions as any[])[0].notes, 'ملاحظات ب');
assert.equal((b.data.sessions as any[])[0].subject, 'موضوع أصلي', 'الحقل التاني اتغيّر من غير ما حده يعدله');

// ٣) نفس الحقل من الاتنين: تعارض واحد على «الموضوع» فقط.
const stored = { sessions: [{ ...baseSession, subject: 'موضوع أ' }] };
const c = applyVersionGuard(stored as any, { sessions: [{ ...baseSession, subject: 'موضوع ب', notes: 'ملاحظات ب', __base: baseSession }] } as any, 'dev_b', 'u_a', {});
assert.equal(c.conflicts.length, 1, `عدد التعارضات ${c.conflicts.length}`);
assert.equal(c.conflicts[0].field, 'subject', `الحقل ${c.conflicts[0].field}`);
assert.equal(c.conflicts[0].existingValue, 'موضوع أ');
assert.equal(c.conflicts[0].incomingValue, 'موضوع ب');
const mergedRow = (c.data.sessions as any[])[0];
assert.equal(mergedRow.subject, 'موضوع أ', 'الحقل المتعارض اتغيّر من غير قرار');
assert.equal(mergedRow.notes, 'ملاحظات ب', 'الحقل التاني ما اتطبقش');

// ٤) الأثر لكل حقل.
const audit = Array.isArray(mergedRow.fieldAudit) ? mergedRow.fieldAudit : [];
const notesEntry = audit.find((x: any) => x.field === 'notes');
assert.ok(notesEntry, 'مفيش أثر لتعديل الملاحظات');
assert.equal(notesEntry.deviceId, 'dev_b');
assert.ok(notesEntry.at && notesEntry.uid, 'الأثر ناقص وقت أو مستخدم');

// ٥) من غير أساس: مفيش دمج حقل بحقل.
const d = push({ ...baseSession, subject: 'بدون أساس', updatedAt: 2000, updated_at: new Date(2000).toISOString() }, 'dev_a');
assert.equal(d.conflicts.length, 1, 'قاعدة السجل ما اشتغلتش من غير أساس');
assert.equal(d.conflicts[0].field, undefined, 'اتحسب تعارض حقل من غير أساس');

console.log('FIELD_LEVEL_MERGE_UNIT_OK');
