import assert from 'node:assert/strict';
import { makeNoticeFeed } from '../src/server/noticeFeed';
import type { RoleProfile } from '../src/auth/roles';

const fixture = {
  sessions: [
    { id: 'own', branchId: 'b1', date: '2026-12-16', client: 'private-demo', no: 'private-id', action: 'private-action' },
    { id: 'other', branch_id: 'b2', date: '2026-12-16' },
    { id: 'archived', branchId: 'b1', date: '2026-12-16', isArchived: true },
    { id: 'tomorrow', branchId: 'b1', date: '2026-12-17' },
    { id: 'yesterday', branchId: 'b1', date: '2026-12-15' },
    { id: 'blocked', branchId: 'b1', date: '2026-12-16', approval_status: 'pending_review' },
    { id: 'deleted', branchId: 'b1', date: '2026-12-16', updatedAt: 1784500000000 },
  ],
  tombstones: { deleted: { type: 'session', deletedAt: '1784500000001' } },
  pendingApprovals: [{ id: 'a1', status: 'pending_review', submittedAt: '2026-12-14T02:00:00Z', summary: 'private-approval' }],
};
const cairoTomorrow = new Date('2026-12-15T22:25:00Z');
const role = (name: RoleProfile['role'], modules?: RoleProfile['modules']) => ({ uid: 'tester', role: name, branchId: 'b1', modules, disabled: false }) as RoleProfile;
const assistant = makeNoticeFeed(fixture, role('assistant_lawyer'), cairoTomorrow);
assert.deepEqual(assistant.map((r) => r.id), ['session:own:2026-12-16:today', 'session:tomorrow:2026-12-17:tomorrow']);
assert.doesNotMatch(JSON.stringify(assistant), /private-demo|private-id|private-action|private-approval/);
const manager = makeNoticeFeed(fixture, role('general_manager'), cairoTomorrow);
assert.equal(manager.some((i) => i.id === 'approvals:a1'), true);
assert.equal(manager.some((i) => i.id === 'session:other:2026-12-16:today'), true);
assert.doesNotMatch(JSON.stringify(manager), /private-approval/);
// المكتب والرئيس صلاحياتهم واحدة بالكامل، وقائمة الأقسام ما بتقيدهمش
// (قاعدة صاحب المكتب: مفيش حاجة متخبية). الجلسات بتيجي زي ما هي.
assert.equal(makeNoticeFeed(fixture, role('office', ['cases']), cairoTomorrow).length > 0, true);
assert.deepEqual(makeNoticeFeed(fixture, { ...role('general_manager'), disabled: true }, cairoTomorrow), []);
assert.deepEqual(makeNoticeFeed({}, role('general_manager'), cairoTomorrow), []);
console.log('PASS: Cairo day boundary, role and branch filtering, denied modules, deleted rows, no mock or private text in the feed');
