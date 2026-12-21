const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { writeStore } = require('../backupSnapshot.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-'));
const dbFile = path.join(dir, 'legal_office_database.json');
const original = { clients: [{ id: 'c1', name: 'original' }], cases: [], sessions: [] };
fs.writeFileSync(dbFile, JSON.stringify(original));
const before = fs.readFileSync(dbFile, 'utf8');

// 1) فشل في نص الكتابة: الملف الأصلي لازم يفضل زي ما هو
const realWrite = fs.writeFileSync;
fs.writeFileSync = function (target, data, opts) {
  if (typeof target === 'number' || (typeof target === 'string' && target.includes('.tmp-'))) {
    realWrite(target, typeof data === 'string' ? data.slice(0, 10) : Buffer.from(data).subarray(0, 10)); // نصف الكتابة
    const err = new Error('ENOSPC: no space left on device');
    err.code = 'ENOSPC';
    throw err;
  }
  return realWrite.apply(fs, arguments);
};
let threw = false;
try { writeStore(dbFile, { clients: [{ id: 'c2', name: 'new' }] }, () => { throw new Error('no key'); }); }
catch (e) { threw = true; }
fs.writeFileSync = realWrite;
const afterFail = fs.readFileSync(dbFile, 'utf8');
assert.ok(threw, 'the write should have thrown');
assert.strictEqual(afterFail, before, 'the original file must be untouched after a failed write');
assert.deepStrictEqual(JSON.parse(afterFail), original, 'the original file must still parse');
const leftovers = fs.readdirSync(dir).filter((f) => f.includes('.tmp-'));
assert.strictEqual(leftovers.length, 0, 'no temp file may be left behind: ' + leftovers.join(','));
console.log('PASS  a failed write leaves the original database intact and no temp file behind');

// 2) كتابة ناجحة: الملف الجديد لازم يتحل ويبقى هو المحتوى
writeStore(dbFile, { clients: [{ id: 'c2', name: 'new' }] }, () => { throw new Error('no key'); });
const afterOk = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
assert.strictEqual(afterOk.clients[0].name, 'new', 'a successful write must land');
console.log('PASS  a successful write lands and parses');

// 3) الاستبدال بيمسح الملف المؤقت: مفيش ملفات زيادة في مجلد البيانات
const remaining = fs.readdirSync(dir);
assert.deepStrictEqual(remaining, ['legal_office_database.json'], 'the data folder must contain only the database: ' + remaining.join(','));
console.log('PASS  no stray files in the data folder');
fs.rmSync(dir, { recursive: true, force: true });
console.log('ALL PASS');
