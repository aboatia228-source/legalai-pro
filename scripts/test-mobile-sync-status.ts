import assert from 'node:assert/strict';
import { classifySyncFailure, describeSyncFailure, OfficeSyncError, requestOfficeSync } from '../src/lib/officeSyncFailure';

const stub = (code: number, data: unknown, content = 'application/json') => async () =>
  new Response(typeof data === 'string' ? data : JSON.stringify(data), { status: code, headers: { 'content-type': content } });
const kinds = [[401, 'auth'], [403, 'permissions'], [404, 'endpoint'], [413, 'payload'], [503, 'server']] as const;
for (const [code, kind] of kinds) {
  await assert.rejects(requestOfficeSync('/api/sync', {}, stub(code, { error: 'PRIVATE_FIXTURE', message: 'mock sensitive record' })),
    (e: unknown) => e instanceof OfficeSyncError && classifySyncFailure(e) === kind && !describeSyncFailure(e).includes('mock sensitive'));
}
await assert.rejects(requestOfficeSync('/api/sync', {}, stub(200, '<html>', 'text/html')), (e: OfficeSyncError) => e.kind === 'endpoint');
await assert.rejects(requestOfficeSync('/api/sync', {}, stub(200, { success: false })), (e: OfficeSyncError) => e.kind === 'server');
assert.deepEqual(await requestOfficeSync('/api/sync', {}, stub(200, { success: true, sessions: [] })), { success: true, sessions: [] });
assert.equal(classifySyncFailure(new TypeError('Failed to fetch'), true), 'unreachable');
assert.equal(classifySyncFailure(new Error('no route'), false), 'offline');
console.log('PASS: offline/unreachable, bad address/HTML, auth, permissions, oversized request, safe errors, and valid sync.');
