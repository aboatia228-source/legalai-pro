'use strict';
/**
 * النسخة الاحتياطية لنسخة Tauri: الملف اللي بيطلع من المكتب مشفّر بعبارة مرور
 * بيكتبها صاحب المكتب وقت النسخة، ومش بتتخزن في أي مكان.
 *
 * مبني على نفس أدوات إلكترون (ضغط + قفل AES-GCM في portableArchive)، ومش
 * بيستخدم مفتاح الجهاز ولا passphrase.dpapi: لو العبارة اتنسيت، الملف مش
 * بيتفتح — وده مكتوب على الشاشة قبل النسخة، مش بعدها.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zip = require('./backupZip.cjs');
const portable = require('./portableArchive.cjs');

const MANIFEST = 'tauri-backup-manifest.json';
const SKIP = new Set(['node_modules', 'backup-folder.txt']);
const isWorkPath = (rel) => /(^|\/)(backup-work|incoming|inspect|portable-work)-/.test(rel);

const digestFile = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function listFiles(root, base = root, out = []) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (SKIP.has(entry.name) || isWorkPath(rel)) continue;
    if (entry.isDirectory()) listFiles(full, base, out);
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

function checkPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 512) {
    throw new Error('عبارة المرور لازم تكون من 12 حرف على الأقل، وهي اللي بتفتح النسخة على أي جهاز.');
  }
}

/** آخر نسخة في المجلد: الاسم والحجم والتاريخ — اللي شاشة الإعدادات بتعرضه. */
function state({ folder }) {
  const result = { folder: String(folder || ''), lastBackup: null, passwordStored: false };
  if (!result.folder || !fs.existsSync(result.folder)) return result;
  const files = fs.readdirSync(result.folder, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.laip'))
    .map((e) => {
      const full = path.join(result.folder, e.name);
      const stat = fs.statSync(full);
      return { file: e.name, path: full, sizeBytes: stat.size, at: stat.mtime.toISOString() };
    })
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  result.lastBackup = files[0] || null;
  return result;
}

/** نسخة كاملة: ضغط مجلد البيانات، بيان بالبصمات، وبعدين قفل بعبارة المرور. */
async function backup({ dataDir, folder, password, onProgress }) {
  checkPassword(password);
  if (!dataDir || !fs.existsSync(dataDir)) throw new Error('مجلد بيانات المكتب مش موجود.');
  if (!folder) throw new Error('اختار مجلد النسخة الأول.');
  fs.mkdirSync(folder, { recursive: true });
  const work = fs.mkdtempSync(path.join(folder, 'backup-work-'));
  const stage = path.join(work, 'stage');
  fs.mkdirSync(stage, { recursive: true });
  try {
    onProgress?.({ phase: 'copy', done: 0, total: 0 });
    const files = listFiles(dataDir);
    for (const rel of files) {
      const target = path.join(stage, ...rel.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(dataDir, ...rel.split('/')), target);
    }
    const manifest = {
      schema: 'legalai-tauri-backup-v1',
      createdAt: new Date().toISOString(),
      files: files.map((rel) => ({ path: rel, sha256: digestFile(path.join(stage, ...rel.split('/'))) })),
    };
    fs.writeFileSync(path.join(stage, MANIFEST), JSON.stringify(manifest, null, 2), 'utf-8');
    onProgress?.({ phase: 'zip', done: files.length, total: files.length });
    const plain = path.join(work, 'plain.zip');
    await zip.zipFromDirectory(stage, plain);
    const name = `LegalAI-Pro-backup-${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}.laip`;
    const outPath = path.join(folder, name);
    onProgress?.({ phase: 'seal', done: 0, total: 0 });
    await portable.seal({ zipPath: plain, outPath, passphrase: password });
    const sizeBytes = fs.statSync(outPath).size;
    // فحص بعد الكتابة: الملف بيتفتح بنفس العبارة، والبيان جواه سليم.
    const check = await inspect({ archivePath: outPath, password });
    return { ok: true, file: outPath, name, sizeBytes, records: check.files, createdAt: manifest.createdAt };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** فتح الملف والتحقق منه من غير ما نلمس المخزن الحالي. */
async function inspect({ archivePath, password, keep = false }) {
  checkPassword(password);
  if (!archivePath || !fs.existsSync(archivePath)) throw new Error('ملف النسخة مش موجود.');
  const work = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'laip-inspect-'));
  try {
    const plain = path.join(work, 'plain.zip');
    try {
      await portable.open({ archivePath, outPath: plain, passphrase: password });
    } catch {
      throw new Error('عبارة المرور مش صح، أو الملف اتغيّر بعد ما اتعمل. مفيش حاجة اتلمست في المكتب.');
    }
    const stage = path.join(work, 'stage');
    fs.mkdirSync(stage, { recursive: true });
    await zip.expandZipSafely(plain, stage);
    const manifestPath = path.join(stage, MANIFEST);
    if (!fs.existsSync(manifestPath)) throw new Error('الملف ده مش نسخة احتياطية للبرنامج.');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    let bad = 0;
    for (const entry of manifest.files || []) {
      const full = path.join(stage, ...String(entry.path).split('/'));
      if (!fs.existsSync(full) || digestFile(full) !== entry.sha256) bad += 1;
    }
    if (bad > 0) throw new Error(`النسخة فيها ${bad} ملف مش مطابق لبصمته — مش بنسترجع منها.`);
    return { ok: true, createdAt: manifest.createdAt, files: (manifest.files || []).length, stage, workDir: work };
  } finally {
    if (!keep && !process.env.LEGALAI_KEEP_INSPECT) fs.rmSync(work, { recursive: true, force: true });
  }
}

/** استعادة: بنتحقق الأول، وبنحفظ المخزن الحالي جانبًا قبل أي استبدال. */
async function restore({ archivePath, password, dataDir }) {
  const check = await inspect({ archivePath, password, keep: true });
  try {
    return await swapIn(check, dataDir);
  } finally {
    fs.rmSync(check.workDir, { recursive: true, force: true });
  }
}

function swapIn(check, dataDir) {
  if (!dataDir) throw new Error('مسار بيانات المكتب مش معروف.');
  const parent = path.dirname(dataDir);
  const aside = path.join(parent, `store-before-restore-${Date.now()}`);
  fs.mkdirSync(parent, { recursive: true });
  if (fs.existsSync(dataDir)) fs.renameSync(dataDir, aside);
  fs.mkdirSync(dataDir, { recursive: true });
  for (const rel of listFiles(check.stage)) {
    if (rel === MANIFEST) continue;
    const target = path.join(dataDir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(check.stage, ...rel.split('/')), target);
  }
  return { ok: true, files: check.files, previousStoreKeptAt: aside };
}

module.exports = { state, backup, inspect, restore, MANIFEST };
