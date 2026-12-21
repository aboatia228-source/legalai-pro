/**
 * إثباتات مسار المستندات العامة: ~/Documents/General
 * - المجلد بيتعمل لو مش موجود
 * - الكتابة والقراءة الفعلية على القرص
 * - المسار اللي السيرفر بيرجّعه هو نفس المسار اللي الملف اتحفظ فيه
 * - الصلاحيات (ملف 600، مجلد مش مفتوح للكتابة للغير)
 * - بيفضل شغال بعد إعادة تشغيل السيرفر
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { makeSeed, startSeededOffice, sleep } from '../harness.mjs';

const home = `/tmp/gd17-home-${Date.now()}`;
fs.mkdirSync(home, { recursive: true });
const generalRoot = path.join(home, 'Documents', 'General');
delete process.env.LEGALAI_GENERAL_DOCS_DIR;
const prevHome = process.env.HOME;
const prevProfile = process.env.USERPROFILE;
process.env.HOME = home;
process.env.USERPROFILE = home;

const dataDir = `/tmp/gd17-data-${Date.now()}`;
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [] });
const log = [];
const check = (name, ok, detail = '') => { log.push({ name, ok, detail, at: new Date().toISOString() }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
const bytes = Buffer.from('مستند عام ١٧', 'utf8');
const b64 = `data:application/pdf;base64,${bytes.toString('base64')}`;

const boot = async (seedIn, port) => {
  const office = await startSeededOffice({ seed: seedIn, port, dataDir });
  await fetch(`${office.base}/api/access/whoami`).catch(() => {});
  let secret = '';
  for (let i = 0; i < 40; i += 1) {
    const f = path.join(dataDir, '.office_ui_secret');
    if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; }
    await sleep(250);
  }
  return { office, secret };
};
const save = async (base, secret, id) => {
  const r = await fetch(`${base}/api/documents/save-file`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': secret },
    body: JSON.stringify({ id, fileName: `${id}.pdf`, contentBase64: b64 }),
  });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, body: j };
};

try {
  check('١ المجلد مش موجود قبل أول حفظ', !fs.existsSync(generalRoot), generalRoot);

  const first = await boot(seed, 4963);
  const s1 = await save(first.office.base, first.secret, 'gen17a');
  const expected1 = path.join(generalRoot, 'gen17a_gen17a.pdf');
  check('٢ الحفظ رجّع 200 والمجلد اتعمل', s1.status === 200 && fs.existsSync(generalRoot), `HTTP ${s1.status} dir=${fs.existsSync(generalRoot)}`);
  check('٣ المسار الراجع هو نفس مسار الملف على القرص', String(s1.body.filePath || '') === expected1 && fs.existsSync(expected1), `path=${s1.body.filePath || ''}`);
  check('٤ القراءة من الملف بترجّع نفس البايتات', fs.existsSync(expected1) && Buffer.compare(fs.readFileSync(expected1), bytes) === 0, `bytes=${fs.existsSync(expected1) ? fs.readFileSync(expected1).length : 0}`);
  const mode1 = fs.existsSync(expected1) ? (fs.statSync(expected1).mode & 0o777) : 0;
  check('٥ صلاحيات الملف 600 (المالك بس)', mode1 === 0o600, `mode=${mode1.toString(8)}`);
  const dirMode = fs.statSync(generalRoot).mode & 0o777;
  check('٦ صلاحيات المجلد مقفولة للكتابة للغير', (dirMode & 0o022) === 0, `mode=${dirMode.toString(8)}`);
  first.office.stop();
  await sleep(500);

  // إعادة تشغيل السيرفر على نفس مجلد البيانات، والملف الأول لازم يفضل مقروء
  const persisted = JSON.parse(fs.readFileSync(path.join(dataDir, '.office_sync_db.json'), 'utf8'));
  const recorded = (Array.isArray(persisted.documents) ? persisted.documents : []).find((d) => String(d.file_path || '') === expected1);
  check('٧ السجل في المخزن اتكتب واتحفظ', Boolean(recorded) && recorded.document_target === 'general' && /^[a-f0-9]{64}$/.test(String(recorded.sha256 || '')), `record=${recorded ? recorded.document_target : 'مفيش'}`);
  const second = await boot(persisted, 4964);
  check('٨ الملف الأول لسه مقروء بعد إعادة التشغيل', fs.existsSync(expected1) && Buffer.compare(fs.readFileSync(expected1), bytes) === 0);
  const s2 = await save(second.office.base, second.secret, 'gen17b');
  const expected2 = path.join(generalRoot, 'gen17b_gen17b.pdf');
  check('٩ الحفظ التاني بعد إعادة التشغيل شغال في نفس المجلد', s2.status === 200 && String(s2.body.filePath || '') === expected2 && fs.existsSync(expected2), `HTTP ${s2.status} path=${s2.body.filePath || ''}`);
  const mode2 = fs.existsSync(expected2) ? (fs.statSync(expected2).mode & 0o777) : 0;
  check('١٠ صلاحيات الملف التاني 600 بعد إعادة التشغيل', mode2 === 0o600, `mode=${mode2.toString(8)}`);
  const store2 = JSON.parse(fs.readFileSync(path.join(dataDir, '.office_sync_db.json'), 'utf8'));
  const docs = Array.isArray(store2.documents) ? store2.documents : [];
  check('١١ السجلين موجودين في المخزن بعد إعادة التشغيل', docs.some((d) => d.file_path === expected1) && docs.some((d) => d.file_path === expected2), `docs=${docs.length}`);
  second.office.stop();
} finally {
  process.env.HOME = prevHome;
  process.env.USERPROFILE = prevProfile;
}

const failed = log.filter((r) => r.ok === false).length;
fs.writeFileSync('/tmp/general-docs-17.log.json', JSON.stringify(log, null, 2));
console.log(failed === 0 ? 'GENERAL_DOCS_17_OK' : `GENERAL_DOCS_17_FAILED ${failed}`);
try { fs.rmSync(home, { recursive: true, force: true }); } catch {}
process.exit(failed === 0 ? 0 : 1);
