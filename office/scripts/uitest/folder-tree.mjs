/**
 * شجرة القضية على القرص: تقرير الترحيل، شجرة العرض، تقرير الانحراف،
 * وتسجيل ملف اتحط بالإيد.
 *
 * اللي بيتقاس:
 *  - نفس رقم القضية في مجلد خصمين → تقرير الترحيل بيشوفها ويقول أنهي نسخة تفضل،
 *    والملفات اللي في النسخة التانية بس بتظهر باسمها.
 *  - الشجرة بترجّع الاختصار على إنه اختصار، مش قضية.
 *  - ملف اتحط بالإيد مش مسجّل → بيظهر في تقرير الانحراف، وبعد التسجيل بيختفي.
 *  - مسار برّه مجلد الموكلين بيترفض.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({
  role: 'general_manager',
  clients: [],
  cases: [
    // خصم واحد — لكنها مكرّرة على القرص (بقايا البج القديم)
    { id: 'k1245', no: '1245', client: 'موكل الاختبار', opponents: [{ name: 'شركة النيل' }], version: 1 },
    // خصمان — مكانها المشترك
    { id: 'k1400', no: '1400', client: 'موكل الاختبار', opponents: [{ name: 'شركة النيل' }, { name: 'محمد فتحي' }], version: 1 },
    // خصم واحد والنسخ مختلفة
    { id: 'k1500', no: '1500', client: 'موكل الاختبار', opponents: [{ name: 'ورثة علي' }], version: 1 },
    // خصم واحد ونسخة مكرّرة بنفس المحتوى بالحرف
    { id: 'k1600', no: '1600', client: 'موكل الاختبار', opponents: [{ name: 'شركة النيل' }], version: 1 },
  ],
  sessions: [],
  documents: [],
});
seed.deviceTokenKey = TOKEN_KEY;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foldertree-'));
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));

// قرص اختباري: قضية 1245 في مجلد خصمين، وواحد فيهم فيه ملف زيادة.
const baseRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'clientsroot-'));
const client = 'موكل الاختبار';
const keep = path.join(baseRoot, client, 'شركة النيل', 'دعوى_1245');
const dupe = path.join(baseRoot, client, 'محمد فتحي', 'دعوى_1245');
fs.mkdirSync(path.join(keep, '1 - مستندات وأدلة الدعوى'), { recursive: true });
fs.mkdirSync(path.join(dupe, '1 - مستندات وأدلة الدعوى'), { recursive: true });
fs.writeFileSync(path.join(keep, '1 - مستندات وأدلة الدعوى', 'عقد_الإيجار.pdf'), 'x'.repeat(120));
fs.writeFileSync(path.join(keep, '1 - مستندات وأدلة الدعوى', 'صحيفة_الدعوى.pdf'), 'x'.repeat(80));
fs.writeFileSync(path.join(dupe, '1 - مستندات وأدلة الدعوى', 'عقد_الإيجار.pdf'), 'x'.repeat(120));
fs.writeFileSync(path.join(dupe, '1 - مستندات وأدلة الدعوى', 'إيصال_سداد.pdf'), 'x'.repeat(40));
// قضية بأكتر من خصم: مكانها «قضايا الخصوم المشتركة» وبس
const sharedDir = path.join(baseRoot, client, 'قضايا الخصوم المشتركة', 'دعوى_1300');
fs.mkdirSync(path.join(sharedDir, '1 - مستندات وأدلة الدعوى'), { recursive: true });
fs.writeFileSync(path.join(sharedDir, '1 - مستندات وأدلة الدعوى', 'توكيل.pdf'), 'z'.repeat(50));
// 1400: قضية بخصمين مكرّرة في مجلدين — لازم تقترح «قضايا الخصوم المشتركة»
const d1400a = path.join(baseRoot, client, 'شركة النيل', 'دعوى_1400');
const d1400b = path.join(baseRoot, client, 'محمد فتحي', 'دعوى_1400');
fs.mkdirSync(d1400a, { recursive: true });
fs.mkdirSync(d1400b, { recursive: true });
fs.writeFileSync(path.join(d1400a, 'صحيفة.pdf'), 'a'.repeat(20));
fs.writeFileSync(path.join(d1400b, 'صحيفة.pdf'), 'a'.repeat(20));
// 1500: خصم واحد والنسخ مختلفة — قرار المكتب
const d1500a = path.join(baseRoot, client, 'ورثة علي', 'دعوى_1500');
const d1500b = path.join(baseRoot, client, 'محمد فتحي', 'دعوى_1500');
fs.mkdirSync(d1500a, { recursive: true });
fs.mkdirSync(d1500b, { recursive: true });
fs.writeFileSync(path.join(d1500a, 'عقد.pdf'), 'x'.repeat(10));
fs.writeFileSync(path.join(d1500b, 'عقد.pdf'), 'x'.repeat(10));
fs.writeFileSync(path.join(d1500b, 'ورقة_زيادة.pdf'), 'y'.repeat(10));

// 1600: خصم واحد ونسختين بنفس المحتوى — واحدة تفضل والباقي يتشال
const d1600a = path.join(baseRoot, client, 'شركة النيل', 'دعوى_1600');
const d1600b = path.join(baseRoot, client, 'ورثة علي', 'دعوى_1600');
fs.mkdirSync(d1600a, { recursive: true });
fs.mkdirSync(d1600b, { recursive: true });
fs.writeFileSync(path.join(d1600a, 'توكيل.pdf'), 't'.repeat(30));
fs.writeFileSync(path.join(d1600b, 'توكيل.pdf'), 't'.repeat(30));

// ملف اتحط بالإيد في مجلد القضية الأساسي، مش مسجّل في البرنامج
const dropped = path.join(keep, '1 - مستندات وأدلة الدعوى', 'محضر_جلسة_يدوي.pdf');
fs.writeFileSync(dropped, 'y'.repeat(30));

const PORT = 4753;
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
const secret = (() => { try { return fs.readFileSync(path.join(dir, '.office_ui_secret'), 'utf8').trim(); } catch { return ''; } })();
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

try {
  // ١ الترحيل
  const mig = await post('/api/folders/migration-report', { baseRoot });
  const report = mig.body?.report || {};
  check('١ تقرير الترحيل رجع', mig.status === 200 && mig.body?.success === true, `status=${mig.status}`);
  const toShared = (report.toShared || []).find((m) => m.caseNo === '1400');
  const keepOne = (report.keepOne || []).find((m) => m.caseNo === '1600');
  const decide = (report.needsDecision || []).find((m) => m.caseNo === '1500');
  check('٢ قضية بخصمين اتقترح نقلها للمشترك', Boolean(toShared) && String(toShared.targetFolder) === 'قضايا الخصوم المشتركة', JSON.stringify((report.toShared || []).map((m) => m.caseNo)));
  check('٣ قضية بخصم واحد مكرّرة بنفس المحتوى: نسخة واحدة تفضل', Boolean(keepOne) && keepOne.keepOpponent === 'شركة النيل' && keepOne.removeOpponents.includes('ورثة علي'), JSON.stringify(keepOne || {}));
  check('٤ قضية بخصم واحد والنسخ مختلفة: محتاجة قرار', Boolean(decide) && decide.kind === 'needs-decision' && decide.copies.length === 2, JSON.stringify((report.needsDecision || []).map((m) => m.caseNo)));
  const diffContent = (report.needsDecision || []).find((m) => m.caseNo === '1245');
  check('٤أ النسخ اللي محتواها مختلف مش بتتاخد فيها قرار آلي', Boolean(diffContent) && diffContent.copies.some((c) => c.files.length !== diffContent.copies[0].files.length), JSON.stringify(diffContent?.copies?.map((c) => c.files.length) || []));
  check('٥ القضية المكرّرة بخصم واحد مش مقترح نقلها للمشترك', !(report.toShared || []).some((m) => m.caseNo === '1245'), '');

  // ٢ الشجرة
  const tree = await post('/api/folders/tree', { baseRoot });
  const cl = (tree.body?.clients || [])[0];
  check('٦ الشجرة رجّعت الموكل والخصوم', tree.status === 200 && (cl?.opponents || []).length === 3, `opponents=${(cl?.opponents || []).length}`);
  check('٦ القضية المشتركة ظاهرة في مجلدها المشترك', cl?.hasSharedFolder === true && (cl?.sharedCases || []).length === 1, JSON.stringify((cl?.sharedCases || []).map((c) => c.caseNo)));
  check('٧ القضية المشتركة مش في مجلد أي خصم', (cl?.opponents || []).every((o) => !(o.cases || []).some((c) => c.caseNo === '1300')), '');

  // ٣ الانحراف قبل التسجيل
  const drift1 = await post('/api/folders/drift-report', { baseRoot });
  const unregistered1 = drift1.body?.report?.unregisteredFiles || [];
  check('٨ الملف اللي اتحط بالإيد ظهر في الانحراف', unregistered1.some((u) => u.relPath.includes('محضر_جلسة_يدوي.pdf')), `unregistered=${unregistered1.length}`);

  // ٤ التسجيل
  const reg = await post('/api/folders/register-file', {
    baseRoot,
    clientName: client,
    opponent: 'شركة النيل',
    caseNo: '1245',
    relPath: path.join('دعوى_1245', '1 - مستندات وأدلة الدعوى', 'محضر_جلسة_يدوي.pdf'),
  });
  check('٩ الملف اتسجّل كمستند', reg.status === 200 && reg.body?.success === true && Boolean(reg.body?.document?.id), `status=${reg.status}`);
  check('١٠ السجل فيه رقم القضية والموكل', reg.body?.document?.case_no === '1245' && reg.body?.document?.client_name === client, JSON.stringify(reg.body?.document?.case_no));

  const drift2 = await post('/api/folders/drift-report', { baseRoot });
  const stillThere = (drift2.body?.report?.unregisteredFiles || []).some((u) => u.relPath.includes('محضر_جلسة_يدوي.pdf'));
  check('١١ الملف اختفى من الانحراف بعد التسجيل', stillThere === false, `still=${stillThere}`);

  // ٥ مسار برّه الجذر
  const outside = await post('/api/folders/register-file', {
    baseRoot,
    clientName: client,
    opponent: 'شركة النيل',
    caseNo: '1245',
    relPath: path.join('..', '..', '..', 'etc', 'passwd'),
  });
  check('١٢ مسار برّه مجلد الموكلين اترفض', outside.status === 400 && outside.body?.error === 'REGISTER_PATH_OUTSIDE_ROOT', `status=${outside.status}`);
} finally {
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(baseRoot, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'FOLDER_TREE_OK migration=yes drift=yes register=yes' : `FOLDER_TREE_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
