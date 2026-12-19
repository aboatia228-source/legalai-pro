/**
 * قاعدة: قراءة فاشلة ما بتتحولش لكتابة. الاختبار بيكسر getItem ويشوف إن
 * writeOfficeCache/removeOfficeCache بيرفضوا، وإن setItem/removeItem ما اتنادوش.
 */
const writes: string[] = [];
const fakeStorage = {
  getItem(_k: string): string | null { throw new Error('storage blocked'); },
  setItem(k: string) { writes.push('set:' + k); },
  removeItem(k: string) { writes.push('remove:' + k); },
};
(globalThis as any).window = { localStorage: fakeStorage };
(globalThis as any).localStorage = fakeStorage;

const mod = require('../../src/renderer/core/officeCache');
const first = mod.readOfficeCache('pro_clients');
const reason = mod.getOfficeCacheReadFailure();
mod.writeOfficeCache('pro_clients', []);
mod.writeOfficeCache('pro_cases', []);
mod.removeOfficeCache('pro_clients');
const refusals = mod.getOfficeCacheWriteRefusalCount();
console.log('READ_RESULT=' + JSON.stringify(first));
console.log('READ_FAILURE_REASON=' + (reason ? 'set' : 'empty'));
console.log('WRITES=' + JSON.stringify(writes));
console.log('REFUSALS=' + refusals);
const ok = first === null && reason !== '' && writes.length === 0 && refusals === 3;
console.log(ok ? 'CACHE_WRITE_REFUSAL_OK' : 'CACHE_WRITE_REFUSAL_FAILED');
process.exit(ok ? 0 : 1);
