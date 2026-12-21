'use strict';
const S = require('./strings.cjs');

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MASTER = 'LegalAIPro_MasterStorage';
const EDITIONS = ['LegalAIPro-Main'];
const BACKUP_FOLDERS = [...EDITIONS, MASTER];
const DB_NAME = 'legal_office_database.json';
const KEY_NAME = 'db_data_key.json';
const MANIFEST_NAME = 'legalai-full-backup.json';
const FILE_VERSION = 2;
const RECOVERY_NAME = 'legalai-recovery-key.json';
const CATEGORIES = { clients: 'clients', cases: 'cases', sessions: 'sessions', finance: 'finance_transactions' };
const DB_MAGIC = Buffer.from('LAIPENC1');

// OS handles, browser caches and transient diagnostics are not application data. Keep persistent
// Chromium storage (Local Storage, IndexedDB, Session Storage, preferences), including dotfiles.
const PROFILE_TRANSIENT = new Set([
  'Cache', 'Code Cache', 'GPUCache', 'DawnWebGPUCache', 'DawnGraphiteCache', 'ShaderCache',
  'GrShaderCache', 'GraphiteDawnCache', 'Crashpad', 'SingletonLock', 'SingletonSocket',
  'SingletonCookie', 'DevToolsActivePort', 'hub.log', 'mesh-init-error.log',
]);

function fileDigest(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const hash = crypto.createHash('sha256');
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let length = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      hash.update(buf.subarray(0, n));
      length += n;
    }
    return { bytes: length, sha256: hash.digest('hex') };
  } finally { fs.closeSync(fd); }
}

function inventory(root, { profile = false } = {}) {
  const dirs = [];
  const files = [];
  function walk(parent, rel) {
    const entries = fs.readdirSync(parent, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const name = entry.name;
      if (profile && ((!rel && PROFILE_TRANSIENT.has(name)) || name === 'LOCK' || /\.tmp-\d+(?:-\d+)?$/.test(name))) continue;
      const next = rel ? `${rel}/${name}` : name;
      const abs = path.join(parent, name);
      if (entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) throw new Error('مجلد البيانات فيه رابط أو عنصر مش ممكن نسخه بأمان.');
      if (entry.isDirectory()) {
        dirs.push(next);
        walk(abs, next);
      } else {
        files.push({ path: next, ...fileDigest(abs) });
      }
    }
  }
  walk(root, '');
  return { dirs, files };
}

function equals(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function existsDirectory(dir) {
  try { return fs.statSync(dir).isDirectory(); } catch { return false; }
}
function assertOutsideProfiles(appData, dest) {
  const actual = fs.realpathSync(dest);
  for (const edition of BACKUP_FOLDERS) {
    const root = path.join(appData, edition);
    const resolvedRoot = existsDirectory(root) ? fs.realpathSync(root) : path.resolve(root);
    const relative = path.relative(resolvedRoot, actual);
    if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) {
      throw new Error('اختار مجلد خارج مجلدات بيانات التطبيق.');
    }
  }
  return actual;
}

function readStore(dbFile, unseal) {
  const data = fs.readFileSync(dbFile);
  if (!data.subarray(0, DB_MAGIC.length).equals(DB_MAGIC)) return JSON.parse(data.toString('utf8'));
  const keyFile = path.join(path.dirname(dbFile), KEY_NAME);
  const { enc } = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
  if (typeof enc !== 'string' || !enc) throw new Error('مفتاح قراءة بيانات التطبيق غير موجود.');
  const key = Buffer.from(unseal(Buffer.from(enc, 'base64')), 'hex');
  if (key.length !== 32) throw new Error('مفتاح قراءة بيانات التطبيق غير صالح.');
  try {
    const size = DB_MAGIC.length;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(size, size + 12));
    decipher.setAuthTag(data.subarray(size + 12, size + 28));
    const plain = Buffer.concat([decipher.update(data.subarray(size + 28)), decipher.final()]);
    try { return JSON.parse(plain.toString('utf8')); } finally { plain.fill(0); }
  } finally { key.fill(0); }
}

/**
 * كتابة الملف النهائي في مكانه بتخلي نافذة كسر: لو العملية اتقطعت في نصها
 * (كهربا، قرص مليان، العملية اتقتلت) قاعدة البيانات تبقى نص ملف. بنكتب في
 * ملف مؤقت في نفس المجلد، بنجبره على القرص، وبعدين بنستبدل بالاسم — فإما
 * النسخة القديمة كاملة أو الجديدة كاملة، ومفيش حالة تالتة.
 */
function writeFileAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  const tmp = path.join(dir, `.${path.basename(filePath)}.tmp-${process.pid}-${Date.now()}`);
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    let lastErr = null;
    for (let i = 0; i < 4; i += 1) {
      try { fs.renameSync(tmp, filePath); lastErr = null; break; }
      catch (err) {
        lastErr = err;
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(String(err && err.code))) break;
        const until = Date.now() + 120;
        while (Date.now() < until) { /* انتظار قصير قبل إعادة المحاولة */ }
      }
    }
    if (lastErr) throw lastErr;
  } catch (err) {
    if (fd !== null) { try { fs.closeSync(fd); } catch { /* ignore */ } }
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw err;
  }
}

function writeStore(dbFile, state, unseal) {
  const existing = fs.readFileSync(dbFile);
  const text = JSON.stringify(state);
  let output = text;
  if (existing.subarray(0, DB_MAGIC.length).equals(DB_MAGIC)) {
    const { enc } = JSON.parse(fs.readFileSync(path.join(path.dirname(dbFile), KEY_NAME), 'utf8'));
    const key = Buffer.from(unseal(Buffer.from(enc, 'base64')), 'hex');
    try {
      if (key.length !== 32) throw new Error('مفتاح البيانات مش صالح.');
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      output = Buffer.concat([DB_MAGIC, iv, cipher.getAuthTag(), body]);
    } finally { key.fill(0); }
  }
  writeFileAtomic(dbFile, output);
}

function databaseRelativePath(name) {
  return name === MASTER ? DB_NAME : `LegalAIPro_MasterStorage/${DB_NAME}`;
}
function takeScannerAssets(dir, name, unseal) {
  const db = path.join(dir, ...databaseRelativePath(name).split('/'));
  if (!fs.existsSync(db)) return [];
  const data = readStore(db, unseal);
  const assets = [];
  for (const [key, row] of Object.entries(data.documents || {})) {
    if (!row || row.isDeleted || row.is_deleted || row.device_type !== 'desktop' ||
        !['client-scanner', 'case-scanner'].includes(row.scanner_source)) continue;
    const id = row.id || key;
    if (!/^scan_\d+_[a-z0-9]+$/i.test(id) || id.length > 48) continue;
    const folder = path.join(path.dirname(db), 'ScannerBackupFiles');
    const asset = path.join(folder, `${id}.pdf`);
    if (!fs.existsSync(asset)) {
      const source = row.file_path;
      // These names are assigned by the scanner writer. Never follow arbitrary linked paths,
      // copy neighboring files, or expand an entire client or case directory.
      const sourceName = typeof source === 'string' ? path.basename(source) : '';
      if (typeof source !== 'string' || !path.isAbsolute(source) ||
          !sourceName.startsWith(`${id}_`) || !sourceName.toLowerCase().endsWith('.pdf')) continue;
      let stat;
      try { stat = fs.lstatSync(source); } catch (e) {
        if (e.code === 'ENOENT' && row.compressed_base64) continue; // the PDF is embedded in the DB already
        if (e.code === 'ENOENT') throw new Error('ملف PDF محفوظ من الماسح مش موجود. راجع ملفات القضايا قبل النسخ.');
        throw e;
      }
      if (!stat.isFile()) throw new Error('ملف PDF مرتبط بالماسح مش ملف عادي.');
      const before = fileDigest(source);
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      fs.copyFileSync(source, asset, fs.constants.COPYFILE_EXCL);
      if (!equals(before, fileDigest(asset)) || !equals(before, fileDigest(source))) throw new Error('ملف PDF اتغير أثناء النسخ.');
    }
    assets.push({ key, id });
  }
  return assets;
}

