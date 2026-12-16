/**
 * Restore-path test for the desktop database engine.
 * Runs the real db.cjs in plain Node, with a fake Electron safeStorage, so the
 * two failure modes we care about can be reproduced on Linux:
 *   1) a stale/unreadable sealed data key next to a plaintext database
 *   2) a normal backup -> restore round trip
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const cm = require('/downloads/legalai-pro/electron/p2p/cryptoManager.cjs');
const fakeSafeStorage = {
  encryptString: (value) => Buffer.from(`SEALED:${value}`, 'utf8'),
  decryptString: (buf) => {
    const text = Buffer.from(buf).toString('utf8');
    if (!text.startsWith('SEALED:')) throw new Error('DPAPI: cannot decrypt for this Windows account');
    return text.slice('SEALED:'.length);
  },
};
cm.getSafeStorage = () => fakeSafeStorage;

const { RealDatabaseEngine } = require('/downloads/legalai-pro/electron/p2p/db.cjs');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

// ---------- scenario 1: stale sealed key + plaintext database ----------
const dir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'legalai-restore-a-'));
const storage1 = path.join(dir1, 'LegalAIPro_MasterStorage');
fs.mkdirSync(storage1, { recursive: true });
fs.writeFileSync(
  path.join(storage1, 'legal_office_database.json'),
  JSON.stringify({ cases: {}, clients: {}, settings: { office_name: 'مكتب اختبار' } }),
  'utf8'
);
// a sealed key that this "Windows account" cannot open
fs.writeFileSync(
  path.join(storage1, 'db_data_key.json'),
  JSON.stringify({ v: 1, enc: Buffer.from('FOREIGN-SEAL', 'utf8').toString('base64') }),
  'utf8'
);

const db1 = new RealDatabaseEngine(dir1);
db1.saveClient({ id: 'c1', name: 'موكل اختبار' });
const saved1 = db1._atomicSaveToDisk();
const keyError = db1.keyError;
const afterSave = JSON.parse(fs.readFileSync(path.join(storage1, 'legal_office_database.json'), 'utf8'));
check('stale key: write succeeds instead of DATABASE_WRITE_FAILED', saved1 === true, `keyError=${keyError}`);
check('stale key: data actually persisted', Boolean(afterSave.clients && afterSave.clients.c1), Object.keys(afterSave.clients || {}).join(','));

// ---------- scenario 2: backup -> restore round trip ----------
const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'legalai-restore-b-'));
const storage2 = path.join(dir2, 'LegalAIPro_MasterStorage');
const db2 = new RealDatabaseEngine(dir2);
db2.saveClient({ id: 'c2', name: 'موكل النسخة' });
db2.saveCase({ id: 'k1', no: '9001', year: '2026', client: 'موكل النسخة', court: 'محكمة', sub: 'موضوع' });

const backup = db2.createLocalBackup('manual', { skipPrune: true });
check('backup created', Boolean(backup && backup.success), JSON.stringify(backup && backup.fileName));

db2.deleteClient('c2');
const beforeRestore = Object.keys(db2.getAllData().clients || {}).length;

const restored = db2.restoreLocalBackup(backup.fileName);
check('restore reports success', Boolean(restored && restored.success), JSON.stringify(restored && restored.error || ''));
check('restore brought the client back', Object.keys(db2.getAllData().clients || {}).length > beforeRestore,
  `${beforeRestore} -> ${Object.keys(db2.getAllData().clients || {}).length}`);

// persisted to disk, not only in memory
const onDisk = JSON.parse(db2._readSecureFile(path.join(storage2, 'legal_office_database.json')));
check('restored data written to disk', Boolean(onDisk.clients && onDisk.clients.c2), Object.keys(onDisk.clients || {}).join(','));

// ---------- scenario 3: restore failure carries a readable reason ----------
const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'legalai-restore-c-'));
const storage3 = path.join(dir3, 'LegalAIPro_MasterStorage');
const db3 = new RealDatabaseEngine(dir3);
db3.locked = true;
db3.lockedReason = 'legal_office_database.json: unsupported state';
const recovered = db3.restoreLocalBackupFromPath(path.join(storage2, 'Backups', backup.fileName));
check('locked database: restore recovers and keeps the old file aside',
  Boolean(recovered && recovered.success && recovered.recoveredFromLocked && recovered.lockedFilePreservedAs),
  JSON.stringify({ error: recovered && recovered.error, preserved: recovered && recovered.lockedFilePreservedAs }));

// ---------- scenario 4: the hub process gets the key from the environment ----------
const dir4 = fs.mkdtempSync(path.join(os.tmpdir(), 'legalai-restore-d-'));
const db4 = new RealDatabaseEngine(dir4);
db4.saveClient({ id: 'c4', name: 'موكل مشفّر' });
const keyHex = db4._getDataKey().toString('hex');
const encryptedFile = path.join(dir4, 'LegalAIPro_MasterStorage', 'legal_office_database.json');
const raw = fs.readFileSync(encryptedFile);
check('main process wrote an encrypted database', raw.subarray(0, 8).toString('utf8') === 'LAIPENC1', raw.subarray(0, 8).toString('utf8'));

process.env.LEGALAI_DB_KEY = keyHex;
const db5 = new RealDatabaseEngine(dir4);
const readBack = db5.getAllData();
const hubClients = Array.isArray(readBack.clients) ? readBack.clients : Object.values(readBack.clients || {});
check('hub process with LEGALAI_DB_KEY reads the encrypted database',
  hubClients.some((client) => client && client.id === 'c4'),
  hubClients.map((client) => client && client.id).join(','));
const hubWrite = db5._atomicSaveToDisk();
check('hub process with LEGALAI_DB_KEY can write', hubWrite === true, String(db5.lastWriteError || ''));
delete process.env.LEGALAI_DB_KEY;

// ---------- scenario 5: one-time import file at startup ----------
const dir6 = fs.mkdtempSync(path.join(os.tmpdir(), 'legalai-restore-e-'));
const storage6 = path.join(dir6, 'LegalAIPro_MasterStorage');
fs.mkdirSync(storage6, { recursive: true });
fs.copyFileSync(path.join(storage2, 'Backups', backup.fileName), path.join(storage6, 'RESTORE-ON-START.json'));
const db6 = new RealDatabaseEngine(dir6);
const importedClients = db6.getAllData().clients;
const importedList = Array.isArray(importedClients) ? importedClients : Object.values(importedClients || {});
check('RESTORE-ON-START.json imported on startup', importedList.some((c) => c && c.id === 'c2'), importedList.length + ' clients');
check('one-time file moved aside', fs.readdirSync(storage6).some((f) => f.startsWith('RESTORE-ON-START.done')));

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
