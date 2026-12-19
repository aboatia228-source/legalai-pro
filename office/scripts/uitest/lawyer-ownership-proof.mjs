/**
 * صلاحيات المحامي بعد كلامه الساعة 10:43:
 *   بيكتب جلسات وقرارات، ويعدّل اللي هو كتبه بس (باللي المكتب سجّله عن كاتبه)،
 *   وما بيحذفش حاجة خالص، وبيانات الموكلين والقضية الأساسية مقفولة عليه.
 * كل الطلبات بتوكن جهاز موقّع من عنوان شبكة، مش من عنوان الجهاز نفسه.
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

const clients = [{ id: 'c_own', name: 'موكل المحامي', phone: '01000009001', status: 'active', branchId: 'main' }];
const cases = [{ id: 'k_own', no: 'قضية صلاحيات 90002', client: 'موكل المحامي', court: 'محكمة أسيوط', status: 'متداولة', branchId: 'main' }];
const sessions = [
  { id: 's_office', caseId: 'k_own', caseNo: 'قضية صلاحيات 90002', client: 'موكل المحامي', court: 'محكمة أسيوط', date: '2026-12-10', action: 'تأجيل', decision: 'تأجيل للمرافعة', branchId: 'main', created_by: 'المدير العام', created_by_uid: 'u_gm', updatedAt: Date.now() - 86400000 },
  { id: 's_law1', caseId: 'k_own', caseNo: 'قضية صلاحيات 90002', client: 'موكل المحامي', court: 'محكمة أسيوط', date: '2026-12-12', action: 'مرافعة', decision: 'حجز للحكم', branchId: 'main', created_by: 'محامي مساعد', created_by_uid: 'u_law', updatedAt: Date.now() - 3600000 },
];
const reviewCases = [
  { id: 'rc_own', caseId: 'k_own', caseNo: 'قضية صلاحيات 90002', client: 'موكل المحامي', clientName: 'موكل المحامي', court: 'محكمة أسيوط', status: 'open', branchId: 'main', requiredAction: 'مراجعة', decision: 'قيد الاطلاع', created_by: 'محامي مساعد', created_by_uid: 'u_law' },
];

const devices = [
  { deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', isActive: true, status: 'active' },
  { deviceId: 'ph_lawyer', uid: 'u_law', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law', lawyerName: 'محامي مساعد', deviceName: 'تليفون محامي', isActive: true, status: 'active' },
  { deviceId: 'ph_lawyer2', uid: 'u_law2', role: 'assistant_lawyer', branchId: 'main', lawyerId: 'u_law2', lawyerName: 'محامي تاني', deviceName: 'تليفون محامي تاني', isActive: true, status: 'active' },
];
const extraUsers = [
  { uid: 'u_gm', username: 'gm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', isActive: true },
  { uid: 'u_law', username: 'law', displayName: 'محامي مساعد', role: 'assistant_lawyer', branchId: 'main', isActive: true },
  { uid: 'u_law2', username: 'law2', displayName: 'محامي تاني', role: 'assistant_lawyer', branchId: 'main', isActive: true },
];
const branches = [{ id: 'main', name: 'المكتب الرئيسي' }];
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
const seed = makeSeed({ role: 'general_manager', clients, cases, sessions, devices, extraUsers, branches });
seed.deviceTokenKey = TOKEN_KEY;
seed.reviewCases = reviewCases;
const tokens = Object.fromEntries(devices.map(d => [d.deviceId, mintToken(seed, d)]));
seed.lawyerDevices = seed.lawyerDevices.map(d => ({ ...d, authToken: tokens[d.deviceId] || d.authToken }));

const dir = `/tmp/lawOwn-${Date.now()}`;
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4483;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const lanBase = lanIp ? `http://${lanIp}:${PORT}` : `http://127.0.0.1:${PORT}`;
const loopBase = `http://127.0.0.1:${PORT}`;
let serverLog = '';
child.stdout.on('data', d => (serverLog += d));
child.stderr.on('data', d => (serverLog += d));
for (let i = 0; i < 120; i++) {
  try { const r = await fetch(loopBase + '/api/health'); if (r.ok) break; } catch {}
  await sleep(250);
}

const push = async (deviceId, token, body) => {
  const res = await fetch(lanBase + '/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-legalai-device-id': deviceId },
    body: JSON.stringify({ deviceId, ...body }),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
};

try {
  // ١ المحامي يضيف جلسة جديدة → بتتقبل، والخادم بيسجّل كاتبها من التوكن
  {
    const r = await push('ph_lawyer', tokens.ph_lawyer, {
      sessions: [{ id: 's_new_by_law', caseId: 'k_own', caseNo: 'قضية صلاحيات 90002', client: 'موكل المحامي', court: 'محكمة أسيوط', date: '2026-12-28', action: 'مرافعة', decision: 'حجز للحكم', branchId: 'main', updatedAt: new Date().toISOString() }],
    });
    const after = readStore(dir);
    const row = (after.sessions || []).find(x => x.id === 's_new_by_law');
    // القاعدة الجديدة: إضافة المحامي بتوصل المكتب وبتدخل قائمة الاعتماد.
    const item = (after.reviews || []).find((x) => x.id === 's_new_by_law' && x.status === 'open');
    const candidate = (item?.candidates || []).find((c) => c.deviceId === 'ph_lawyer');
    check('١ المحامي: إضافة جلسة بتوصل المكتب وتدخل قائمة الاعتماد باسمه',
      r.status === 200 && Boolean(item) && Boolean(candidate) && !row,
      `status=${r.status} queued=${Boolean(item)} candidate=${Boolean(candidate)} in_store=${Boolean(row)}`);
  }

  // ٢ المحامي يعدّل قراره هو → مقبول
  {
    const r = await push('ph_lawyer', tokens.ph_lawyer, {
      sessions: [{ ...sessions[1], decision: 'حجز للحكم — تأجل لجلسة ٢٨', updatedAt: new Date().toISOString() }],
    });
    const after = readStore(dir);
    const row = (after.sessions || []).find(x => x.id === 's_law1');
    const item = (after.reviews || []).find((x) => x.id === 's_law1' && x.status === 'open');
    const mine = (item?.candidates || []).some((c) => c.deviceId === 'ph_lawyer');
    check('٢ المحامي: تعديل قراره هو بيتسجل في قائمة الاعتماد ومش بيترفض',
      r.status === 200 && Boolean(item) && mine && !String(row?.decision || '').includes('٢٨'),
      `status=${r.status} queued=${Boolean(item)} mine=${mine} decision_in_store=${row?.decision}`);
  }

  // ٣ محامي تاني يعدّل قرار الأول → مرفوض بالاسم والسجل ما اتغيّرش
  {
    const before = (readStore(dir).sessions || []).find(x => x.id === 's_law1')?.decision;
    const r = await push('ph_lawyer2', tokens.ph_lawyer2, {
      sessions: [{ ...sessions[1], decision: 'قرار مكتوب من محامي تاني', updatedAt: new Date().toISOString() }],
    });
    const after = (readStore(dir).sessions || []).find(x => x.id === 's_law1')?.decision;
    const codes = (r.json.rejectedReasons || []).map(x => `${x.collection}:${x.error}`).join(',');
    check('٣ محامي تاني: تعديل جلسة غيره مرفوض SESSION_OWNER_ONLY', codes.includes('SESSION_OWNER_ONLY') && after === before,
      `status=${r.status} codes=${codes || '(none)'} before=${before} after=${after}`);
  }

  // ٤ المحامي يعدّل جلسة كتبها المكتب → مرفوض
  {
    const r = await push('ph_lawyer', tokens.ph_lawyer, {
      sessions: [{ ...sessions[0], decision: 'قرار من المحامي على جلسة المكتب', updatedAt: new Date().toISOString() }],
    });
    const row = (readStore(dir).sessions || []).find(x => x.id === 's_office');
    const codes = (r.json.rejectedReasons || []).map(x => `${x.collection}:${x.error}`).join(',');
    check('٤ المحامي: تعديل جلسة المكتب مرفوض', codes.includes('SESSION_OWNER_ONLY') && String(row?.decision) === 'تأجيل للمرافعة',
      `status=${r.status} codes=${codes || '(none)'} decision=${row?.decision}`);
  }

  // ٥ المحامي يحذف جلسته هو → مرفوض، والسجل باقي
  {
    const r = await push('ph_lawyer', tokens.ph_lawyer, { deletedIds: { s_law1: new Date().toISOString() } });
    const row = (readStore(dir).sessions || []).find(x => x.id === 's_law1');
    check('٥ المحامي: حذف مرفوض DELETE_REQUIRES_MANAGER', r.status === 403 && r.json.error === 'DELETE_REQUIRES_MANAGER' && Boolean(row) && row.isDeleted !== true,
      `status=${r.status} error=${r.json.error || ''} row_still_there=${Boolean(row)} isDeleted=${row?.isDeleted}`);
  }

  // ٦ المحامي يحذف بتعليم الصف محذوف → مرفوض كذلك
  {
    const r = await push('ph_lawyer', tokens.ph_lawyer, { sessions: [{ ...sessions[1], decision: 'حجز للحكم — تأجل لجلسة ٢٨', isDeleted: true, updatedAt: new Date().toISOString() }] });
    const row = (readStore(dir).sessions || []).find(x => x.id === 's_law1');
    const codes = (r.json.rejectedReasons || []).map(x => `${x.collection}:${x.error}`).join(',');
    const refusedDelete = codes.includes('DELETE_REQUIRES_MANAGER') || (r.status === 403 && r.json.error === 'DELETE_REQUIRES_MANAGER');
    check('٦ المحامي: تعليم الصف محذوف مرفوض', refusedDelete && row?.isDeleted !== true,
      `status=${r.status} codes=${codes || '(none)'} isDeleted=${row?.isDeleted}`);
  }

  // ٧ المحامي يعدّل بيانات موكل → مرفوض
  {
    const r = await push('ph_lawyer', tokens.ph_lawyer, { clients: [{ ...clients[0], name: 'اسم غيّره المحامي' }] });
    const row = (readStore(dir).clients || []).find(x => x.id === 'c_own');
    const codes = (r.json.rejectedReasons || []).map(x => `${x.collection}:${x.error}`).join(',');
    check('٧ المحامي: تعديل بيانات موكل مرفوض CLIENT_MANAGER_ONLY', codes.includes('CLIENT_MANAGER_ONLY') && row?.name === 'موكل المحامي',
      `status=${r.status} codes=${codes || '(none)'} name=${row?.name}`);
  }

  // ٨ المحامي يضيف موكل جديد → مرفوض
  {
    const r = await push('ph_lawyer', tokens.ph_lawyer, { clients: [{ id: 'c_from_lawyer', name: 'موكل جديد من المحامي', phone: '01000009999', status: 'active', branchId: 'main' }] });
    const row = (readStore(dir).clients || []).find(x => x.id === 'c_from_lawyer');
    const codes = (r.json.rejectedReasons || []).map(x => `${x.collection}:${x.error}`).join(',');
    check('٨ المحامي: إضافة موكل مرفوضة CLIENT_MANAGER_ONLY', !row && codes.includes('CLIENT_MANAGER_ONLY'),
      `status=${r.status} codes=${codes || '(none)'} stored=${Boolean(row)}`);
  }

  // ٩ المحامي يعدّل قراره في قيد الاطلاع → مقبول، ومحامي تاني → مرفوض
  {
    const own = await push('ph_lawyer', tokens.ph_lawyer, { reviewCases: [{ ...reviewCases[0], decision: 'تم الاطلاع — رأي المحامي', updatedAt: new Date().toISOString() }] });
    const afterOwn = (readStore(dir).reviewCases || []).find(x => x.id === 'rc_own')?.decision;
    const ownQueued = (readStore(dir).reviews || []).some((x) => x.id === 'rc_own' && x.status === 'open' && (x.candidates || []).some((c) => c.deviceId === 'ph_lawyer'));
    const other = await push('ph_lawyer2', tokens.ph_lawyer2, { reviewCases: [{ ...reviewCases[0], decision: 'رأي محامي تاني', updatedAt: new Date().toISOString() }] });
    const afterOther = (readStore(dir).reviewCases || []).find(x => x.id === 'rc_own')?.decision;
    const codes = (other.json.rejectedReasons || []).map(x => `${x.collection}:${x.error}`).join(',');
    check('٩ المحامي: قراره في قيد الاطلاع بيتسجل في القائمة، وتعديل غيره مرفوض',
      ownQueued && codes.includes('SESSION_OWNER_ONLY') && afterOther === afterOwn,
      `own_status=${own.status} own_decision=${afterOwn} other_status=${other.status} other_codes=${codes || '(none)'} after_other=${afterOther}`);
  }

  // ١٠ نسخة قديمة من جلسة الغير: مش تعديل. المهم إن السجل مايتغيّرش؛
  // من غير أساس التعديل (__base) المكتب مش قادر يفرّق بينها وبين محاولة تعديل،
  // فبيرفضها بالاسم. مع الأساس بقت تتساب من غير رفض (قاعدة ٢٧).
  {
    const before = (readStore(dir).sessions || []).find(x => x.id === 's_law1')?.decision;
    const r = await push('ph_lawyer2', tokens.ph_lawyer2, { sessions: [sessions[0], sessions[1]] });
    const after = (readStore(dir).sessions || []).find(x => x.id === 's_law1')?.decision;
    const codes = (r.json.rejectedReasons || []).map(x => `${x.collection}:${x.error}`).join(',');
    check('١٠ نسخة قديمة من جلسة الغير ما بتغيّرش السجل', after === before,
      `status=${r.status} codes=${codes || '(none)'} before=${before} after=${after}`);
  }
} finally {
  child.kill('SIGKILL');
  const refusedLines = serverLog.split('\n').filter(l => l.includes('role rule')).slice(-4);
  if (refusedLines.length) console.log('--- سطور الرفض في اللوج ---\n' + refusedLines.join('\n'));
  console.log(failures === 0 ? 'LAWYER_OWNERSHIP_OK' : `LAWYER_OWNERSHIP_FAILED count=${failures}`);
  process.exit(failures === 0 ? 0 : 1);
}
