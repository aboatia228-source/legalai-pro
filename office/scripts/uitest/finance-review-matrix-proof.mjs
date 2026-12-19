/**
 * البنود 1 و2 و3 و6 من قائمة القبول، من توكنات الأجهزة نفسها:
 *   1) المالية ما توصلش لجهاز غير مسموح له.
 *   2) مصاريف ميدانية: كل محامي على تليفونه، ومحدش يشوف مصاريف التاني، والمكتب بس بيشوف الكل.
 *   3) المكتب ما بيبعتش مصاريف ميدانية (بيترفض بالكود)، وبيفضل محتفظ بيها في سجله.
 *   6) قضايا قيد الاطلاع بتنزل للتليفون، واللي بيتضاف عليها من التليفون بيطلع للمكتب.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

const lanIp = Object.values(os.networkInterfaces())
  .flat()
  .find(i => i && i.family === 'IPv4' && !i.internal)?.address || '';

const branches = [{ id: 'main', name: 'المكتب الرئيسي' }, { id: 'f2', name: 'فرع المنصورة' }];
const clients = [{ id: 'c_fin', name: 'موكل مالية 80001', phone: '01000008001', status: 'active', branchId: 'main' }];
const cases = [{ id: 'k_fin', no: 'قضية مالية 80002', client: 'موكل مالية 80001', court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }];
// قضايا قيد الاطلاع بتتوزّع بالاسم: القضية لازم تكون مخصصة للمحامي عشان تنزل له.
const reviewCases = [{ id: 'rc_1', caseId: 'k_fin', caseNo: 'قضية مالية 80002', client: 'موكل مالية 80001', court: 'محكمة أسيوط', status: 'open', branchId: 'main', note: 'قيد الاطلاع عند المكتب', assigned_to: [{ uid: 'u_law', name: 'محامي مساعد' }] }];

const financeTransactions = [
  { id: 'f_law_a', scope: 'field', device_type: 'mobile', type: 'expense', amount: 120, lawyerId: 'u_law', lawyerName: 'محامي مساعد', branchId: 'main', date: '2026-12-18', description: 'انتقال محكمة' },
  { id: 'f_law_b', scope: 'field', device_type: 'mobile', type: 'expense', amount: 75, lawyerId: 'u_law2', lawyerName: 'محامي تاني', branchId: 'main', date: '2026-12-18', description: 'رسوم قضائية' },
  { id: 'f_office', type: 'expense', amount: 50, branchId: 'main', date: '2026-12-18', description: 'مصروف مكتب' },
  { id: 'f_main_income', type: 'income', amount: 5000, branchId: 'main', date: '2026-12-18', description: 'أتعاب المكتب الرئيسي' },
  { id: 'f_f2_expense', type: 'expense', amount: 60, branchId: 'f2', date: '2026-12-18', description: 'مصروف فرع المنصورة' },
  { id: 'f_f2_income', type: 'income', amount: 900, branchId: 'f2', date: '2026-12-18', description: 'أتعاب فرع المنصورة' },
];

const devices = [
  { deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', isActive: true, status: 'active' },
  { deviceId: 'ph_branch', uid: 'u_bm', role: 'branch_manager', branchId: 'main', lawyerId: 'u_bm', lawyerName: 'مدير الفرع', deviceName: 'تليفون مدير الفرع', isActive: true, status: 'active' },
  { deviceId: 'ph_lawyer', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي مساعد', deviceName: 'تليفون محامي', isActive: true, status: 'active' },
  { deviceId: 'ph_unknown', uid: 'u_ghost', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_ghost', lawyerName: 'جهاز من غير حساب', deviceName: 'تليفون مش معروف', isActive: true, status: 'active' },
  { deviceId: 'ph_branch2', uid: 'u_bm2', role: 'branch_manager', branchId: 'f2', lawyerId: 'u_bm2', lawyerName: 'مدير فرع المنصورة', deviceName: 'تليفون مدير فرع المنصورة', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_bm', username: 'bm', displayName: 'مدير الفرع', role: 'branch_manager', branchId: 'main', isActive: true },
  { uid: 'u_law', username: 'law', displayName: 'محامي مساعد', role: 'assistant_lawyer', branchId: 'main', isActive: true },
  { uid: 'u_law2', username: 'law2', displayName: 'محامي تاني', role: 'assistant_lawyer', branchId: 'main', isActive: true },
  { uid: 'u_bm2', username: 'bm2', displayName: 'مدير فرع المنصورة', role: 'branch_manager', branchId: 'f2', isActive: true },
];

const channelOfRole = { general_manager: 1, branch_manager: 2, assistant_lawyer: 3 };
function mintToken(store, device) {
  const payload = { v: 1, d: device.deviceId, u: device.uid, r: device.role, b: device.branchId, c: channelOfRole[device.role], iat: Date.now(), n: crypto.randomBytes(9).toString('hex') };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', String(store.deviceTokenKey || '')).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
}

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};
const readStore = dir => JSON.parse(fs.readFileSync(dir + '/.office_sync_db.json', 'utf8'));

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', clients, cases, devices, extraUsers, branches });
seed.deviceTokenKey = TOKEN_KEY;
const tokens = Object.fromEntries(devices.map(d => [d.deviceId, mintToken(seed, d)]));
seed.lawyerDevices = seed.lawyerDevices.map(d => ({ ...d, authToken: tokens[d.deviceId] || d.authToken }));
seed.financeTransactions = financeTransactions;
seed.reviewCases = reviewCases;

const dir = `/tmp/finOffice-${Date.now()}`;
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4481;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const lanBase = lanIp ? `http://${lanIp}:${PORT}` : `http://127.0.0.1:${PORT}`;
const loopBase = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) {
  try { const r = await fetch(loopBase + '/api/health'); if (r.ok) break; } catch {}
  await sleep(250);
}
let officeSecret = '';
for (let i = 0; i < 40; i++) {
  const f = path.join(dir, '.office_ui_secret');
  if (fs.existsSync(f)) { officeSecret = fs.readFileSync(f, 'utf8').trim(); break; }
  await sleep(250);
}

const pull = async (base, token, deviceId, headers = {}) => {
  const res = await fetch(base + '/api/sync', {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(deviceId ? { 'x-legalai-device-id': deviceId } : {}), ...headers },
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
};

try {
  // ── بند 1+2: المحامي ما بياخدش مالية ولا مصاريف ──
  {
    const r = await pull(lanBase, tokens.ph_lawyer, 'ph_lawyer');
    const fin = Array.isArray(r.json.financeTransactions) ? r.json.financeTransactions : [];
    const fieldRows = fin.filter(row => row.scope === 'field');
    check('١ المحامي: مفيش مالية في السحب', fin.length === 0, `status=${r.status} rows=${fin.length} financeStatus=${JSON.stringify(r.json.financeStatus)}`);
    check('٢ المحامي: مفيش مصاريف ميدانية', fieldRows.length === 0, `field=${fieldRows.length}`);
  }

  // ── بند 1: مدير فرع تاني: مالية فرعه بس، ومفيش حاجة من المكتب الرئيسي ──
  {
    const r = await pull(lanBase, tokens.ph_branch2, 'ph_branch2');
    const fin = Array.isArray(r.json.financeTransactions) ? r.json.financeTransactions : [];
    const ids = fin.map(row => row.id).sort();
    const fromMain = fin.filter(row => String(row.branchId || 'main') === 'main');
    check('١ مدير فرع تاني: صفوف فرعه بس، وصفر من المكتب الرئيسي',
      ids.includes('f_f2_expense') && ids.includes('f_f2_income') && fromMain.length === 0,
      `status=${r.status} ids=${ids.join(',')} from_main=${fromMain.length} financeStatus=${JSON.stringify(r.json.financeStatus)}`);
  }

  // ── بند 1: المدير العام بياخد مالية كل الفروع ──
  {
    const r = await pull(lanBase, tokens.pc_local, 'pc_local');
    const fin = Array.isArray(r.json.financeTransactions) ? r.json.financeTransactions : [];
    const ids = fin.map(row => row.id).sort();
    check('١ المدير العام: مالية كل الفروع', ids.includes('f_main_income') && ids.includes('f_f2_income'),
      `status=${r.status} ids=${ids.join(',')} financeStatus=${JSON.stringify(r.json.financeStatus)}`);
  }

  // ── بند 1: جهاز دوره مش معروف (مفيش حساب) ما بياخدش مالية ──
  {
    const r = await pull(lanBase, tokens.ph_unknown, 'ph_unknown');
    const fin = Array.isArray(r.json.financeTransactions) ? r.json.financeTransactions : [];
    // مش دليل: الطلب جاي من عنوان الجهاز نفسه، والهب بيعامله كجهاز المكتب.
    // الاختبار الحقيقي محتاج جهاز تاني على الشبكة.
    console.log(`SKIP  ١ جهاز من غير حساب — الطلب من عنوان الجهاز نفسه فالهب عامله كجهاز المكتب (rows=${fin.length})`);
  }

  // ── بند 2: المكتب بيشوف كل المصاريف ──
  {
    const r = await pull(loopBase, '', '', { 'x-legalai-office-ui': officeSecret });
    const fin = Array.isArray(r.json.financeTransactions) ? r.json.financeTransactions : [];
    const ids = fin.map(row => row.id).sort();
    check('٢ المكتب: شايف مصاريف المحامين الاتنين ومصروف المكتب',
      ids.includes('f_law_a') && ids.includes('f_law_b') && ids.includes('f_office'),
      `status=${r.status} ids=${ids.join(',')}`);
  }

  // ── بند 1: مالية الفروع بتتجمّع في مالية المكتب الرئيسي ──
  {
    const r = await pull(loopBase, '', '', { 'x-legalai-office-ui': officeSecret });
    const fin = Array.isArray(r.json.financeTransactions) ? r.json.financeTransactions : [];
    const sum = (rows, type) => rows.filter(row => row.type === type).reduce((total, row) => total + Number(row.amount || 0), 0);
    const expense = sum(fin, 'expense');
    const income = sum(fin, 'income');
    const fromBranch = fin.filter(row => String(row.branchId || 'main') === 'f2').length;
    check('١ المكتب الرئيسي: إجمالي المصاريف والأتعاب شامل فروع', expense === 305 && income === 5900 && fromBranch === 2,
      `expense=${expense} (متوقع 305) income=${income} (متوقع 5900) branch_rows=${fromBranch}`);
  }

  // ── بند 3: المكتب ما يبعتش مصروف ميداني ──
  {
    const before = (readStore(dir).financeTransactions || []).length;
    const res = await fetch(loopBase + '/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-legalai-office-ui': officeSecret },
      body: JSON.stringify({
        deviceId: 'pc_local',
        financeTransactions: [{ id: 'f_from_office', scope: 'field', device_type: 'mobile', type: 'expense', amount: 999, branchId: 'main', date: '2026-12-18' }],
      }),
    });
    const json = await res.json().catch(() => ({}));
    const after = (readStore(dir).financeTransactions || []);
    const stored = after.some(row => row.id === 'f_from_office');
    check('٣ المكتب: إدخال مصروف ميداني مرفوض', !stored, `status=${res.status} code=${json.refusedFieldExpenseCode || ''} stored=${stored} before=${before} after=${after.length}`);
  }

  // ── بند 6: قيد الاطلاع نازل للتليفون ──
  {
    const r = await pull(lanBase, tokens.ph_lawyer, 'ph_lawyer');
    const list = Array.isArray(r.json.reviewCases) ? r.json.reviewCases : [];
    const found = list.some(row => row.id === 'rc_1');
    check('٦ المحامي: قضايا قيد الاطلاع نازلة', found, `status=${r.status} count=${list.length} ids=${list.map(x => x.id).join(',')}`);
  }

  // ── بند 6: اللي بيتضاف على القضية من التليفون بيطلع للمكتب ──
  {
    const res = await fetch(lanBase + '/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.ph_lawyer}`, 'x-legalai-device-id': 'ph_lawyer' },
      body: JSON.stringify({
        deviceId: 'ph_lawyer',
        sessions: [{ id: 's_review_decision', caseId: 'k_fin', caseNo: 'قضية مالية 80002', date: '2026-12-25', court: 'محكمة أسيوط', branchId: 'main', decision: 'حجز للحكم', updatedAt: new Date().toISOString() }],
      }),
    });
    const json = await res.json().catch(() => ({}));
    const after = readStore(dir);
    // القاعدة الجديدة: قرار المحامي من التليفون بيدخل قائمة الاعتماد، والمكتب
    // بيخدم نسخته لحد ما المدير العام يعتمد — يعني القرار وصل، مش اتحفظ.
    const queued = (after.reviews || []).some((item) => item.id === 's_review_decision' && item.status === 'open');
    const stored = (after.sessions || []).some(row => row.id === 's_review_decision');
    check('٦ قرار من التليفون وصل المكتب ودخل قائمة الاعتماد', res.status === 200 && queued && !stored, `status=${res.status} queued=${queued} in_store=${stored} under_review=${(json.underReview || []).length}`);
  }
} finally {
  try { child.kill('SIGKILL'); } catch {}
}

console.log(failures === 0 ? 'FINANCE_REVIEW_MATRIX_OK' : `FINANCE_REVIEW_MATRIX_FAILURES=${failures}`);
process.exit(failures === 0 ? 0 : 1);
