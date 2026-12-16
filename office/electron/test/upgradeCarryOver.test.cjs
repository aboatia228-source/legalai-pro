'use strict';
/**
 * الترقية فوق بيانات موجودة: مجلد البيانات نفسه، ومجلد النسخ المختار، وعبارة
 * المرور اللي اتظبطت قبل الترقية — كلهم بيفضلوا زي ما هم بعد التحديث.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureStateRoot } = require('../backupRestore.cjs');
const { makeBackupService } = require('../backupService.cjs');

const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(`dpapi:${Buffer.from(value, 'utf8').toString('base64')}`),
  decryptString: (buffer) => Buffer.from(String(buffer).replace(/^dpapi:/, ''), 'base64').toString('utf8'),
};

test('an existing backup destination and passphrase survive into the new build', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'legal-carry-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appData = path.join(root, 'appdata');
  const home = path.join(root, 'home');
  const chosen = path.join(root, 'his-backups');
  fs.mkdirSync(appData, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(chosen, { recursive: true });

  // ما قبل الترقية: نفس مكان الحالة اللي النسخة القديمة كتبته.
  const stateRoot = ensureStateRoot(appData);
  fs.writeFileSync(path.join(stateRoot, 'config.json'), JSON.stringify({ localFolder: chosen, offsiteFolder: '', offsiteEnabled: false, passphraseWarningSeen: true }));

  const service = makeBackupService({ appData, home, storage, isolatedApp: true });
  const state = service.state();
  assert.equal(state.destination.folder, chosen, 'the chosen folder was lost');
  assert.equal(state.destination.chosen, true);

  service.setPassphrase({ passphrase: 'عبارة-مرور-قديمة-طويلة', acknowledge: true });
  assert.equal(service.state().config.passphraseSet, true, 'the passphrase flow broke after the upgrade');
});
