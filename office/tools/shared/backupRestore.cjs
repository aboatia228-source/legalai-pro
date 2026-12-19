'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { BACKUP_FOLDERS, verifySnapshot } = require('./backupSnapshot.cjs');

const STATE_DIR = 'LegalAIPro_BackupControl';
const PENDING = 'restore-pending.json';
const JOURNAL = 'restore-journal.json';

function ensureStateRoot(appData) {
  const root = path.join(appData, STATE_DIR);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(root).isDirectory()) throw new Error('مجلد الاستعادة مش صالح.');
  return root;
}
function writeAtomic(file, value) {
  const temp = `${file}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}
function read(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function area(root, name, prefix) {
  if (typeof name !== 'string' || !name.startsWith(prefix) || !/^[A-Za-z0-9-]+$/.test(name)) throw new Error('مسار الاستعادة غير صالح.');
  return path.join(root, name);
}
function actualDirectory(p) {
  try {
    if (!fs.lstatSync(p).isDirectory()) throw new Error('الاستعادة لقت ملف أو رابط مكان مجلد البيانات.');
    return true;
  } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
function tryLock(root) {
  const mutex = path.join(root, 'operation.lock');
  const owner = `${process.pid}:${require('node:crypto').randomUUID()}`;
  const acquire = () => fs.writeFileSync(mutex, owner, { mode: 0o600, flag: 'wx' });
  try { acquire(); }
  catch (e) {
    if (e.code !== 'EEXIST') throw e;
    let current;
    try { current = fs.readFileSync(mutex, 'utf8'); } catch { return null; }
    const id = Number(current.split(':')[0]);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    try { process.kill(id, 0); return null; }
    catch (err) { if (err.code !== 'ESRCH') return null; }
    try {
      // All contenders check the owner again before reclaiming an abandoned lock.
      if (fs.readFileSync(mutex, 'utf8') !== current) return null;
      fs.unlinkSync(mutex);
      acquire();
    } catch { return null; }
  }
  return () => {
    try { if (fs.readFileSync(mutex, 'utf8') === owner) fs.unlinkSync(mutex); } catch {}
  };
}
function statusResult(appData) {
  const file = path.join(appData, STATE_DIR, 'restore-result.json');
  try { return read(file); } catch { return null; }
}
function queueRestore(appData, verifiedStage, unseal, authorize) {
  const root = ensureStateRoot(appData);
  if (path.dirname(verifiedStage) !== root || !fs.existsSync(area(root, path.basename(verifiedStage), 'incoming-'))) {
    throw new Error('النسخة مش متحضرة للاستعادة.');
  }
  if (fs.existsSync(path.join(root, PENDING)) || fs.existsSync(path.join(root, JOURNAL))) throw new Error('فيه استعادة تانية لسه متعلقة.');
  const manifest = verifySnapshot(verifiedStage, unseal, authorize);
  writeAtomic(path.join(root, PENDING), { incoming: path.basename(verifiedStage), createdAt: manifest.createdAt });
  return manifest;
}

// Uses only directory renames on the same disk. Call while both applications and the hub are idle.
// The durable journal lets the next startup roll back an interruption between editions.
function applyPendingRestore(appData, unseal, authorize, beforeSwap = () => {}) {
  const root = ensureStateRoot(appData);
  const journalPath = path.join(root, JOURNAL);
  const requestPath = path.join(root, PENDING);
  const resultPath = path.join(root, 'restore-result.json');
  if (fs.existsSync(journalPath)) {
    const stale = read(journalPath);
    if (!stale.finished) rollback(appData, root, stale);
    fs.rmSync(requestPath, { force: true });
    fs.rmSync(journalPath, { force: true });
    const status = stale.finished
      ? { ok: true, restoredAt: stale.appliedAt, setAside: area(root, stale.saved, 'before-restore-') }
      : { ok: false, message: 'الاستعادة اتوقفت. البيانات اللي كانت موجودة رجعت زي ما كانت.' };
    writeAtomic(resultPath, status);
    return status;
  }
  if (!fs.existsSync(requestPath)) return null;
  const { incoming } = read(requestPath);
  const staged = area(root, incoming, 'incoming-');
  const manifest = verifySnapshot(staged, unseal, authorize);
  beforeSwap();
  const saved = fs.mkdtempSync(path.join(root, 'before-restore-'));
  const plan = {
    incoming, saved: path.basename(saved), finished: false,
    entries: manifest.editions.map(({ name }) => ({ name, hadOriginal: actualDirectory(path.join(appData, name)) })),
  };
  writeAtomic(journalPath, plan);
  try {
    // Move all originals out before installing any of the copied editions.
    for (const item of plan.entries) if (item.hadOriginal) {
      fs.renameSync(path.join(appData, item.name), path.join(saved, item.name));
    }
    for (const { name } of plan.entries) fs.renameSync(path.join(staged, name), path.join(appData, name));
    plan.finished = true;
    plan.appliedAt = new Date().toISOString();
    writeAtomic(journalPath, plan);
  } catch (error) {
    rollback(appData, root, plan);
    fs.rmSync(requestPath, { force: true });
    fs.rmSync(journalPath, { force: true });
    const result = { ok: false, message: 'الاستعادة فشلت. بياناتك قبل الاستعادة رجعت لمكانها.' };
    writeAtomic(resultPath, result);
    return result;
  }
  fs.rmSync(requestPath, { force: true });
  const result = { ok: true, restoredAt: plan.appliedAt, setAside: saved };
  writeAtomic(resultPath, result);
  fs.rmSync(journalPath, { force: true });
  try { fs.rmSync(staged, { recursive: true, force: true }); } catch {}
  return result;
}

function rollback(appData, root, plan) {
  const saved = area(root, plan.saved, 'before-restore-');
  const staged = area(root, plan.incoming, 'incoming-');
  for (const item of [...plan.entries].reverse()) {
    const { name, hadOriginal } = item;
    if (!BACKUP_FOLDERS.includes(name)) throw new Error('خطة الاستعادة فيها مجلد غير متوقع.');
    const originallySaved = path.join(saved, name);
    const incoming = path.join(staged, name);
    const current = path.join(appData, name);
    if ((!hadOriginal || actualDirectory(originallySaved)) && !actualDirectory(incoming) && actualDirectory(current)) {
      fs.renameSync(current, incoming);
    }
    if (hadOriginal && actualDirectory(originallySaved)) fs.renameSync(originallySaved, current);
  }
}

module.exports = { STATE_DIR, PENDING, JOURNAL, ensureStateRoot, tryLock, queueRestore, applyPendingRestore, statusResult, writeAtomic };
