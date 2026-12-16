'use strict';
/**
 * مفيش مسار افتراضي: تثبيت جديد ما بيعملش نسخة في أي مكان لحد ما المستخدم
 * يختار مجلد. ولو المجلد اتشال أو القرص اتفصل، ده فشل باسمه مش نسخة ناجحة.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EDITIONS, MASTER } = require('../backupSnapshot.cjs');
const { makeBackupService } = require('../backupService.cjs');

const PHRASE = 'عبارة-مرور-طويلة-للاختبار';
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(`dpapi:${Buffer.from(value, 'utf8').toString('base64')}`),
  decryptString: (buffer) => Buffer.from(String(buffer).replace(/^dpapi:/, ''), 'base64').toString('utf8'),
};
function seedDestinationProfiles(root) {
  for (const edition of EDITIONS) {
    const dir = path.join(root, edition, 'Local Storage', 'leveldb');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '000001.log'), `fixture:${edition}`);
  }
  fs.mkdirSync(path.join(root, MASTER), { recursive: true });
  fs.writeFileSync(path.join(root, MASTER, 'legal_office_database.json'), JSON.stringify({ clients: { a: {} }, cases: {}, sessions: {}, finance_transactions: {} }));
}
function setupDestination(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'legal-dest-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appData = path.join(root, 'appdata');
  const home = path.join(root, 'home');
  const folder = path.join(root, 'chosen');
  fs.mkdirSync(appData, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(folder, { recursive: true });
  seedDestinationProfiles(appData);
  return { root, appData, folder, service: makeBackupService({ appData, home, storage, isolatedApp: true }) };
}

test('a fresh install has no destination, says so, and writes no backup anywhere', async (t) => {
  const { root, folder, service } = setupDestination(t);
  const fresh = service.state();
  assert.equal(fresh.destination.chosen, false);
  assert.equal(fresh.destination.folder, '');
  await assert.rejects(() => service.runPortable({ passphrase: PHRASE }), /مفيش مجلد للنسخة الكاملة/);
  const afterRun = await service.run({ force: true });
  assert.match(afterRun.status.local.error, /مفيش مجلد مختار/);
  const strays = fs.readdirSync(root).filter((name) => name.endsWith('.laip') || name.endsWith('.zip'));
  assert.deepEqual(strays, [], 'ما ينفعش يتحفظ أي ملف نسخة من غير مجلد مختار');
  assert.equal(fs.readdirSync(folder).length, 0);
});

test('choosing a folder puts the archive inside it, and removing it is a named failure', async (t) => {
  const { folder, service } = setupDestination(t);
  service.chooseFolder('local', folder);
  const chosen = service.state();
  assert.equal(chosen.destination.chosen, true);
  assert.equal(chosen.destination.folder, folder);

  const done = await service.runPortable({ passphrase: PHRASE });
  assert.equal(done.status.portable.error, '');
  const written = path.join(folder, done.status.portable.file);
  assert.ok(fs.existsSync(written), 'النسخة لازم تكون جوّه المجلد المختار');
  assert.deepEqual(fs.readdirSync(folder), [done.status.portable.file]);

  fs.rmSync(folder, { recursive: true, force: true });
  const gone = service.state();
  assert.equal(gone.destination.chosen, false);
  assert.equal(gone.destination.unavailable, true);
  await assert.rejects(() => service.runPortable({ passphrase: PHRASE }), /مش متاح/);
});
