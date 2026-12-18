/**
 * اختبار الجرد والظلّ: القراءة بس، والفرق بيتقال صح، والمخزنين ما بيتغيّروش.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const requireCjs = createRequire(import.meta.url);
const shadow = requireCjs('../../electron/storeShadow.cjs');

let failures = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) { failures += 1; console.log(`FAIL  ${name} — متوقع ${JSON.stringify(expected)}، طلع ${JSON.stringify(actual)}`); }
  else console.log(`PASS  ${name} — ${JSON.stringify(actual)}`);
}

function tmpDir(tag: string) {
  const dir = path.join('/tmp', `shadow-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function encryptLikeApp(plain: string, keyHex: string) {
  const key = Buffer.from(keyHex, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from('LAIPENC1', 'utf8'), iv, cipher.getAuthTag(), ct]);
}

const keyHex = crypto.randomBytes(32).toString('hex');
const dataDir = tmpDir('hub');
const masterDir = tmpDir('master');
const hubStore = {
  clients: [{ id: 'c1', name: 'أ', updatedAt: '2026-12-17T01:00:00.000Z' }, { id: 'c2', name: 'ب', updatedAt: '2026-12-17T02:00:00.000Z' }],
  cases: [{ id: 'k1', updatedAt: '2026-12-17T03:00:00.000Z' }],
};
const masterStore = {
  clients: [{ id: 'c1', name: 'أ', updated_at: '2026-12-17T01:00:00.000Z' }, { id: 'c9', name: 'ج', updated_at: '2026-12-16T23:00:00.000Z' }],
  cases: [{ id: 'k1', updated_at: '2026-12-17T03:00:00.000Z' }],
};
fs.writeFileSync(path.join(dataDir, '.office_sync_db.json'), JSON.stringify(hubStore));
fs.writeFileSync(path.join(masterDir, 'legal_office_database.json'), encryptLikeApp(JSON.stringify(masterStore), keyHex));

const hubBefore = shadow.sha256File(path.join(dataDir, '.office_sync_db.json'));
const masterBefore = shadow.sha256File(path.join(masterDir, 'legal_office_database.json'));

const hubRead = shadow.readHubStore(dataDir);
const masterRead = shadow.readMasterStore(masterDir, keyHex);
check('مخزن المكتب بيتقرا', hubRead.ok, true);
check('مخزن سطح المكتب المشفّر بيتفك بالمفتاح', masterRead.ok, true);

const diff = shadow.compareStores(hubRead.store, masterRead.store);
check('عدّاد الموكلين في المكتب', diff.counts.hub.clients, 2);
check('عدّاد الموكلين في سطح المكتب', diff.counts.master.clients, 2);
check('سجل موجود في المكتب بس', diff.onlyHub, ['clients:c2']);
check('سجل موجود في سطح المكتب بس', diff.onlyMaster, ['clients:c9']);
check('آخر تعديل في الاتنين واحد', diff.newerSide, 'equal');
const newerDiff = shadow.compareStores(
  { clients: [{ id: 'c1', updatedAt: '2026-12-17T09:00:00.000Z' }] },
  { clients: [{ id: 'c1', updated_at: '2026-12-17T01:00:00.000Z' }] }
);
check('لما المكتب أحدث بيقولها', newerDiff.newerSide, 'hub');
const olderDiff = shadow.compareStores(
  { clients: [{ id: 'c1', updatedAt: '2026-12-17T01:00:00.000Z' }] },
  { clients: [{ id: 'c1', updated_at: '2026-12-17T09:00:00.000Z' }] }
);
check('ولما سطح المكتب أحدث بيقولها', olderDiff.newerSide, 'master');
check('ومتطابقين بيتقالوا متطابقين', shadow.compareStores({ clients: [{ id: 'c1' }] }, { clients: [{ id: 'c1' }] }).identical, true);
check('مش متطابقين', diff.identical, false);

const lines = shadow.storeShadowLines({ dataDir, masterDir, keyHex });
check('سطرين: جرد + ظلّ', lines.length, 2);
check('الجرد فيه hash للاتنين', lines[0].includes('sha256') && lines[0].includes('hubReadable'), true);
check('الظلّ فيه الفرق', lines[1].includes('onlyMaster'), true);

check('من غير مفتاح: مقفول بصراحة مش تخمين', shadow.readMasterStore(masterDir, '').reason, 'LOCKED_NO_KEY');
check('مخزن مش موجود: MISSING', shadow.readMasterStore(tmpDir('empty'), keyHex).reason, 'MISSING');

check('ملف مخزن المكتب ما اتغيّرش', shadow.sha256File(path.join(dataDir, '.office_sync_db.json')), hubBefore);
check('ملف مخزن سطح المكتب ما اتغيّرش', shadow.sha256File(path.join(masterDir, 'legal_office_database.json')), masterBefore);

if (failures > 0) { console.log(`\n${failures} فشل`); process.exitCode = 1; }
else console.log('\nALL PASS  الجرد والظلّ بيقروا بس، والفرق بيتقال');
