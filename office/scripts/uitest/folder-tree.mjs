/**
 * شجرة القرص: قراءة اللي على القرص، تقرير انحراف لملفات اتحطت بالإيد بعد
 * التنصيب، وتسجيل الملف ده في السجلات.
 *
 * الترحيل ودمج أسماء الخصوم اتشالوا من البرنامج خلاص: التنصيب بيبدأ نضيف
 * ومفيش أي علاقة ببيانات قديمة. الاختبار بيتأكد إن المسار نفسه مش موجود
 * وإن القرص ما بيتغيّرش من أي نداء.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

const seed = makeSeed({
  role: 'general_manager',
  clients: [],
  cases: [
    { id: 'k1245', no: '1245', client: 'موكل الاختبار', opponents: [{ name: 'شركة النيل' }], version: 1 },
  ],
  sessions: [],
  documents: [],
});
seed.deviceTokenKey = crypto.randomBytes(32).toString('hex');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foldertree-'));
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));

const baseRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'clientsroot-'));
const client = 'موكل الاختبار';
const keep = path.join(baseRoot, client, 'شركة النيل', 'دعوى_1245');
fs.mkdirSync(path.join(keep, '1 - مستندات وأدلة الدعوى'), { recursive: true });
fs.writeFileSync(path.join(keep, '1 - مستندات وأدلة الدعوى', 'عقد_الإيجار.pdf'), 'x'.repeat(120));
// قضية بأكتر من خصم: مكانها «قضايا الخصوم المشتركة» وبس
const sharedDir = path.join(baseRoot, client, 'قضايا الخصوم المشتركة', 'دعوى_1300');
fs.mkdirSync(path.join(sharedDir, '1 - مستندات وأدلة الدعوى'), { recursive: true });
fs.writeFileSync(path.join(sharedDir, '1 - مستندات وأدلة الدعوى', 'توكيل.pdf'), 'z'.repeat(50));
// ملف حطه المستخدم بإيده بعد التنصيب، مش مسجّل في البرنامج
const dropped = path.join(keep, '1 - مستندات وأدلة الدعوى', 'محضر_جلسة_يدوي.pdf');
fs.writeFileSync(dropped, 'y'.repeat(30));

const PORT = 4793;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: 'ignore',
});
const LOCAL = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i += 1) {
  try { const r = await fetch(`${LOCAL}/api/health`); if (r.ok) break; } catch { /* لسه */ }
  await sleep(250);
}
let secret = '';
for (let i = 0; i < 40; i += 1) {
  const f = path.join(dir, '.office_ui_secret');
  if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; }
  await sleep(250);
}
const headers = { 'Content-Type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) };
const post = async (url, body) => {
  const r = await fetch(`${LOCAL}${url}`, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};
const inventory = (dirPath) => {
  const out = [];
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) { out.push('D:' + full); walk(full); }
      else { out.push('F:' + full + ':' + fs.statSync(full).size); }
    }
  };
  walk(dirPath);
  return out.sort().join('|');
};

try {
  const before = inventory(baseRoot);

  // ١ المسار القديم متمسوح
  const mig = await post('/api/folders/migration-report', { baseRoot });
  check('١ مسار الترحيل متمسوح من السيرفر', mig.status === 404, `status=${mig.status}`);
  const mergeCandidates = await fetch(`${LOCAL}/api/opponents/merge-candidates`, { headers });
  const mergeBody = await mergeCandidates.json().catch(() => null);
  // المسار مش موجود: الرد مش رد API (الصفحة بترجع HTML)، مش {success:true}
  check('٢ تقرير دمج أسماء الخصوم متمسوح', !mergeBody || mergeBody.success !== true, `status=${mergeCandidates.status} body=${JSON.stringify(mergeBody).slice(0, 60)}`);

  // ٣ الشجرة
  const tree = await post('/api/folders/tree', { baseRoot });
  const cl = (tree.body?.clients || [])[0];
  check('٣ الشجرة رجّعت الموكل والخصوم', tree.status === 200 && (cl?.opponents || []).length === 1, `opponents=${(cl?.opponents || []).length}`);
  check('٤ القضية المشتركة ظاهرة في مجلدها المشترك', cl?.hasSharedFolder === true && (cl?.sharedCases || []).length === 1, JSON.stringify((cl?.sharedCases || []).map((c) => c.caseNo)));
  check('٥ القضية المشتركة مش في مجلد أي خصم', (cl?.opponents || []).every((o) => !(o.cases || []).some((c) => c.caseNo === '1300')), '');

  // ٦ الانحراف
  const drift1 = await post('/api/folders/drift-report', { baseRoot });
  const unregistered1 = drift1.body?.report?.unregisteredFiles || [];
  check('٦ الملف اللي اتحط بالإيد ظهر في الانحراف', unregistered1.some((u) => u.relPath.includes('محضر_جلسة_يدوي.pdf')), `unregistered=${unregistered1.length}`);

  // ٧ التسجيل
  const reg = await post('/api/folders/register-file', {
    baseRoot,
    clientName: client,
    opponent: 'شركة النيل',
    caseNo: '1245',
    relPath: path.join('دعوى_1245', '1 - مستندات وأدلة الدعوى', 'محضر_جلسة_يدوي.pdf'),
  });
  check('٧ الملف اتسجّل كمستند', reg.status === 200 && reg.body?.success === true && Boolean(reg.body?.document?.id), `status=${reg.status}`);
  check('٨ السجل فيه رقم القضية والموكل', reg.body?.document?.case_no === '1245' && reg.body?.document?.client_name === client, String(reg.body?.document?.case_no));

  const drift2 = await post('/api/folders/drift-report', { baseRoot });
  const stillThere = (drift2.body?.report?.unregisteredFiles || []).some((u) => u.relPath.includes('محضر_جلسة_يدوي.pdf'));
  check('٩ الملف اختفى من الانحراف بعد التسجيل', stillThere === false, `still=${stillThere}`);

  // ١٠ مسار برّه الجذر
  const outside = await post('/api/folders/register-file', {
    baseRoot,
    clientName: client,
    opponent: 'شركة النيل',
    caseNo: '1245',
    relPath: path.join('..', '..', '..', 'etc', 'passwd'),
  });
  check('١٠ مسار برّه مجلد الموكلين اترفض', outside.status === 400 && outside.body?.error === 'REGISTER_PATH_OUTSIDE_ROOT', `status=${outside.status}`);

  // ١١ القرص ما اتغيّرش
  const after = inventory(baseRoot);
  check('١١ القرص ما اتغيّرش: مفيش نقل ولا حذف ولا إعادة تسمية', before === after, `before=${before.length} after=${after.length}`);
} finally {
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(baseRoot, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'FOLDER_TREE_OK migration=removed drift=yes register=yes disk=untouched' : `FOLDER_TREE_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
