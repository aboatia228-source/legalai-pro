'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { snapshot, verifySnapshot } = require('../backupSnapshot.cjs');
const { manifestMac, writeEncrypted, readEncrypted } = require('../backupCrypto.cjs');
const { ensureStateRoot, queueRestore, applyPendingRestore } = require('../backupRestore.cjs');
const { zipFromDirectory, expandZipSafely } = require('../backupZip.cjs');

const EDITION = 'LegalAIPro-Main';
const HUB_FILE = '.office_sync_db.json';
const unseal = () => { throw new Error('No encrypted legacy store should be present'); };
const store = {
  clients: [{ id: 'fixture-client', fullName: 'موكل استرجاع تجريبي' }],
  cases: [{ id: 'fixture-case', clientId: 'fixture-client' }],
  sessions: [{ id: 'fixture-session' }],
  financeTransactions: [{ id: 'fixture-expense', type: 'expense', scope: 'field', amount: 45 }],
  notes: [{ id: 'fixture-note', body: 'test note' }],
  deletedIds: { 'fixture-deleted': '2026-12-18T12:00:00Z' },
};

test('single hub backup can be encrypted, expanded, verified and restored into an isolated office profile', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tauri-hub-restore-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  const sourceEdition = path.join(source, EDITION);
  const target = path.join(root, 'target');
  const targetEdition = path.join(target, EDITION);
  const outgoing = path.join(root, 'outgoing');
  const original = JSON.stringify(store);
  fs.mkdirSync(sourceEdition, { recursive: true });
  fs.mkdirSync(targetEdition, { recursive: true });
  fs.mkdirSync(outgoing);
  fs.writeFileSync(path.join(sourceEdition, HUB_FILE), original);
  fs.writeFileSync(path.join(sourceEdition, `${HUB_FILE}.bak`), original);
  fs.mkdirSync(path.join(sourceEdition, 'managed-files'));
  fs.writeFileSync(path.join(sourceEdition, 'managed-files', 'synthetic.pdf'), '%PDF-1.7\nrestore fixture');
  fs.writeFileSync(path.join(targetEdition, HUB_FILE), '{"sentinel":"keep this target copy in rollback"}');
  const hmacKey = crypto.randomBytes(32);
  const key = () => Buffer.from(hmacKey);
  const auth = (data, expected) => manifestMac(key, data, expected);
  const manifest = await snapshot(source, outgoing, unseal, {}, auth);
  assert.deepEqual(manifest.editions[0].counts, { clients: 1, cases: 1, sessions: 1, finance: 1 });
  const archive = path.join(root, 'backup.zip');
  const encrypted = path.join(root, 'backup.enc');
  const recovered = path.join(root, 'recovered.zip');
  await zipFromDirectory(outgoing, archive);
  await writeEncrypted(archive, encrypted, { makeRootKey: key });
  await readEncrypted(encrypted, recovered, { readRootKey: key });
  const stage = fs.mkdtempSync(path.join(ensureStateRoot(target), 'incoming-'));
  await expandZipSafely(recovered, stage);
  verifySnapshot(stage, unseal, auth);
  queueRestore(target, stage, unseal, auth);
  const restored = applyPendingRestore(target, unseal, auth);
  assert.equal(restored.ok, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(targetEdition, HUB_FILE), 'utf8')), store);
  assert.equal(fs.readFileSync(path.join(targetEdition, `${HUB_FILE}.bak`), 'utf8'), original);
  assert.equal(fs.readFileSync(path.join(targetEdition, 'managed-files', 'synthetic.pdf'), 'utf8'), '%PDF-1.7\nrestore fixture');
  assert.match(fs.readFileSync(path.join(restored.setAside, EDITION, HUB_FILE), 'utf8'), /keep this target copy/);
  assert.equal(fs.readFileSync(path.join(sourceEdition, HUB_FILE), 'utf8'), original);
});
