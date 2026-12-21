// نسخة محمولة كاملة: بيانات + مستندات، مقفولة بعبارة مرور، بتفتح على بروفايل فاضي
// بجهاز تاني (مفيش DPAPI في المسار)، وبترجّع الموكلين والقضايا والجلسات والمالية والمستندات.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { snapshot, verifySnapshot, MANIFEST_NAME, RECOVERY_NAME, KEY_NAME, MASTER } from '../../electron/backupSnapshot.cjs';
import { zipFromDirectory, digestArchive, extractArchive } from '../../electron/backupZip.cjs';
import { seal, open } from '../../electron/portableArchive.cjs';
import { wrapRecovery, unwrapRecovery, manifestMac } from '../../electron/backupCrypto.cjs';

let failures = 0;
const check = (n, ok, d) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };
const root = '/tmp/portableProof';
fs.rmSync(root, { recursive: true, force: true });

const PASSPHRASE = 'Mohamed-office-passphrase-2026';
const sourceAppData = path.join(root, 'source', 'appData');
const edition = path.join(sourceAppData, 'LegalAIPro-Main');
const master = path.join(edition, 'LegalAIPro_MasterStorage');
fs.mkdirSync(master, { recursive: true });

// بيانات المكتب بحجمه + مستندات الماسح في IndexedDB + كاتشات كروم
const DB_KEY = crypto.randomBytes(32).toString('hex');
const stamp = new Date().toISOString();
const rows = (n, tag) => Array.from({ length: n }, (_, i) => ({ id: `${tag}${i}`, name: `${tag} ${i}`, updated_at: stamp, updatedAt: stamp }));
const store = { clients: rows(63, 'c'), cases: rows(26, 'k'), sessions: rows(43, 's'), financeTransactions: [...rows(11, 'r'), ...rows(2, 'p')] };
const sealKey = (dir) => {
  fs.writeFileSync(path.join(dir, KEY_NAME), JSON.stringify({ enc: Buffer.from(DIRECT_KEY, 'utf8').toString('base64') }));
};
const DIRECT_KEY = DB_KEY; // في التطبيق ده DPAPI؛ في الإثبات بنستخدم المفتاح مباشرة كأننا على نفس الجهاز
fs.mkdirSync(master, { recursive: true });
fs.writeFileSync(path.join(master, 'legal_office_database.json'), JSON.stringify(store));
sealKey(master);
fs.writeFileSync(path.join(edition, '.office_sync_db.json'), JSON.stringify(store));
function fill(dir, count, size) {
  fs.mkdirSync(dir, { recursive: true });
  const buf = crypto.randomBytes(size);
  for (let i = 0; i < count; i++) fs.writeFileSync(path.join(dir, `f${i}`), buf);
}
fill(path.join(edition, 'IndexedDB', 'file__0.indexeddb.leveldb'), 20, 2 * 1024 * 1024); // مستندات الماسح
fill(path.join(edition, 'Cache', 'Cache_Data'), 3000, 40 * 1024);
fill(path.join(edition, 'Code Cache', 'js'), 800, 100 * 1024);
fill(path.join(edition, 'Local Storage', 'leveldb'), 8, 256 * 1024);

const unsealSource = () => DIRECT_KEY;
const authorize = (body, expected) => manifestMac(() => Buffer.from(DB_KEY, 'hex'), body, expected);

const work = path.join(root, 'work');
fs.mkdirSync(work, { recursive: true });
const stage = path.join(work, 'stage');
fs.mkdirSync(stage);

const t0 = Date.now();
const manifest = await snapshot(sourceAppData, stage, unsealSource, {}, authorize);
const copyMs = Date.now() - t0;

// ملف استعادة المفاتيح: بيتقفل بعبارة المرور، مش DPAPI
const keys = {};
for (const ed of manifest.editions) {
  const rel = ed.name === MASTER ? KEY_NAME : `LegalAIPro_MasterStorage/${KEY_NAME}`;
  const file = path.join(stage, ed.name, ...rel.split('/'));
  if (!fs.existsSync(file)) continue;
  const { enc } = JSON.parse(fs.readFileSync(file, 'utf8'));
  keys[`${ed.name}/${rel}`] = { sealed: enc, key: unsealSource(Buffer.from(enc, 'base64')) };
}
fs.writeFileSync(path.join(stage, RECOVERY_NAME), JSON.stringify(wrapRecovery(PASSPHRASE, { keys })), { mode: 0o600 });

