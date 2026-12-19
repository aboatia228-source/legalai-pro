'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { assessMigration, compareForCutover } = require('../tauriMigrationPreflight.cjs');

test('accepts a hub superset but not same IDs with different data', () => {
  const legacy = { clients: [{ id: 'a', name: 'test name' }] };
  assert.equal(compareForCutover({ clients: [{ name: 'test name', id: 'a' }, { id: 'b' }] }, legacy).eligible, true);
  const mismatched = compareForCutover({ clients: [{ id: 'a', name: 'different' }] }, legacy);
  assert.equal(mismatched.eligible, false);
  assert.equal(mismatched.collections.clients.different, 1);
  assert.ok(!JSON.stringify(mismatched).includes('test name'));
});

test('blocks missing legacy rows, duplicate IDs and unfamiliar legacy-only fields', () => {
  assert.equal(compareForCutover({ clients: [] }, { clients: [{ id: 'a' }] }).collections.clients.onlyLegacy, 1);
  assert.equal(compareForCutover({ clients: [{ id: 'a' }, { id: 'a' }] }, { clients: [] }).eligible, false);
  assert.equal(compareForCutover({}, { unknown: { x: 1 } }).eligible, false);
});

test('reads an encrypted synthetic backup without changing either source', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tauri-preflight-'));
  const masterDir = path.join(root, 'legacy');
  fs.mkdirSync(masterDir);
  try {
    const hubFile = path.join(root, '.office_sync_db.json');
    const legacyFile = path.join(masterDir, 'legal_office_database.json');
    const plain = Buffer.from(JSON.stringify({ clients: [{ id: 'a' }] }));
    const key = crypto.randomBytes(32);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
    const envelope = Buffer.concat([Buffer.from('LAIPENC1'), iv, cipher.getAuthTag(), ciphertext]);
    fs.writeFileSync(hubFile, plain);
    fs.writeFileSync(legacyFile, envelope);
    assert.equal(assessMigration({ dataDir: root, masterDir, keyHex: key.toString('hex') }).eligible, true);
    assert.deepEqual(assessMigration({ dataDir: root, masterDir, keyHex: '00'.repeat(32) }), { eligible: false, reason: 'LEGACY_UNREADABLE' });
    assert.deepEqual(fs.readFileSync(hubFile), plain);
    assert.deepEqual(fs.readFileSync(legacyFile), envelope);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test('compares desktop maps and the known finance alias, fails closed on conflicting aliases', () => {
  const row = { id: 'f1', type: 'expense', amount: 45 };
  assert.equal(compareForCutover({ financeTransactions: [row] }, { finance_transactions: { f1: row } }).eligible, true);
  assert.equal(compareForCutover({ financeTransactions: [row] }, { finance_transactions: { f1: { ...row, amount: 65 } } }).eligible, false);
  assert.equal(compareForCutover({ financeTransactions: [row] }, { finance_transactions: { f1: row }, financeTransactions: [row] }).eligible, false);
});
