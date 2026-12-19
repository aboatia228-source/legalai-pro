/**
 * مصفوفة الصلاحيات من جهاز كل دور — البنود 4 و5 من قائمة القبول:
 *   4) العملاء: إضافة وتعديل وحذف للمدير العام بس.
 *   5) القضايا: المدير العام ومدير الفرع بيعدّلوا بيانات القضية الأساسية،
 *      والمحامي يضيف جلسة أو قرار بس، وما يغيّرش البيانات الأساسية.
 *
 * كل فحص بيتعمل من توكن موقّع للدور ده (lai1) على الهب مباشرة، والنتيجة
 * بتتقارن بالرد وبالمخزن على القرص — مش بجدول صلاحيات.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

// الدفع لازم ييجي من عنوان الشبكة مش من loopback، وإلا الهب بيعتبره جهاز المكتب
// نفسه (سلطة محلية) ومش بيطبّق قواعد الأدوار.
const lanIp = Object.values(os.networkInterfaces())
  .flat()
  .find(i => i && i.family === 'IPv4' && !i.internal)?.address || '';

const clients = [
  { id: 'c_perm', name: 'موكل صلاحيات 70001', phone: '01000007001', status: 'active', branchId: 'main' },
];
const cases = [
  { id: 'k_perm', no: 'قضية صلاحيات 70002', client: 'موكل صلاحيات 70001', court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' },
];
const sessions = [
  { id: 's_perm', caseId: 'k_perm', caseNo: 'قضية صلاحيات 70002', date: '2026-12-01', court: 'محكمة أسيوط', branchId: 'main' },
];

const devices = [
  { deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', isActive: true, status: 'active' },
  { deviceId: 'ph_branch', uid: 'u_bm', role: 'branch_manager', branchId: 'main', lawyerId: 'u_bm', lawyerName: 'مدير الفرع', deviceName: 'تليفون مدير الفرع', isActive: true, status: 'active' },
  { deviceId: 'ph_lawyer', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي مساعد', deviceName: 'تليفون محامي', isActive: true, status: 'active' },
];

const extraUsers = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_bm', username: 'bm', displayName: 'مدير الفرع', role: 'branch_manager', branchId: 'main', isActive: true },
  { uid: 'u_law', username: 'law', displayName: 'محامي مساعد', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];

const channelOfRole = { general_manager: 1, branch_manager: 2, assistant_lawyer: 3 };

function mintToken(store, device) {
  const key = String(store.deviceTokenKey || '');
  const payload = {
    v: 1,
    d: device.deviceId,
    u: device.uid,
    r: device.role,
    b: device.branchId,
    c: channelOfRole[device.role],
    iat: Date.now(),
    n: crypto.randomBytes(9).toString('hex'),
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', key).update(body).digest('base64url');
  return `lai1.${body}.${sig}`;
}

const readStore = dir => JSON.parse(fs.readFileSync(dir + '/.office_sync_db.json', 'utf8'));
// السجل لازم ييجي بختم وقت أحدث، وإلا نواة الدمج بتعتبره من غير تغيير (applied:0).
const stamp = row => ({ ...row, updatedAt: new Date().toISOString(), version: Number(row?.version || 0) + 1 });

async function push(base, token, deviceId, body) {
  const res = await fetch(base + '/api/sync', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'x-legalai-device-id': deviceId,
    },
    body: JSON.stringify({ deviceId, ...body }),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};

// مخزن اختبار بمفتاح توقيع معروف، والأجهزة مربوطة بتوكنات موقّعة بيه —
// نفس شكل اللي الربط بيكتبه، بس من غير ما نلمس أي مخزن حقيقي.
const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions, devices, extraUsers });
seed.deviceTokenKey = TOKEN_KEY;
const tokens = Object.fromEntries(devices.map(d => [d.role, mintToken(seed, d)]));
seed.lawyerDevices = seed.lawyerDevices.map(d => ({ ...d, authToken: tokens[d.role] || d.authToken }));
const dir = `/tmp/permOffice-${Date.now()}`;
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4471;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const office = { child, base: lanIp ? `http://${lanIp}:${PORT}` : `http://127.0.0.1:${PORT}` };
for (let i = 0; i < 120; i++) {
  try { const r = await fetch(office.base + '/api/health'); if (r.ok) break; } catch {}
  await sleep(250);
}
try {
  const store = readStore(dir);

  // ── بند 5: المحامي يضيف جلسة (مسموح) ──
  {
    const r = await push(office.base, tokens.assistant_lawyer, 'ph_lawyer', {
      sessions: [{ id: 's_law_new', caseId: 'k_perm', caseNo: 'قضية صلاحيات 70002', date: '2026-12-20', court: 'محكمة أسيوط', branchId: 'main', addedBy: 'محامي مساعد' }],
    });
    const after = readStore(dir);
    // القاعدة الجديدة: كل تعديل من جهاز بيدخل قائمة الاعتماد قبل ما يتطبق.
    // المهم إن المحامي مش مرفوض: الطلب عدّى واتسجل، والمكتب بيخدم نسخته لحد القرار.
    const queued = (after.reviews || []).some((item) => item.id === 's_law_new' && item.status === 'open');
    const inStore = (after.sessions || []).some(s => s.id === 's_law_new');
    check('٥ المحامي: إضافة جلسة بتدخل قائمة الاعتماد', r.status === 200 && queued && !inStore, `status=${r.status} queued=${queued} in_store=${inStore} under_review=${r.json.underReview}`);
  }

  // ── بند 5: دفعة محامي فيها جلسة + نفس القضية من غير أي تغيير (لازم تعدّي) ──
  {
    const before = readStore(dir);
    const target = (before.cases || []).find(c => c.id === 'k_perm') || {};
    const r = await push(office.base, tokens.assistant_lawyer, 'ph_lawyer', {
      sessions: [{ id: 's_law_with_case', caseId: 'k_perm', caseNo: target.no, date: '2026-12-22', court: target.court, branchId: 'main' }],
      cases: [stamp({ ...target })],
    });
    const after = readStore(dir);
    const queued = (after.reviews || []).some((item) => item.id === 's_law_with_case' && item.status === 'open');
    const coreSame = String((after.cases || []).find(c => c.id === 'k_perm')?.court) === String(target.court);
    check('٥ المحامي: جلسة مع نفس القضية بلا تغيير', r.status === 200 && queued && coreSame, `status=${r.status} queued=${queued} core_same=${coreSame} rejected=${r.json.rejected}`);
  }

  // ── بند 5: المحامي يغيّر بيانات القضية الأساسية (مفروض يترفض) ──
  {
    const before = readStore(dir);
    const target = (before.cases || []).find(c => c.id === 'k_perm') || {};
    const r = await push(office.base, tokens.assistant_lawyer, 'ph_lawyer', {
      cases: [stamp({ ...target, court: 'محكمة مغتصبة', no: 'قضية مسروقة 99999' })],
    });
    const after = readStore(dir);
    const changed = (after.cases || []).find(c => c.id === 'k_perm') || {};
    const coreChanged = String(changed.court) !== String(target.court) || String(changed.no) !== String(target.no);
    const codes = (r.json.rejectedReasons || []).map(x => x && x.error).filter(Boolean);
    check('٥ المحامي: تعديل بيانات القضية الأساسية مرفوض', !coreChanged && codes.includes('CASE_CORE_OFFICE_ONLY'), `status=${r.status} court=${changed.court} no=${changed.no} codes=${codes.join(',')} persisted=${r.json.persisted}`);
  }

  // ── بند 5: مدير الفرع يعدّل بيانات القضية الأساسية (مسموح) ──
  {
    const before = readStore(dir);
    const target = (before.cases || []).find(c => c.id === 'k_perm') || {};
    const r = await push(office.base, tokens.branch_manager, 'ph_branch', {
      cases: [stamp({ ...target, court: 'محكمة المنصورة' })],
    });
    const after = readStore(dir);
    const changed = (after.cases || []).find(c => c.id === 'k_perm') || {};
    // مدير الفرع مسموح له يعدّل، بس تعديله بيدخل قائمة الاعتماد زي أي جهاز
    // (القائمة نفسها للمدير العام بس). المهم إنه مش مرفوض.
    const queued = (after.reviews || []).some((item) => item.id === 'k_perm' && item.status === 'open' && (item.candidates || []).some((c) => c.deviceId === 'ph_branch'));
    check('٥ مدير الفرع: تعديل بيانات القضية الأساسية بيدخل قائمة الاعتماد', r.status === 200 && queued, `status=${r.status} queued=${queued} court_in_store=${changed.court} rejected=${r.json.rejected}`);
  }

  // ── المرجع: المدير العام يضيف قضية وقضية قيد الاطلاع ويعدّل بيانات قضية ──
  {
    const addCase = await push(office.base, tokens.general_manager, 'pc_local', {
      cases: [stamp({ id: 'k_gm_new', no: 'قضية المدير العام 70007', client: 'موكل صلاحيات 70001', court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' })],
    });
    const afterCase = readStore(dir);
    check('مرجع المدير العام: إضافة قضية', (afterCase.cases || []).some(c => c.id === 'k_gm_new'), `status=${addCase.status}`);

    const addReview = await push(office.base, tokens.general_manager, 'pc_local', {
      reviewCases: [{ id: 'rc_gm', caseId: 'k_gm_new', caseNo: 'قضية المدير العام 70007', court: 'محكمة أسيوط', status: 'open', branchId: 'main', updatedAt: new Date().toISOString() }],
    });
    const afterReview = readStore(dir);
    check('مرجع المدير العام: إضافة قضية قيد الاطلاع', (afterReview.reviewCases || []).some(r => r.id === 'rc_gm'), `status=${addReview.status}`);

    const row = (afterReview.cases || []).find(c => c.id === 'k_gm_new') || {};
    const editCore = await push(office.base, tokens.general_manager, 'pc_local', {
      cases: [stamp({ ...row, court: 'محكمة طنطا' })],
    });
    const afterEdit = readStore(dir);
    check('مرجع المدير العام: تعديل بيانات قضية', String((afterEdit.cases || []).find(c => c.id === 'k_gm_new')?.court) === 'محكمة طنطا', `status=${editCore.status}`);
  }

  // ── بند 4: المحامي يضيف عميل (مفروض يترفض) ──
  {
    const r = await push(office.base, tokens.assistant_lawyer, 'ph_lawyer', {
      clients: [{ id: 'c_law_new', name: 'عميل من محامي 70003', phone: '01000007003', status: 'active', branchId: 'main' }],
    });
    const after = readStore(dir);
    const added = (after.clients || []).some(c => c.id === 'c_law_new');
    const codes = (r.json.rejectedReasons || []).map(x => x && x.error).filter(Boolean);
    check('٤ المحامي: إضافة عميل مرفوضة', !added && codes.includes('CLIENT_MANAGER_ONLY'), `status=${r.status} added=${added} codes=${codes.join(',')} persisted=${r.json.persisted}`);
  }

  // ── بند 4: مدير الفرع يضيف عميل (مفروض يترفض — العملاء للمدير العام بس) ──
  {
    const r = await push(office.base, tokens.branch_manager, 'ph_branch', {
      clients: [{ id: 'c_bm_new', name: 'عميل من مدير فرع 70004', phone: '01000007004', status: 'active', branchId: 'main' }],
    });
    const after = readStore(dir);
    const added = (after.clients || []).some(c => c.id === 'c_bm_new');
    const codes = (r.json.rejectedReasons || []).map(x => x && x.error).filter(Boolean);
    check('٤ مدير الفرع: إضافة عميل مرفوضة', !added && codes.includes('CLIENT_MANAGER_ONLY'), `status=${r.status} added=${added} codes=${codes.join(',')} persisted=${r.json.persisted}`);
  }

  // ── بند 4: المدير العام يضيف ويعدّل ويحذف عميل (مسموح) ──
  {
    const add = await push(office.base, tokens.general_manager, 'pc_local', {
      clients: [{ id: 'c_gm_new', name: 'عميل من المدير العام 70005', phone: '01000007005', status: 'active', branchId: 'main' }],
    });
    const afterAdd = readStore(dir);
    const added = (afterAdd.clients || []).some(c => c.id === 'c_gm_new');
    check('٤ المدير العام: إضافة عميل', added, `status=${add.status} added=${added}`);

    const row = (afterAdd.clients || []).find(c => c.id === 'c_gm_new') || {};
    const edit = await push(office.base, tokens.general_manager, 'pc_local', {
      clients: [stamp({ ...row, name: 'عميل معدّل 70006' })],
    });
    const afterEdit = readStore(dir);
    const edited = (afterEdit.clients || []).find(c => c.id === 'c_gm_new') || {};
    check('٤ المدير العام: تعديل عميل', String(edited.name) === 'عميل معدّل 70006', `status=${edit.status} name=${edited.name}`);

    const del = await push(office.base, tokens.general_manager, 'pc_local', {
      clients: [{ ...edited, isDeleted: true, deletedAt: new Date().toISOString() }],
    });
    const afterDel = readStore(dir);
    const gone = (afterDel.clients || []).find(c => c.id === 'c_gm_new') || {};
    check('٤ المدير العام: حذف عميل', Boolean(gone.isDeleted || gone.deletedAt), `status=${del.status} isDeleted=${gone.isDeleted}`);
  }
} finally {
  try { office.child.kill('SIGKILL'); } catch {}
}

console.log(failures === 0 ? 'PERMISSION_MATRIX_OK' : `PERMISSION_MATRIX_FAILURES=${failures}`);
process.exit(failures === 0 ? 0 : 1);