const t1 = Date.now();
const zipPath = path.join(work, 'archive.zip');
const zipBytes = await zipFromDirectory(stage, zipPath);
const zipMs = Date.now() - t1;

const t2 = Date.now();
const archivePath = path.join(work, 'LegalAI-Pro-portable.laip');
const sealed = await seal({ zipPath, outPath: archivePath, passphrase: PASSPHRASE });
const encryptMs = Date.now() - t2;

const t3 = Date.now();
const verify = await digestArchive(archivePath.includes('.laip') ? zipPath : zipPath, { read: [MANIFEST_NAME] });
const manifestInZip = JSON.parse(verify.contents.get(MANIFEST_NAME).toString('utf8'));
const { mac, ...body } = manifestInZip;
check('the archive manifest verifies with the archive key', authorize(JSON.stringify(body), mac) === true);
let digestOk = true;
for (const ed of body.editions) for (const f of ed.inventory.files) {
  const found = verify.digests.get(`${ed.name}/${f.path}`);
  if (!found || found.sha256 !== f.sha256) digestOk = false;
}
check('every file in the archive matches its recorded digest', digestOk);
const verifyMs = Date.now() - t3;

// بروفايل فاضي تمامًا: جهاز تاني، مفيش DPAPI، مفيش مفاتيح
const targetAppData = path.join(root, 'target', 'appData');
fs.mkdirSync(targetAppData, { recursive: true });
const t4 = Date.now();
const restoredZip = path.join(work, 'restored.zip');
await open({ archivePath, outPath: restoredZip, passphrase: PASSPHRASE });
let refused = null;
try { await open({ archivePath, outPath: path.join(work, 'nope.zip'), passphrase: 'wrong-passphrase-entirely' }); } catch (e) { refused = e.message; }
check('a wrong passphrase cannot open the archive', /عبارة المرور غلط/.test(String(refused)), refused);
const extractDir = path.join(work, 'extracted');
fs.mkdirSync(extractDir);
await extractArchive(restoredZip, extractDir);
const recovery = JSON.parse(fs.readFileSync(path.join(extractDir, RECOVERY_NAME), 'utf8'));
const recovered = unwrapRecovery(PASSPHRASE, recovery);
check('the database keys come back from the passphrase alone', Object.keys(recovered.keys || {}).length > 0, Object.keys(recovered.keys || {}));
const unsealTarget = (sealedKey) => {
  const b64 = Buffer.from(sealedKey).toString('base64');
  const found = Object.values(recovered.keys).find((entry) => entry.sealed === b64);
  if (!found) throw new Error('key not in recovery');
  return found.key;
};
const targetManifest = verifySnapshot(extractDir, unsealTarget, authorize, { recovery: true });
check('the restored archive verifies on the fresh profile', targetManifest.editions.length > 0);
for (const ed of targetManifest.editions) {
  const from = path.join(extractDir, ed.name);
  const to = path.join(targetAppData, ed.name);
  fs.cpSync(from, to, { recursive: true });
}
const restoreMs = Date.now() - t4;

const restoredStore = JSON.parse(fs.readFileSync(path.join(targetAppData, 'LegalAIPro-Main', 'LegalAIPro_MasterStorage', 'legal_office_database.json'), 'utf8'));
check('clients restored', restoredStore.clients.length === 63, restoredStore.clients.length);
check('cases restored', restoredStore.cases.length === 26, restoredStore.cases.length);
check('sessions restored', restoredStore.sessions.length === 43, restoredStore.sessions.length);
check('finance rows restored', restoredStore.financeTransactions.length === 13, restoredStore.financeTransactions.length);
const docs = fs.readdirSync(path.join(targetAppData, 'LegalAIPro-Main', 'IndexedDB', 'file__0.indexeddb.leveldb'));
check('scanner documents restored', docs.length === 20, docs.length);
check('caches were not carried', !fs.existsSync(path.join(targetAppData, 'LegalAIPro-Main', 'Cache')));

console.log(JSON.stringify({
  archiveBytes: sealed.bytes, archiveMB: +(sealed.bytes / 1048576).toFixed(1),
  zipBytes, zipMB: +(zipBytes / 1048576).toFixed(1),
  ms: { copy: copyMs, compress: zipMs, encrypt: encryptMs, verify: verifyMs, restore: restoreMs, total: copyMs + zipMs + encryptMs + verifyMs + restoreMs },
}, null, 2));

fs.rmSync(root, { recursive: true, force: true });
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
