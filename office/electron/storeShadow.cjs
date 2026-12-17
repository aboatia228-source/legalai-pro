/**
 * جرد وظلّ المخزنين — قراءة فقط.
 *
 * في المكتب مخزنين: مخزن المكتب اللي التليفون بيزامن معاه (`.office_sync_db.json`)،
 * ومخزن سطح المكتب المشفّر (`LegalAIPro_MasterStorage/legal_office_database.json`).
 * الملف ده بيقرا الاتنين ويطبع فرقهم، **وما بيكتبش ولا بايت**. مفيش دمج ومفيش
 * اختيار فايز من نفسه: لو المخزنين مختلفين، الفرق بيطلع لصاحب المكتب يقرر.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ENC_MAGIC = Buffer.from('LAIPENC1', 'utf8');
const HUB_STORE_FILE = '.office_sync_db.json';
const MASTER_DB_FILE = 'legal_office_database.json';
const COLLECTIONS = [
  'clients', 'cases', 'sessions', 'hearings', 'documents', 'notes', 'executions',
  'borrowings', 'audio_notes', 'reviewCases', 'review_cases', 'financeTransactions', 'archive',
];

function sha256File(filePath) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  } catch {
    return null;
  }
}

function fileMeta(filePath) {
  try {
    const st = fs.statSync(filePath);
    return { path: filePath, bytes: st.size, mtime: st.mtime.toISOString(), sha256: sha256File(filePath) };
  } catch {
    return { path: filePath, bytes: 0, mtime: null, sha256: null, missing: true };
  }
}

function decryptMasterBuffer(buf, keyHex) {
  const key = Buffer.from(String(keyHex || ''), 'hex');
  if (key.length !== 32) return null;
  if (!Buffer.isBuffer(buf) || buf.length <= ENC_MAGIC.length + 28) return null;
  if (!buf.subarray(0, ENC_MAGIC.length).equals(ENC_MAGIC)) return null;
  const o = ENC_MAGIC.length;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(o, o + 12));
  decipher.setAuthTag(buf.subarray(o + 12, o + 28));
  return Buffer.concat([decipher.update(buf.subarray(o + 28)), decipher.final()]).toString('utf8');
}

/** مخزن المكتب: JSON عادي على القرص. */
function readHubStore(dataDir) {
  const filePath = path.join(String(dataDir || ''), HUB_STORE_FILE);
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return { ok: true, file: fileMeta(filePath), store: JSON.parse(raw) };
  } catch (err) {
    return { ok: false, file: fileMeta(filePath), reason: String(err && err.message ? err.message : err) };
  }
}

/**
 * مخزن سطح المكتب: مشفّر LAIPENC1 ومفتاحه محمي بـWindows DPAPI.
 * المفتاح بيوصل من العملية الأم في LEGALAI_DB_KEY. من غيره بنقول «مقفول» بصراحة
 * بدل ما نخمّن أو نكتب.
 */
function readMasterStore(masterDir, keyHex) {
  const filePath = path.join(String(masterDir || ''), MASTER_DB_FILE);
  const file = fileMeta(filePath);
  if (file.missing) return { ok: false, file, reason: 'MISSING' };
  try {
    const buf = fs.readFileSync(filePath);
    const text = decryptMasterBuffer(buf, keyHex || process.env.LEGALAI_DB_KEY);
    if (!text) return { ok: false, file, reason: 'LOCKED_NO_KEY' };
    return { ok: true, file, store: JSON.parse(text) };
  } catch (err) {
    return { ok: false, file, reason: `UNREADABLE: ${String(err && err.message ? err.message : err)}` };
  }
}

function rowsOf(store, name) {
  const list = store && Array.isArray(store[name]) ? store[name] : [];
  return list.filter((row) => row && typeof row === 'object' && row.id !== undefined && row.id !== null);
}

function summarizeStore(store) {
  const collections = {};
  const ids = {};
  let latest = null;
  let total = 0;
  for (const name of COLLECTIONS) {
    const rows = rowsOf(store, name);
    if (!rows.length && !(store && Array.isArray(store[name]))) continue;
    collections[name] = rows.length;
    total += rows.length;
    ids[name] = rows.map((row) => String(row.id));
    for (const row of rows) {
      const stamp = row.updatedAt || row.updated_at || row.createdAt || row.created_at || null;
      const ms = stamp ? Date.parse(stamp) : NaN;
      if (Number.isFinite(ms) && (!latest || ms > latest.ms)) latest = { ms, at: new Date(ms).toISOString(), id: String(row.id), collection: name };
    }
  }
  return { collections, total, latest, ids };
}

/** الفرق بين المخزنين — تفاصيل كافية لصاحب المكتب يقرر، من غير أي دمج. */
function compareStores(hubStore, masterStore) {
  const hub = summarizeStore(hubStore);
  const master = summarizeStore(masterStore);
  const onlyHub = [];
  const onlyMaster = [];
  for (const name of Object.keys({ ...hub.ids, ...master.ids })) {
    const h = new Set(hub.ids[name] || []);
    const m = new Set(master.ids[name] || []);
    for (const id of h) if (!m.has(id)) onlyHub.push(`${name}:${id}`);
    for (const id of m) if (!h.has(id)) onlyMaster.push(`${name}:${id}`);
  }
  const hubLatest = hub.latest ? hub.latest.ms : 0;
  const masterLatest = master.latest ? master.latest.ms : 0;
  const newerSide = hubLatest === masterLatest ? 'equal' : hubLatest > masterLatest ? 'hub' : 'master';
  return {
    counts: { hub: hub.collections, master: master.collections },
    totals: { hub: hub.total, master: master.total },
    latest: { hub: hub.latest, master: master.latest },
    onlyHub: onlyHub.slice(0, 50),
    onlyMaster: onlyMaster.slice(0, 50),
    onlyHubCount: onlyHub.length,
    onlyMasterCount: onlyMaster.length,
    newerSide,
    identical: onlyHub.length === 0 && onlyMaster.length === 0 && hub.total === master.total,
  };
}

/** السطر اللي بيتكتب في اللوج عند كل إقلاع: جرد + ظلّ، بدون أي كتابة. */
function storeShadowLines({ dataDir, masterDir, keyHex } = {}) {
  const hub = readHubStore(dataDir);
  const master = readMasterStore(masterDir, keyHex);
  const lines = [];
  lines.push(`[unify] inventory ${JSON.stringify({
    hub: hub.file,
    master: master.file,
    hubReadable: hub.ok,
    masterReadable: master.ok,
    masterReason: master.ok ? null : master.reason,
  })}`);
  if (hub.ok && master.ok) {
    lines.push(`[unify] shadow ${JSON.stringify(compareStores(hub.store, master.store))}`);
  } else {
    lines.push(`[unify] shadow ${JSON.stringify({
      skipped: true,
      reason: !hub.ok ? `hub:${hub.reason}` : `master:${master.reason}`,
    })}`);
  }
  return lines;
}

module.exports = {
  COLLECTIONS,
  HUB_STORE_FILE,
  MASTER_DB_FILE,
  sha256File,
  fileMeta,
  readHubStore,
  readMasterStore,
  summarizeStore,
  compareStores,
  storeShadowLines,
};
