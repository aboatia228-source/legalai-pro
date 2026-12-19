/**
 * مجلد القضية بيتكتب مرة واحدة، في مجلد الخصم الأساسي.
 *
 * قبل كده كان بيلف على كل خصم ويكتب نسخة كاملة لكل واحد، فقضية بخصمين كان
 * ليها نسختين من نفس المستندات. الاختصار للخصم التاني ملف صغير، مش نسخة.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
seed.deviceTokenKey = TOKEN_KEY;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onetree-'));
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4751;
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

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};

const clientsBasePath = path.join(dir, 'الموكلين');
const clientName = 'موكل الاختبار';
const caseNo = '1245';

try {
  const res = await fetch(`${LOCAL}/api/ensure-client-case-folder`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      clientsBasePath,
      clientName,
      clients: [{ name: clientName }],
      opponentName: 'شركة النيل',
      opponents: [{ name: 'شركة النيل' }, { name: 'محمد فتحي' }],
      caseNo,
      caseSub: 'تعويض',
      caseCourt: 'محكمة أسيوط',
    }),
  });
  const body = await res.json().catch(() => ({}));
  check('١ الطلب نجح', res.status === 200 && body.success === true, `status=${res.status}`);

  // المسار اللي بيتكتب على أي نظام: workspace_storage جوه مجلد البرنامج.
  const root = path.join(officeRoot, 'workspace_storage', 'الموكلين');
  const primaryDir = path.join(root, clientName, 'شركة النيل', `دعوى_${caseNo}`);
  const secondOppDir = path.join(root, clientName, 'محمد فتحي');
  const secondCaseDir = path.join(secondOppDir, `دعوى_${caseNo}`);

  check('٢ مجلد القضية موجود في مجلد الخصم الأساسي', fs.existsSync(primaryDir), primaryDir);
  check('٣ المجلدات الفرعية اتكتبت', fs.existsSync(path.join(primaryDir, '1 - مستندات وأدلة الدعوى')), 'sub 1');
  check('٤ مفيش نسخة تانية من القضية في مجلد الخصم التاني', !fs.existsSync(secondCaseDir), `second=${secondCaseDir}`);
  check('٥ مجلد الخصم التاني مش فاضي (الاختصار مكانه)', fs.existsSync(secondOppDir), `second_opp_exists=${fs.existsSync(secondOppDir)}`);

  // تنظيف الشجرة اللي اتكتبت في مجلد البرنامج
  try { fs.rmSync(path.join(root, clientName), { recursive: true, force: true }); } catch { /* ignore */ }
} finally {
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'ONE_CASE_TREE_OK primary=yes duplicate=no' : `ONE_CASE_TREE_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