function rebaseScannerAssets(stage, appData, manifest, unseal, authorize) {
  for (const entry of manifest.editions) {
    if (!entry.scannedAssets?.length) continue;
    const base = path.join(stage, entry.name);
    const dbRel = databaseRelativePath(entry.name).split('/');
    const db = path.join(base, ...dbRel);
    const state = readStore(db, unseal);
    for (const { key, id } of entry.scannedAssets) {
      if (!/^scan_\d+_[a-z0-9]+$/i.test(id) || !Object.hasOwn(state.documents || {}, key)) throw new Error('ربط ملف الماسح في النسخة غير صالح.');
      const row = state.documents[key];
      const currentPath = row.file_path;
      const newPath = path.join(appData, entry.name, ...dbRel.slice(0, -1), 'ScannerBackupFiles', `${id}.pdf`);
      row.file_path = newPath;
      if (!row.file_url || row.file_url === currentPath) row.file_url = newPath;
    }
    writeStore(db, state, unseal);
    entry.inventory = inventory(base);
  }
  const { mac: _priorMac, ...body } = manifest;
  fs.writeFileSync(path.join(stage, MANIFEST_NAME), JSON.stringify({ ...body, mac: authorize(JSON.stringify(body)) }), { mode: 0o600 });
  return verifySnapshot(stage, unseal, authorize);
}

function countRecords(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('ملف بيانات التطبيق غير صالح.');
  const out = {};
  // المالية بتتكتب في المخزن باسم financeTransactions، وفي تصدير النسخة
  // finance_transactions — الاتنين مقبولين، وإلا النسخة ترفض على مكتب حقيقي.
  const ALIASES = { finance_transactions: ['finance_transactions', 'financeTransactions'] };
  for (const [key, table] of Object.entries(CATEGORIES)) {
    const candidates = ALIASES[table] || [table];
    const found = candidates.find((name) => data[name] && typeof data[name] === 'object');
    const rows = found ? data[found] : undefined;
    if (!rows || typeof rows !== 'object') throw new Error('مش ممكن التحقق من كل سجلات النسخة.');
    out[key] = Object.values(rows).filter((r) => r && typeof r === 'object' && !r.isDeleted && !r.is_deleted).length;
  }
  return out;
}

function countProfile(root, info, unseal, name) {
  const expected = databaseRelativePath(name);
  const file = info.files.find((f) => f.path === expected);
  if (!file && name === MASTER) throw new Error('ملف قاعدة بيانات المكتب غير موجود في مجلد البيانات الرئيسي.');
  if (file) return countRecords(readStore(path.join(root, ...file.path.split('/')), unseal));
  const hub = info.files.find(f => f.path === '.office_sync_db.json');
  return hub ? countRecords(readStore(path.join(root, hub.path), unseal)) : null;
}

/**
 * نسخة من البيانات اللي بتفرق، من غير ما تجمّد البرنامج.
 *
 * كان: تلات مرات هاش لكل ملف (قبل، بعد، وعلى النسخة) وكلها متزامنة في العملية
 * الرئيسية — فمكتب فيه ممسوحات كبيرة كان بيجمّد النافذة دقايق.
 * بقى: قراءة واحدة للفهرس، ونسخ بيحسب الهاش وهو بيكتب (من غير قراءة زيادة)،
 * ومقارنة هاش النسخة بهاش الأصل، وفسحة للحدث بين كل دفعة ملفات، وتقدّم وإلغاء.
 */
