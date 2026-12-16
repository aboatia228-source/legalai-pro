// إثبات استعادة على ملف مكتب بحجمه الحقيقي (63 موكل / 26 قضية / 2 جلسة)،
// وإن الاستعادة المقطوعة بترجع البيانات زي ما كانت، وإن النسخة المعدّلة بترفض.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert');
const { snapshot, BACKUP_FOLDERS, MANIFEST_NAME, KEY_NAME, MASTER } = require('../backupSnapshot.cjs');
const { queueRestore, applyPendingRestore, ensureStateRoot } = require('../backupRestore.cjs');

const { makeCheck } = require('./helpers.cjs');
const { check, failures } = makeCheck();

const MAGIC = Buffer.from('LAIPENC1');
const KEY_HEX = crypto.randomBytes(32).toString('hex');
const plainUtf8 = (buf) => buf.toString('utf8');
const authorizeSnapshot = (json) => crypto.createHash('sha256').update(json).digest('hex');
const verify = (json, mac) => crypto.createHash('sha256').update(json).digest('hex') === mac;

function writeSyntheticEncrypted(dbFile, data) {
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  fs.writeFileSync(path.join(path.dirname(dbFile), KEY_NAME), JSON.stringify({ enc: Buffer.from(KEY_HEX, 'utf8').toString('base64') }));
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(KEY_HEX, 'hex'), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  fs.writeFileSync(dbFile, Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]));
}
function profileData(clients) {
  const rows = (n, tag) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${tag}${i}`, { id: `${tag}${i}`, name: `${tag} ${i}`, isDeleted: false }]));
  return {
    clients: rows(clients, 'client'), cases: rows(26, 'case'), sessions: rows(2, 'session'),
    finance_transactions: rows(40, 'fin'),
  };
}
function buildProfile(appData, clients) {
  for (const name of ['LegalAIPro-Main', MASTER]) {
    const db = name === MASTER
      ? path.join(appData, name, 'legal_office_database.json')
      : path.join(appData, name, MASTER, 'legal_office_database.json');
    writeSyntheticEncrypted(db, profileData(clients));
  }
}
function readData(db) {
  const raw = fs.readFileSync(db);
  if (!raw.subarray(0, MAGIC.length).equals(MAGIC)) return JSON.parse(raw.toString('utf8'));
  const size = MAGIC.length;
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(KEY_HEX, 'hex'), raw.subarray(size, size + 12));
  d.setAuthTag(raw.subarray(size + 12, size + 28));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(size + 28)), d.final()]).toString('utf8'));
}
function counts(appData) {
  const db = path.join(appData, MASTER, 'legal_office_database.json');
  const d = readData(db);
  return { clients: Object.keys(d.clients).length, cases: Object.keys(d.cases).length, sessions: Object.keys(d.sessions).length };
}

(async () => {
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-real-'));
const appData = path.join(root, 'LegalAIPro');
buildProfile(appData, 63);
check('the office profile starts at his real volumes', JSON.stringify(counts(appData)) === JSON.stringify({ clients: 63, cases: 26, sessions: 2 }), counts(appData));

// 1) نسخة كاملة من الملف ده
const stage1 = fs.mkdtempSync(path.join(root, 'stage1-'));
const manifest = await snapshot(appData, stage1, plainUtf8, {}, authorizeSnapshot);
const installed = BACKUP_FOLDERS.filter((name) => fs.existsSync(path.join(appData, name)));
check('the snapshot captured every installed folder', JSON.stringify(manifest.editions.map((e) => e.name)) === JSON.stringify(installed), manifest.editions.map((e) => e.name));
check('and the manifest carries no folder outside the office', manifest.editions.every((e) => ['LegalAIPro-Main', 'LegalAIPro_MasterStorage'].includes(e.name)), manifest.editions.map((e) => e.name));
check('and the record counts it recorded match the office', manifest.editions.every((e) => !e.counts || (e.counts.clients === 63 && e.counts.cases === 26)), manifest.editions.map((e) => e.counts));

// 2) المكتب اشتغل بعد النسخة: موكل جديد اتضاف
buildProfile(appData, 64);
check('the office moved on after the backup', counts(appData).clients === 64);

// 3) الاستعادة
const stateRoot = ensureStateRoot(appData);
const incoming1 = fs.mkdtempSync(path.join(stateRoot, 'incoming-'));
for (const entry of fs.readdirSync(stage1)) fs.cpSync(path.join(stage1, entry), path.join(incoming1, entry), { recursive: true });
queueRestore(appData, incoming1, plainUtf8, verify);
const result = applyPendingRestore(appData, plainUtf8, verify);
check('the restore reports success', result.ok === true, result);
check('the office is back on the snapshot data', counts(appData).clients === 63, counts(appData));
check('and the data that was there is set aside, not destroyed',
  result.setAside && counts(result.setAside).clients === 64, result.setAside && counts(result.setAside));

// 4) نسخة اتعدلت بعد ما اتاخدت: لازم تترفض قبل أي لمس للبيانات
const stage2 = fs.mkdtempSync(path.join(root, 'stage2-'));
await snapshot(appData, stage2, plainUtf8, {}, authorizeSnapshot);
const tamperTarget = path.join(stage2, MASTER, 'legal_office_database.json');
const bytes = fs.readFileSync(tamperTarget);
bytes[bytes.length - 1] ^= 0x01;
fs.writeFileSync(tamperTarget, bytes);
const incoming2 = fs.mkdtempSync(path.join(stateRoot, 'incoming-'));
for (const entry of fs.readdirSync(stage2)) fs.cpSync(path.join(stage2, entry), path.join(incoming2, entry), { recursive: true });
let refused = null;
try { queueRestore(appData, incoming2, plainUtf8, verify); } catch (e) { refused = e.message; }
check('a copy that changed after it was taken is refused', /غير مطابقة|مصدر/.test(String(refused)), refused);
check('and the office data is untouched by the refusal', counts(appData).clients === 63, counts(appData));

// 5) استعادة اتقطعت في نصها (كهربا / العملية اتقتلت): لازم ترجع البيانات الأصلية
const stage3 = fs.mkdtempSync(path.join(root, 'stage3-'));
await snapshot(appData, stage3, plainUtf8, {}, authorizeSnapshot);
const incoming3 = fs.mkdtempSync(path.join(stateRoot, 'incoming-'));
for (const entry of fs.readdirSync(stage3)) fs.cpSync(path.join(stage3, entry), path.join(incoming3, entry), { recursive: true });
queueRestore(appData, incoming3, plainUtf8, verify);
// المحاكاة: المكتب اتنقل لبره والعملية ماتت قبل ما النسخة تتحط
const saved = fs.mkdtempSync(path.join(stateRoot, 'before-restore-'));
const entries = BACKUP_FOLDERS.map((name) => ({ name, hadOriginal: fs.existsSync(path.join(appData, name)) }));
fs.renameSync(path.join(appData, MASTER), path.join(saved, MASTER));
fs.writeFileSync(path.join(stateRoot, 'restore-journal.json'), JSON.stringify({ incoming: path.basename(incoming3), saved: path.basename(saved), finished: false, entries }));
const interrupted = applyPendingRestore(appData, plainUtf8, verify);
check('an interrupted restore says it stopped', interrupted.ok === false && /اتوقفت/.test(interrupted.message), interrupted);
check('and the office data comes back exactly as it was', counts(appData).clients === 63, counts(appData));
check('with no journal left behind', !fs.existsSync(path.join(stateRoot, 'restore-journal.json')));

fs.rmSync(root, { recursive: true, force: true });
console.log(failures() === 0 ? 'ALL PASS' : `${failures()} FAILED`);
process.exit(failures() === 0 ? 0 : 1);

})();
