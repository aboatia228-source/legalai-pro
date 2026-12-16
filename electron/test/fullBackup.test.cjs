'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EDITIONS, MASTER, snapshot, verifySnapshot } = require('../backupSnapshot.cjs');
const { writeEncrypted, readEncrypted, manifestMac } = require('../backupCrypto.cjs');
const { ensureStateRoot, queueRestore, applyPendingRestore } = require('../backupRestore.cjs');

const makeKey = () => Buffer.alloc(32, 7);
const authorize = (body, expected) => manifestMac(makeKey, body, expected);
const unseal = () => { throw new Error('Synthetic DB is plain JSON'); };
const dummyDb = {
  clients: { a: { id: 'a' }, b: { id: 'b', isDeleted: true } },
  cases: { c: { id: 'c' } }, sessions: { d: { id: 'd' }, e: { id: 'e' } },
  finance_transactions: { f: { id: 'f' } },
};
function makeDirs(root) {
  for (const ed of EDITIONS) {
    const p = path.join(root, ed, 'Local Storage', 'leveldb');
    fs.mkdirSync(p, { recursive: true });
    fs.writeFileSync(path.join(p, '000001.log'), `fixture:${ed}`);
    fs.writeFileSync(path.join(root, ed, '.extra_setting'), 'synthetic hidden setting');
  }
  const master = path.join(root, MASTER);
  fs.mkdirSync(master, { recursive: true });
  fs.writeFileSync(path.join(master, 'legal_office_database.json'), JSON.stringify(dummyDb));
}
function fixtures(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'legal-pro-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  const target = path.join(root, 'target');
  makeDirs(source); makeDirs(target);
  const stage = fs.mkdtempSync(path.join(ensureStateRoot(target), 'incoming-'));
  return { root, source, target, stage };
}

test('backup captures active master rows and both edition profiles; restore sets existing data aside', async (t) => {
  const { source, target, stage } = fixtures(t);
  const unrelated = path.join(target, 'SomeOtherProgram.txt');
  fs.writeFileSync(unrelated, 'unrelated');
  const original = path.join(target, MASTER, 'legal_office_database.json');
  fs.writeFileSync(original, '{"old":"retained before restore"}');
  const m = await snapshot(source, stage, unseal, {}, authorize);
  assert.deepEqual(m.editions.find((item) => item.name === MASTER).counts, { clients: 1, cases: 1, sessions: 2, finance: 1 });
  assert.deepEqual(m.editions.map((e) => e.name), [...EDITIONS, MASTER]);
  assert.ok(m.editions[0].inventory.files.some((f) => f.path === '.extra_setting'));
  queueRestore(target, stage, unseal, authorize);
  const result = applyPendingRestore(target, unseal, authorize);
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(original, 'utf8')), dummyDb);
  assert.equal(fs.readFileSync(path.join(result.setAside, MASTER, 'legal_office_database.json'), 'utf8'), '{"old":"retained before restore"}');
  assert.equal(fs.readFileSync(unrelated, 'utf8'), 'unrelated');
});

test('copy is rejected if live counts disagree; tampering is rejected before restore', async (t) => {
  const { source, target, stage } = fixtures(t);
  await assert.rejects(() => snapshot(source, stage, unseal, { [MASTER]: { clients: 99 } }, authorize), /مش متطابقة/);
  const retry = fs.mkdtempSync(path.join(ensureStateRoot(target), 'incoming-'));
  await snapshot(source, retry, unseal, {}, authorize);
  fs.writeFileSync(path.join(retry, EDITIONS[0], '.extra_setting'), 'tampered');
  assert.throws(() => verifySnapshot(retry, unseal, authorize), /غير مطابقة/);
  assert.throws(() => queueRestore(target, retry, unseal, authorize), /غير مطابقة/);
});

test('AES-256-GCM works with a stable system key and passphrase; wrong passphrase leaves no output', async (t) => {
  const { root } = fixtures(t);
  const input = path.join(root, 'input');
  fs.writeFileSync(input, Buffer.alloc(1024 * 1211, 33));
  for (const flags of [{}, { passphrase: 'synthetic-fixture-only' }]) {
    const encrypted = path.join(root, flags.passphrase ? 'passphrase.enc' : 'system.enc');
    const recovered = `${encrypted}.zip`;
    await writeEncrypted(input, encrypted, { makeRootKey: makeKey, ...flags });
    await readEncrypted(encrypted, recovered, { readRootKey: makeKey, ...flags });
    assert.deepEqual(fs.readFileSync(recovered), fs.readFileSync(input));
    if (flags.passphrase) {
      await assert.rejects(() => readEncrypted(encrypted, `${encrypted}.wrong`, { readRootKey: makeKey, passphrase: 'incorrect' }), /فشل التحقق/);
      assert.equal(fs.existsSync(`${encrypted}.wrong`), false);
    }
  }
});