async function snapshot(appData, stage, unseal, expectedCounts = {}, authorize, options = {}) {
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const shouldCancel = typeof options.shouldCancel === 'function' ? options.shouldCancel : () => false;
  const yieldNow = () => new Promise((resolve) => setImmediate(resolve));
  const manifest = { version: FILE_VERSION, createdAt: new Date().toISOString(), editions: [] };
  const check = () => {
    if (shouldCancel()) throw new Error('النسخة اتلغت. مفيش ملف اتحفظ، والنسخة القديمة زي ما هي.');
  };
  for (const name of BACKUP_FOLDERS) {
    const current = path.join(appData, name);
    if (!existsDirectory(current)) continue; // A never-installed edition has no folder to capture.
    onProgress?.({ phase: 'read', edition: name, files: 0, bytes: 0 });
    const before = inventory(current, { profile: true });
    check();
    const liveCounts = countProfile(current, before, unseal, name);
    if (expectedCounts[name] && !equals(liveCounts, expectedCounts[name])) {
      throw new Error('البيانات اتحركت. أعداد القضايا والموكلين والجلسات والحركات لسه مش متطابقة.');
    }
    const copy = path.join(stage, name);
    fs.mkdirSync(copy, { recursive: true });
    for (const dir of before.dirs) fs.mkdirSync(path.join(copy, ...dir.split('/')), { recursive: true });
    const total = before.files.length;
    const copied = [];
    for (let index = 0; index < before.files.length; index += 1) {
      const file = before.files[index];
      const parts = file.path.split('/');
      const written = copyAndDigest(path.join(current, ...parts), path.join(copy, ...parts));
      if (written.bytes !== file.bytes || written.sha256 !== file.sha256) {
        // الملف اتغيّر وهو بيتنسخ: النسخة مش مطابقة، بنرفض بدل ما نحفظ نسخة نصها قديم.
        throw new Error('البيانات اتغيرت أثناء النسخ. النسخة دي مش هتتحفظ. جرّب تاني بعد ما يخلص الحفظ.');
      }
      copied.push({ path: file.path, ...written });
      if (index % 64 === 63) {
        onProgress?.({ phase: 'copy', edition: name, files: index + 1, total });
        await yieldNow();
        check();
      }
    }
    const captured = { dirs: before.dirs, files: copied };
    const copiedCounts = countProfile(copy, captured, unseal, name);
    if (!equals(liveCounts, copiedCounts)) throw new Error('أعداد السجلات مختلفة. النسخة دي مش هتتحفظ.');
    const scannedAssets = takeScannerAssets(copy, name, unseal);
    manifest.editions.push({ name, counts: copiedCounts, inventory: inventory(copy), scannedAssets });
    onProgress?.({ phase: 'done', edition: name, files: total, total });
  }
  if (!manifest.editions.some((edition) => edition.counts)) throw new Error('مفيش قاعدة بيانات مكتب ممكن التحقق منها.');
  const mac = authorize?.(JSON.stringify(manifest));
  if (typeof mac !== 'string' || !/^[a-f0-9]{64}$/.test(mac)) throw new Error('مش ممكن توقيع النسخة المحلية.');
  fs.writeFileSync(path.join(stage, MANIFEST_NAME), JSON.stringify({ ...manifest, mac }), { flag: 'wx', mode: 0o600 });
  return manifest;
}

/** نسخ ملف وحساب بصمته في نفس القراءة: مفيش قراءة تانية للملف بعد النسخ. */
function copyAndDigest(source, target) {
  const hash = crypto.createHash('sha256');
  const input = fs.openSync(source, 'r');
  let output = null;
  let bytes = 0;
  try {
    output = fs.openSync(target, 'wx', 0o600);
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const read = fs.readSync(input, buffer, 0, buffer.length, null);
      if (!read) break;
      hash.update(buffer.subarray(0, read));
      let offset = 0;
      while (offset < read) offset += fs.writeSync(output, buffer, offset, read - offset);
      bytes += read;
    }
  } finally {
    if (output !== null) fs.closeSync(output);
    fs.closeSync(input);
  }
  return { bytes, sha256: hash.digest('hex') };
}

function verifySnapshot(stage, unseal, authorize, { recovery = false } = {}) {
  const { mac, ...manifest } = JSON.parse(fs.readFileSync(path.join(stage, MANIFEST_NAME), 'utf8'));
  if (typeof mac !== 'string' || !/^[a-f0-9]{64}$/.test(mac) || !authorize?.(JSON.stringify(manifest), mac)) {
    throw new Error(S.t07);
  }
  if (manifest.version !== FILE_VERSION || !Array.isArray(manifest.editions) || !manifest.editions.length ||
      Number.isNaN(Date.parse(manifest.createdAt))) throw new Error('صيغة النسخة غير مدعومة.');
  const expected = new Set(recovery ? [MANIFEST_NAME, RECOVERY_NAME] : [MANIFEST_NAME]);
  for (const edition of manifest.editions) {
    if (!BACKUP_FOLDERS.includes(edition.name) || expected.has(edition.name)) throw new Error('النسخة فيها مجلد بيانات غير متوقع.');
    expected.add(edition.name);
    const dir = path.join(stage, edition.name);
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('مجلد بيانات النسخة مش صالح.');
    const info = inventory(dir);
    if (!equals(edition.inventory, info) || !equals(edition.counts, countProfile(dir, info, unseal, edition.name))) {
      throw new Error('النسخة غير مطابقة. الاستعادة متوقفة لحماية بياناتك.');
    }
  }
  if (!equals([...expected].sort(), fs.readdirSync(stage).sort())) throw new Error('النسخة فيها ملفات غير متوقعة.');
  return manifest;
}

module.exports = { EDITIONS, MASTER, BACKUP_FOLDERS, MANIFEST_NAME, RECOVERY_NAME, FILE_VERSION, KEY_NAME, assertOutsideProfiles, fileDigest, inventory, countRecords, snapshot, verifySnapshot, rebaseScannerAssets, writeStore, writeFileAtomic, copyAndDigest };
