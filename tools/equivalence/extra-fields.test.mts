// الحقول الإضافية: النص الخام مايضيعش أبدًا، حتى لو مش مقروء.
import { expandSyncExtraFields } from '../../src/utils/syncNormalizer';
let failures = 0;
const check = (n: string, ok: boolean, d?: unknown) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };

const good = expandSyncExtraFields({ id: 'a', extra_fields: '{"x":1,"y":2}' });
check('valid extra fields are expanded', good.x === 1 && good.y === 2, good);
check('and the raw text is kept too', good.extra_fields === '{"x":1,"y":2}', good.extra_fields);

const truncated = expandSyncExtraFields({ id: 'b', extra_fields: '{"x":1,"y":' });
check('a truncated string is not thrown away', truncated.extra_fields === '{"x":1,"y":', truncated.extra_fields);
check('and nothing is invented from it', truncated.x === undefined && truncated.y === undefined, truncated);

const garbage = expandSyncExtraFields({ id: 'd', extra_fields: 'not json at all' });
check('garbage stays exactly as it was', garbage.extra_fields === 'not json at all', garbage.extra_fields);

const array = expandSyncExtraFields({ id: 'c', extra_fields: '[1,2,3]' });
check('an array is left alone rather than merged into the record', array.extra_fields === '[1,2,3]', array);

const alreadyObject = expandSyncExtraFields({ id: 'e', extra_fields: { x: 1 } });
check('an object is expanded', alreadyObject.x === 1, alreadyObject);

// قراءة ثم كتابة: النص المقطوع لازم يفضل موجود بعد دورة كاملة
const roundTrip = JSON.parse(JSON.stringify(expandSyncExtraFields({ id: 'b', extra_fields: '{"x":1,"y":' })));
check('a read-modify-write keeps the truncated text', roundTrip.extra_fields === '{"x":1,"y":', roundTrip.extra_fields);

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