const { makeBackupService } = require('../backupService.cjs');
const { zipFromDirectory, expandZipSafely } = require('../backupZipWin.cjs');
const isWin = process.platform === 'win32';
const testArchive = isWin ? { zipFromDirectory, expandZipSafely } : {
  async zipFromDirectory(folder, file) {
    const find = (p, rel = '') => fs.readdirSync(p, { withFileTypes: true }).flatMap((e) => {
      const r = rel ? `${rel}/${e.name}` : e.name;
      const abs = path.join(p, e.name);
      return e.isDirectory() ? [[r + '/', ''], ...find(abs, r)] : [[r, fs.readFileSync(abs).toString('base64')]];
    });
    fs.writeFileSync(file, JSON.stringify(find(folder)), { flag: 'wx' });
    return fs.statSync(file).size;
  },
  async expandZipSafely(file, dest) {
    const entries = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const [rel, b64] of entries) {
      const p = path.join(dest, rel);
      if (rel.endsWith('/')) fs.mkdirSync(p, { recursive: true });
      else fs.writeFileSync(p, Buffer.from(b64, 'base64'), { flag: 'wx' });
    }
  },
};
const testStorage = (label) => ({
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(`${label}|${value}`),
  decryptString: (buffer) => {
    const value = buffer.toString();
    if (!value.startsWith(`${label}|`)) throw new Error('fixture simulates a different Windows account');
    return value.slice(label.length + 1);
  },
});
function writeSimulatedEncryptedDb(root, storage) {
  const dbKey = Buffer.alloc(32, 14);
  const iv = Buffer.alloc(12, 75);
  const cipher = crypto.createCipheriv('aes-256-gcm', dbKey, iv);
  const body = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(dummyDb))), cipher.final()]);
  fs.writeFileSync(path.join(root, MASTER, 'legal_office_database.json'), Buffer.concat([Buffer.from('LAIPENC1'), iv, cipher.getAuthTag(), body]));
  fs.writeFileSync(path.join(root, MASTER, 'db_data_key.json'), JSON.stringify({ v: 1, enc: storage.encryptString(dbKey.toString('hex')).toString('base64') }));
}

test('complete daily workflow publishes one verified ZIP and a recoverable encrypted Drive-folder copy', async (t) => {
  const { root, source, target } = fixtures(t);
  const storageA = testStorage('first-account');
  const storageB = testStorage('replacement-account');
  const local = path.join(root, 'local-selected');
  const drive = path.join(root, 'Google Drive', 'My Drive');
  fs.mkdirSync(local); fs.mkdirSync(drive, { recursive: true });
  const caseFolder = path.join(root, 'fixture-case-files');
  fs.mkdirSync(caseFolder);
  const pdf = path.join(caseFolder, 'scan_1234_dummy_fixture.pdf');
  const unrelated = path.join(caseFolder, 'other-file.pdf');
  fs.writeFileSync(pdf, '%PDF-1.7\nfixture');
  fs.writeFileSync(unrelated, '%PDF-1.7\nnot managed');
  dummyDb.documents = { doc: { id: 'scan_1234_dummy', device_type: 'desktop', scanner_source: 'case-scanner', file_path: pdf, file_url: pdf } };
  t.after(() => { delete dummyDb.documents; });
  writeSimulatedEncryptedDb(source, storageA);
  const A = makeBackupService({ appData: source, home: root, storage: storageA, zip: testArchive, isolatedApp: true });
  assert.equal(A.state().driveSuggestion, drive);
  assert.throws(() => A.chooseFolder('local', path.join(source, MASTER)), /خارج مجلدات/);
  A.chooseFolder('local', local);
  A.chooseFolder('offsite', drive, true);
  A.setPassphrase({ passphrase: 'test-backup-phrase-only', acknowledge: true });
  const r = await A.run();
  assert.ok(r.status.local.sizeBytes > 0);
  assert.ok(r.status.offsite.sizeBytes > 0);
  assert.deepEqual(r.status.local.counts, { clients: 1, cases: 1, sessions: 2, finance: 1 });
  assert.equal(r.status.offsite.error, '');
  assert.equal(r.status.local.error, '');
  assert.equal(fs.readdirSync(local).length, 1);
  assert.equal(fs.readdirSync(drive).length, 1);
  assert.equal((await A.run()).status.local.lastOkAt, r.status.local.lastOkAt);
  const B = makeBackupService({ appData: target, home: root, storage: storageB, zip: testArchive, isolatedApp: true });
  await assert.rejects(() => B.inspect(path.join(drive, r.status.offsite.file), { passphrase: 'wrong-secret' }), /فشل التحقق/);
  const preview = await B.inspect(path.join(drive, r.status.offsite.file), { passphrase: 'test-backup-phrase-only' });
  assert.deepEqual(preview.editions.find((e) => e.name === MASTER).counts, { clients: 1, cases: 1, sessions: 2, finance: 1 });
  B.authorizeRestore(preview.ticket);
  assert.equal(B.apply().ok, true);
  const managed = path.join(target, MASTER, 'ScannerBackupFiles');
  assert.deepEqual(fs.readdirSync(managed), ['scan_1234_dummy.pdf']);
  assert.equal(fs.readFileSync(path.join(managed, 'scan_1234_dummy.pdf'), 'utf8'), fs.readFileSync(pdf, 'utf8'));
  assert.equal(fs.readFileSync(unrelated, 'utf8'), '%PDF-1.7\nnot managed');
  const recovered = JSON.parse(fs.readFileSync(path.join(target, MASTER, 'db_data_key.json'), 'utf8'));
  assert.equal(storageB.decryptString(Buffer.from(recovered.enc, 'base64')), Buffer.alloc(32, 14).toString('hex'));
  assert.throws(() => storageA.decryptString(Buffer.from(recovered.enc, 'base64')));
  fs.renameSync(local, path.join(root, 'local-disconnected'));
  const unavailable = await A.run({ force: true });
  assert.equal(unavailable.localUnavailable, true);
  assert.match(unavailable.status.local.error, /مش متاح/);
  assert.equal(unavailable.status.local.lastOkAt, r.status.local.lastOkAt);
  assert.equal(fs.existsSync(local), false);
});
