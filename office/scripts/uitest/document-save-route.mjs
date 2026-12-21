/**
 * حفظ مستند الماسح في مجلد القضية على جهاز المكتب — من غير غلاف إلكترون.
 *
 * الغلاف الجديد (Tauri) ما بيعرضش IPC الحفظ، فالمستند كان بيتحفظ في قاعدة
 * البيانات بس ومجلد القضية بيفضل فاضي. المسار ده بيحفظ الملف في نفس شجرة
 * التصنيفات، وبيرفض أي حد مش المكتب أو المدير العام.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep, makeChecker } from './harness.mjs';

const devices = [
  { deviceId: 'pc_gm4', uid: 'u_gm4', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm4', lawyerName: 'المدير', deviceName: 'كمبيوتر', authToken: 'T', isActive: true, status: 'active' },
  { deviceId: 'ph_law4', uid: 'u_law4', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law4', lawyerName: 'محامي', deviceName: 'تليفون', authToken: 'T', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm4', email: 'gm4@o.example', displayName: 'المدير', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_gm4'] },
  { uid: 'u_law4', email: 'law4@o.example', displayName: 'محامي', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: ['ph_law4'] },
];
const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', extraUsers, devices, clients: [], cases: [], sessions: [] });
seed.deviceTokenKey = TOKEN_KEY;
const channelOfRole = { general_manager: 1, office: 4, assistant_lawyer: 3 };
const mint = (d) => {
  const payload = { v: 1, d: d.deviceId, u: d.uid, r: d.role, b: d.branchId, c: channelOfRole[d.role] || 3, iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_KEY).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
};
const tokens = Object.fromEntries(devices.map((d) => [d.role, mint(d)]));
seed.lawyerDevices = seed.lawyerDevices.map((d) => ({ ...d, authToken: tokens[d.role] || d.authToken }));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docsave-'));
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const caseDir = path.join(dir, 'الموكلين', 'موكل تجربة', 'خصم تجربة', 'دعوى_١٢٤٥');
// السياسة الجديدة: مجلد القضية لازم يكون مسجّل في المخزن، مش أي مجلد على القرص.
seed.cases = [{ id: 'c_doc4', caseNumber: '1245', title: 'دعوى ١٢٤٥', dir: caseDir, branchId: 'main', status: 'active', updated_at: new Date().toISOString(), updatedAt: Date.now() }];
// القضية لازم تكون في ملف المخزن نفسه اللي السيرفر بيقراه.
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4731;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: 'ignore',
});
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '';
const LAN = lanIp ? `http://${lanIp}:${PORT}` : `http://127.0.0.1:${PORT}`;
const LOCAL = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i += 1) {
  try { const r = await fetch(`${LOCAL}/api/health`); if (r.ok) break; } catch { /* لسه */ }
  await sleep(250);
}

// سر واجهة المكتب: التطبيق بيحقنه لوحده، والسكربت بيقراه من مجلد البيانات زي ما بيعمل.
let officeUiSecret = '';
// السر بيتولد أول مرة حد يسأل عن هوية المكتب، فبنلمس المسار مرة قبل ما نقراه.
try { await fetch(`${LOCAL}/api/documents/save-file`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch { /* بيولّد السر */ }
for (let i = 0; i < 40; i += 1) {
  const secretFile = path.join(dir, '.office_ui_secret');
  if (fs.existsSync(secretFile)) { officeUiSecret = fs.readFileSync(secretFile, 'utf8').trim(); break; }
  await sleep(250);
}

const { check, state } = makeChecker();

const pdfBytes = Buffer.from('%PDF-1.4\n% test document for the save route\n');
const base64 = `data:application/pdf;base64,${pdfBytes.toString('base64')}`;

try {
  const officeCall = await fetch(`${LOCAL}/api/documents/save-file`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': officeUiSecret },
    body: JSON.stringify({ id: 'doc_test_1', fileName: 'محضر.pdf', contentBase64: base64, categoryId: 'minutes', caseDir, sizeBytes: pdfBytes.length }),
  });
  const officeJson = await officeCall.json().catch(() => ({}));
  const expected = path.join(caseDir, '1 - مستندات وأدلة الدعوى', 'محاضر الجلسات والخبراء', 'doc_test_1_محضر.pdf');
  const wrote = fs.existsSync(expected);
  check('١ المكتب بيحفظ المستند في مجلد التصنيف جوه مجلد القضية', officeCall.status === 200 && officeJson.success === true && wrote,
    `status=${officeCall.status} path=${officeJson.filePath || ''}`);
  if (wrote) {
    const onDisk = fs.readFileSync(expected);
    check('٢ البايتات اللي على القرص هي نفسها', Buffer.compare(onDisk, pdfBytes) === 0, `bytes=${onDisk.length}`);
  }

  const lawyerCall = await fetch(`${LAN}/api/documents/save-file`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.assistant_lawyer}`, 'x-legalai-device-id': 'ph_law4' },
    body: JSON.stringify({ id: 'doc_test_2', fileName: 'من-المحامي.pdf', contentBase64: base64, categoryId: 'general', caseDir }),
  });
  const lawyerJson = await lawyerCall.json().catch(() => ({}));
  check('٣ المحامي مرفوض من الكتابة على قرص المكتب', lawyerCall.status === 403 && lawyerJson.error === 'DOCUMENT_SAVE_OFFICE_ONLY',
    `status=${lawyerCall.status} error=${lawyerJson.error || ''}`);
  check('٣ب ملف المحامي ما اتكتبش', !fs.existsSync(path.join(caseDir, '1 - مستندات وأدلة الدعوى', 'مستندات عامة', 'doc_test_2_من-المحامي.pdf')));
  const storeAfter = JSON.parse(fs.readFileSync(path.join(dir, '.office_sync_db.json'), 'utf8'));
  const recorded = (Array.isArray(storeAfter.documents) ? storeAfter.documents : []).find((d) => String(d.file_path || '') === expected);
  check('٤ بيانات المستند ومساره اتسجلوا في المخزن', Boolean(recorded) && recorded.document_target === 'case' && recorded.case_no === '1245' && /^[a-f0-9]{64}$/.test(String(recorded.sha256 || '')),
    `record=${recorded ? recorded.document_target + '/' + recorded.case_no : 'مفيش'}`);
} finally {
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(state.failures === 0 ? 'DOCUMENT_SAVE_ROUTE_OK office=200 lawyer=403 bytes_match=yes' : `DOCUMENT_SAVE_ROUTE_FAILED ${state.failures}`);
process.exit(state.failures === 0 ? 0 : 1);
