/**
 * شكل المجلدات: خصم واحد → مجلد الخصم. أكتر من خصم → «قضايا الخصوم المشتركة»
 * وبس. مفيش نسخة، مفيش اختصار، مفيش رابط.
 *
 * اللي بيتقاس:
 *  - قضية بخصم واحد بتتكتب في مجلد خصمها.
 *  - قضية بخصمين بتتكتب في «قضايا الخصوم المشتركة» ومش موجودة في مجلد أي خصم.
 *  - المجلد المشترك ما بيتعملش لو مفيش قضية كده.
 *  - لما يتضاف خصم تاني لقضية موجودة، مجلدها بيتنقل (مش بيتنسخ) وسطر بيتكتب
 *    في تاريخ القضية، ومسار المجلد على السجل بيتحدّث.
 *  - لما ترجع لخصم واحد، المجلد بيرجع لمجلد الخصم.
 *  - «افتح المجلد» بيمشي من السجل، ولو المجلد مش موجود بيقول كده ويعرض إعادة الإنشاء.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

const SHARED = 'قضايا الخصوم المشتركة';
const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({
  role: 'general_manager',
  clients: [{ id: 'c1', name: 'موكل الاختبار', phone: '0100', branchId: 'main' }],
  cases: [
    { id: 'k1', no: '1245', client: 'موكل الاختبار', opponents: [{ name: 'شركة النيل' }], court: 'أسيوط', version: 1 },
    { id: 'k2', no: '1300', client: 'موكل الاختبار', opponents: [{ name: 'محمد فتحي' }, { name: 'ورثة علي' }], court: 'أسيوط', version: 1 },
  ],
  sessions: [],
});
seed.deviceTokenKey = TOKEN_KEY;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shape-'));
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4791;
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
const readStore = () => JSON.parse(fs.readFileSync(path.join(dir, '.office_sync_db.json'), 'utf8'));
const root = path.join(officeRoot, 'workspace_storage', 'الموكلين', 'موكل الاختبار');
const ensure = (opponents, caseNo) => post('/api/ensure-client-case-folder', {
  clients: [{ name: 'موكل الاختبار' }],
  opponents: opponents.map((name) => ({ name })),
  caseNo,
  caseSub: 'تعويض',
  caseCourt: 'محكمة أسيوط',
});

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};

try {
  // ١) قضية بخصم واحد
  const single = await ensure(['شركة النيل'], '1245');
  check('١ القضية بخصم واحد اتعملت في مجلد الخصم', fs.existsSync(path.join(root, 'شركة النيل', 'دعوى_1245')), `status=${single.status}`);
  check('٢ المجلد المشترك ما اتعملش من غير داعي', !fs.existsSync(path.join(root, SHARED)), '');

  // ٢) قضية بخصمين
  const shared = await ensure(['محمد فتحي', 'ورثة علي'], '1300');
  check('٣ القضية بخصمين في «قضايا الخصوم المشتركة»', fs.existsSync(path.join(root, SHARED, 'دعوى_1300')), `status=${shared.status}`);
  check('٤ مش موجودة في مجلد الخصم الأول', !fs.existsSync(path.join(root, 'محمد فتحي', 'دعوى_1300')), '');
  check('٥ مش موجودة في مجلد الخصم التاني', !fs.existsSync(path.join(root, 'ورثة علي', 'دعوى_1300')), '');
  const oppDir1 = path.join(root, 'محمد فتحي');
  const oppEntries = fs.existsSync(oppDir1) ? fs.readdirSync(oppDir1) : [];
  check('٦ مفيش مجلد خصم ولا اختصار للقضية المشتركة', oppEntries.length === 0, JSON.stringify(oppEntries));

  // ٣) القضية اللي كان لها خصم واحد واتضاف لها تاني → بتتنقل
  const beforeHistory = (readStore().cases || []).find((c) => c.id === 'k1')?.history?.length || 0;
  const moved = await ensure(['شركة النيل', 'حسن عبد الرحيم'], '1245');
  check('٧ القضية اتنقلت للمجلد المشترك', fs.existsSync(path.join(root, SHARED, 'دعوى_1245')), `status=${moved.status}`);
  check('٨ مفيش نسخة سايبة في مجلد الخصم', !fs.existsSync(path.join(root, 'شركة النيل', 'دعوى_1245')), '');
  const rowAfter = (readStore().cases || []).find((c) => c.id === 'k1');
  check('٩ مسار المجلد على السجل بقى في المشترك', String(rowAfter?.folder_path || '').includes(SHARED) && rowAfter?.folder_kind === 'shared', String(rowAfter?.folder_path || ''));
  const history = Array.isArray(rowAfter?.history) ? rowAfter.history : [];
  check('١٠ سطر في تاريخ القضية بيقول ليه اتنقلت', history.length > beforeHistory && /انتقل إلى/.test(String(history[history.length - 1]?.note || '')), JSON.stringify(history[history.length - 1] || {}));

  // ٤) رجوع لخصم واحد → بيرجع لمجلد الخصم
  await ensure(['حسن عبد الرحيم'], '1245');
  check('١١ رجعت لمجلد الخصم لما فضل خصم واحد', fs.existsSync(path.join(root, 'حسن عبد الرحيم', 'دعوى_1245')), '');
  check('١٢ ما فضلتش في المشترك', !fs.existsSync(path.join(root, SHARED, 'دعوى_1245')), '');

  // ٥) «افتح المجلد» من السجل
  const openShared = await post('/api/cases/folder', { caseId: 'k2' });
  check('١٣ قضية مشتركة بتفتح مجلدها من السجل', openShared.body?.exists === true && String(openShared.body?.folderPath || '').includes(SHARED), String(openShared.body?.folderPath || ''));
  const openSingle = await post('/api/cases/folder', { caseId: 'k1' });
  check('١٤ قضية بخصم واحد بتفتح مجلد خصمها', openSingle.body?.exists === true && String(openSingle.body?.folderPath || '').includes('حسن عبد الرحيم'), String(openSingle.body?.folderPath || ''));

  // ٦) مجلد متمسوح → بيقول مش موجود ويعرض إعادة الإنشاء
  fs.rmSync(path.join(root, 'حسن عبد الرحيم', 'دعوى_1245'), { recursive: true, force: true });
  const missing = await post('/api/cases/folder', { caseId: 'k1' });
  check('١٥ المجلد المتمسوح بيتقال إنه مش موجود', missing.body?.exists === false && missing.body?.canRecreate === true, JSON.stringify(missing.body).slice(0, 120));
  const recreated = await post('/api/cases/folder', { caseId: 'k1', recreate: true });
  check('١٦ إعادة الإنشاء بتعمل المجلد تاني', recreated.body?.exists === true && fs.existsSync(path.join(root, 'حسن عبد الرحيم', 'دعوى_1245')), JSON.stringify(recreated.body).slice(0, 120));
} finally {
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(path.join(officeRoot, 'workspace_storage', 'الموكلين', 'موكل الاختبار'), { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'CASE_SHAPE_OK single=opponent-folder shared=shared-folder move=yes path=stored' : `CASE_SHAPE_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
