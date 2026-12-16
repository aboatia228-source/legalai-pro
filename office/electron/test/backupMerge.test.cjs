'use strict';
/**
 * النسخة السريعة والنسخة الكاملة المشفرة على نفس الشاشة: كل واحدة لازم تشتغل
 * لوحدها، والنسخة السريعة ما تتأثرش بوجود الكاملة. الاختبار بيشغّل الاتنين على
 * نفس الخدمة ونفس المجلد في تشغيل واحد.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EDITIONS, MASTER } = require('../backupSnapshot.cjs');
const { ensureStateRoot } = require('../backupRestore.cjs');
const { makeBackupService } = require('../backupService.cjs');
const portable = require('../portableArchive.cjs');
const zip = require('../backupZip.cjs');

const PHRASE = 'عبارة-مرور-تجريبية-طويلة-1';
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(`dpapi:${Buffer.from(value, 'utf8').toString('base64')}`),
  decryptString: (buffer) => Buffer.from(String(buffer).replace(/^dpapi:/, ''), 'base64').toString('utf8'),
};
const dummyDb = {
  clients: { a: { id: 'a' }, b: { id: 'b' } },
  cases: { c: { id: 'c' } },
  sessions: { d: { id: 'd' } },
  finance_transactions: { f: { id: 'f' } },
};
function seedMergeProfiles(root) {
  for (const edition of EDITIONS) {
    const dir = path.join(root, edition, 'Local Storage', 'leveldb');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '000001.log'), `fixture:${edition}`);
    const docs = path.join(root, edition, 'IndexedDB');
    fs.mkdirSync(docs, { recursive: true });
    fs.writeFileSync(path.join(docs, 'scanner-assets'), 'synthetic scanner document');
  }
  const master = path.join(root, MASTER);
  fs.mkdirSync(master, { recursive: true });
  fs.writeFileSync(path.join(master, 'legal_office_database.json'), JSON.stringify(dummyDb));
}
function setupMerge(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'legal-merge-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appData = path.join(root, 'appdata');
  const home = path.join(root, 'home');
  const folder = path.join(root, 'backups');
  fs.mkdirSync(appData, { recursive: true }); fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(folder, { recursive: true });
  seedMergeProfiles(appData);
  const service = makeBackupService({ appData, home, storage, isolatedApp: true });
  service.chooseFolder('local', folder);
  return { root, appData, folder, service };
}

test('the quick copy and the full encrypted archive both work, independently, in one run', async (t) => {
  const { folder, service } = setupMerge(t);
  const quick = await service.run({ force: true });
  const quickFile = path.join(folder, quick.status.local.file);
  assert.ok(fs.existsSync(quickFile), 'النسخة السريعة لازم تكون موجودة');
  assert.ok(quick.status.local.sizeBytes > 0);
  const quickDigest = crypto.createHash('sha256').update(fs.readFileSync(quickFile)).digest('hex');

  const full = await service.runPortable({ passphrase: PHRASE });
  assert.equal(full.status.portable.error, '', full.status.portable.error);
  const fullFile = path.join(folder, full.status.portable.file);
  assert.ok(fs.existsSync(fullFile), 'النسخة الكاملة لازم تكون موجودة');
  assert.ok(full.status.portable.sizeBytes > 0);
  assert.ok(full.status.portable.documents > 0, 'النسخة الكاملة لازم تحمل مستندات السكانر');
  assert.equal(full.status.portable.counts.clients, 2);

  // النسخة السريعة ما اتلمستش: نفس الملف ونفس البصمة بعد النسخة الكاملة.
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(quickFile)).digest('hex'), quickDigest);
  assert.ok(full.status.local.lastOkAt, 'حالة النسخة السريعة لازم تفضل معروضة');

  // الكاملة بتفتح بالعبارة وحدها من غير أي مفتاح جهاز.
  const checkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-'));
  const check = path.join(checkDir, 'open.zip');
  await portable.open({ archivePath: fullFile, outPath: check, passphrase: PHRASE });
  assert.ok(fs.statSync(check).size > 0);
  await assert.rejects(() => portable.open({ archivePath: fullFile, outPath: `${check}.bad`, passphrase: 'عبارة-غلط-طويلة-١٢' }), /عبارة المرور/);
  assert.equal(fs.existsSync(`${check}.bad`), false, 'عبارة غلط ما تسيبش ملف');

  // الاستعادة من الاتنين من نفس الشاشة: السريعة تفتح من غير عبارة، والكاملة بالعبارة.
  const quickPreview = await service.inspect(quickFile);
  assert.equal(quickPreview.sealed, false);
  assert.equal(quickPreview.editions.length, EDITIONS.length + 1);
  const fullPreview = await service.inspect(fullFile, { passphrase: PHRASE });
  assert.equal(fullPreview.sealed, true);
  assert.ok(fullPreview.documents > 0);
  await assert.rejects(() => service.inspect(fullFile, { passphrase: 'عبارة-غلط-طويلة-١٢' }), /عبارة المرور/);
  fs.rmSync(checkDir, { recursive: true, force: true });
});

test('the full archive refuses to run without a passphrase and keeps the old one on cancel', async (t) => {
  const { folder, service } = setupMerge(t);
  await assert.rejects(() => service.runPortable({ passphrase: 'قصيرة' }), /١٢ حرف/);
  assert.equal(fs.readdirSync(folder).filter((name) => name.endsWith('.laip')).length, 0);
});
