import assert from 'node:assert/strict';
import { classifySyncFailure, describeSyncFailure, OfficeSyncError, requestOfficeSync } from '../src/lib/officeSyncFailure';

const stub = (code: number, data: unknown, content = 'application/json') => async () =>
  new Response(typeof data === 'string' ? data : JSON.stringify(data), { status: code, headers: { 'content-type': content } });
const kinds = [[401, 'auth'], [403, 'permissions'], [404, 'endpoint'], [413, 'payload'], [503, 'server']] as const;
// رسالة المكتب العربي بتظهر زي ما هي (تصميم مقصود: بتقول السبب الحقيقي للجهاز)،
// وأي جسم رد مش JSON (زي صفحة HTML) ما بيوصلش للشاشة خالص.
const officeMessage = 'الجهاز مش مربوط بحساب. اطلب كود ربط جديد من المكتب.';
for (const [code, kind] of kinds) {
  await assert.rejects(requestOfficeSync('/api/sync', {}, stub(code, { error: 'PRIVATE_FIXTURE', message: officeMessage })),
    (e: unknown) => e instanceof OfficeSyncError && classifySyncFailure(e) === kind && describeSyncFailure(e) === officeMessage);
}
await assert.rejects(requestOfficeSync('/api/sync', {}, stub(200, '<html>secret-body</html>', 'text/html')),
  (e: OfficeSyncError) => e.kind === 'endpoint' && !describeSyncFailure(e).includes('secret-body'));
await assert.rejects(requestOfficeSync('/api/sync', {}, stub(200, { success: false })), (e: OfficeSyncError) => e.kind === 'server');
assert.deepEqual(await requestOfficeSync('/api/sync', {}, stub(200, { success: true, sessions: [] })), { success: true, sessions: [] });
assert.equal(classifySyncFailure(new TypeError('Failed to fetch'), true), 'unreachable');
assert.equal(classifySyncFailure(new Error('no route'), false), 'offline');
console.log('PASS: offline/unreachable, bad address/HTML, auth, permissions, oversized request, office message shown, HTML body never shown, and valid sync.');
