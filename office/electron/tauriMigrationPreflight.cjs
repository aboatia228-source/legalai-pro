'use strict';

// Read-only migration gate. Never writes either store, never returns any row,
// name, identifier, path, key or digest to the caller. Exact comparisons are
// deliberately conservative: an unexplained difference blocks migration.
const { COLLECTIONS, HUB_STORE_FILE, MASTER_DB_FILE, readHubStore, readMasterStore, sha256File } = require('./storeShadow.cjs');
const path = require('node:path');

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function indexRows(list) {
  const rows = new Map();
  let invalid = 0;
  for (const row of Array.isArray(list) ? list : []) {
    const id = typeof row?.id === 'string' || typeof row?.id === 'number' ? String(row.id).trim() : '';
    if (!id || rows.has(id)) invalid++;
    else rows.set(id, JSON.stringify(canonical(row)));
  }
  return { rows, invalid };
}

function compareForCutover(hub, master) {
  if (!hub || !master || Array.isArray(hub) || Array.isArray(master) || typeof hub !== 'object' || typeof master !== 'object') {
    return { eligible: false, reason: 'INVALID_STORE_SHAPE' };
  }
  const known = new Set(COLLECTIONS);
  const unknownLegacyFields = Object.entries(master).filter(([key, value]) => !known.has(key) &&
    JSON.stringify(canonical(value)) !== JSON.stringify(canonical(hub[key]))).length;
  const collections = {};
  let notSafe = unknownLegacyFields;
  for (const collection of COLLECTIONS) {
    if (!(collection in hub) && !(collection in master)) continue;
    const h = indexRows(hub[collection]);
    const m = indexRows(master[collection]);
    let onlyLegacy = 0;
    let different = 0;
    for (const [id, row] of m.rows) {
      if (!h.rows.has(id)) onlyLegacy++;
      else if (h.rows.get(id) !== row) different++;
    }
    const onlyHub = [...h.rows.keys()].filter(id => !m.rows.has(id)).length;
    const invalid = h.invalid + m.invalid + [hub, master].filter(store => collection in store && !Array.isArray(store[collection])).length;
    collections[collection] = { hub: h.rows.size, legacy: m.rows.size, onlyHub, onlyLegacy, different, invalid };
    notSafe += onlyLegacy + different + invalid;
  }
  return { eligible: notSafe === 0, reason: notSafe ? 'RECONCILIATION_REQUIRED' : 'LEGACY_ROWS_COVERED', unknownLegacyFields, collections };
}

function assessMigration({ dataDir, masterDir, keyHex }) {
  const sources = [path.join(dataDir, HUB_STORE_FILE), path.join(masterDir, MASTER_DB_FILE)];
  let before;
  try { before = sources.map(sha256File); } catch { return { eligible: false, reason: 'SOURCE_UNREADABLE' }; }
  const hub = readHubStore(dataDir);
  const master = readMasterStore(masterDir, keyHex);
  let stable = false;
  try { stable = sources.every((file, i) => sha256File(file) === before[i]); } catch { /* fail closed */ }
  if (!stable) return { eligible: false, reason: 'SOURCE_CHANGED_DURING_READ' };
  if (!hub.ok) return { eligible: false, reason: 'HUB_UNREADABLE' };
  if (!master.ok) return { eligible: false, reason: 'LEGACY_UNREADABLE' };
  return compareForCutover(hub.store, master.store);
}

module.exports = { assessMigration, compareForCutover };
