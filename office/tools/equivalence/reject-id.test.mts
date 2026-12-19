// سجل بلا معرّف: يترفض باسمه، ومايتخزنش، ومايختفيش بصمت بعد كده.
import { validateRecord, partitionRecords } from '../../src/core/authority/validate';
let failures = 0;
const check = (n: string, ok: boolean, d?: unknown) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };

check('a record with an id passes', validateRecord('clients', { id: 'c1', name: 'x' }) === null);
check('a record with no id is refused', validateRecord('clients', { name: 'x' })?.reason === 'missing-id', validateRecord('clients', { name: 'x' }));
check('an empty id is refused', validateRecord('clients', { id: '   ' })?.reason === 'empty-id');
check('a numeric id is refused', validateRecord('clients', { id: 7 })?.reason === 'id-not-text');
check('a null row is refused', validateRecord('clients', null)?.reason === 'not-an-object');
check('a string row is refused', validateRecord('clients', 'x')?.reason === 'not-an-object');
check('the refusal names the record so it can be found', validateRecord('clients', { name: 'محمد' })?.label === 'محمد');

const { accepted, rejected } = partitionRecords('clients', [
  { id: 'c1', name: 'ok' },
  { name: 'no id' },
  { id: '', name: 'empty' },
  null,
  { id: 'c2', name: 'ok2' },
]);
check('good records are kept in order', accepted.map((r) => r.id).join(',') === 'c1,c2', accepted.map((r) => r.id));
check('every bad record is reported', rejected.length === 3, rejected);
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
