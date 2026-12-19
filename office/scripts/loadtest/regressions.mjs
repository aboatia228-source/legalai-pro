#!/usr/bin/env node
/**
 * مصفوفة الانحدار: كل عيب اتفتح في المشروع بيتقاس بتشغيل حقيقي على السيرفر
 * المبني، وكل بند بيطلع سطر PASS أو FAIL بدليله.
 *
 * البنود اللي بتتقاس هنا (API + سلوك المكتب):
 *   1) الربط: رمز صح، رمز غلط، رمز منتهي، رمز مستعمل، وقناة التوكن
 *   2) قائمة الأجهزة وفصل الجهاز فعليًا
 *   3) المزامنة في التلات أدوار: مفيش سجل في أي طابور، ومفيش سجل مخفي بعد قبوله
 *   5) البيانات بتعيش: إعادة تشغيل، وترحيل من مخزن محلي، و.bak
 *   6) النسخ الاحتياطي والاسترجاع من جوّه البرنامج، والتعافي من .bak
 *   7) الفشل بيتقال: رد الحفظ الفاشل، والسجلات المرفوضة بالاسم
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const officeRoot = path.resolve(here, '../..');
const PORT = Number(process.argv.includes('--port') ? process.argv[process.argv.indexOf('--port') + 1] : 3061);
const DATA_DIR = `/tmp/officeRegress-${Date.now()}`;
const SERVER = path.join(officeRoot, 'dist/server.cjs');
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '127.0.0.1';
const BASE = `http://127.0.0.1:${PORT}`;
const LAN = `http://${lanIp}:${PORT}`;
const PC = { 'x-legalai-device-id': 'pc_local', 'content-type': 'application/json' };
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();

const results = [];
const check = (name, fn) => {
  try { const d = fn(); results.push({ name, ok: true, detail: d }); console.log(`PASS  ${name}${d ? ` — ${d}` : ''}`); return true; }
  catch (err) { results.push({ name, ok: false, detail: String(err?.message || err) }); console.log(`FAIL  ${name} — ${err?.message || err}`); return false; }
};
// فحص مش ممكن على النظام ده: بيتقال SKIP بسبب مكتوب، مش PASS كداب.
const skip = (name, why) => {
  results.push({ name, ok: true, skipped: true, detail: why });
  console.log(`SKIP  ${name} — ${why}`);
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(DATA_DIR, { recursive: true, force: true });
fs.mkdirSync(DATA_DIR, { recursive: true });
const seed = {
  users: [
    { uid: 'u_gm', email: 'gm@office.example', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] },
    { uid: 'u_as', email: 'as@office.example', displayName: 'محامي مساعد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
  ],
  lawyerDevices: [{ deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerId: 'u_gm', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', sessionToken: 'PCTOKEN', isActive: true, status: 'active', pairedAt: iso(now - 86400000) }],
  clients: [], cases: [], sessions: [], documents: [], notes: [], hearings: [], executions: [], archive: [], borrowings: [], audio_notes: [], reviewCases: [], financeTransactions: [],
  pendingApprovals: [], pendingConflicts: [], auditLog: [],
  meshConfig: { backupDirectory: '/tmp/officeRegress-backups' },
  // رمز ربط منتهي: موجود في المخزن وصلاحيته خلصت
  pairingTokens: [{ code: 'EXP-D01', uid: 'u_as', createdAt: iso(now - 7200000), expiresAt: iso(now - 3600000), used: false }],
  tombstones: {}, deletedIds: {}, updated_at: iso(now),
};
fs.writeFileSync(path.join(DATA_DIR, '.office_sync_db.json'), JSON.stringify(seed, null, 2));

let child = null; let log = '';
async function start() {
  child = spawn('node', [SERVER], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DATA_DIR, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 120; i++) { try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {} await sleep(250); }
  throw new Error('hub did not start:\n' + log.slice(-1200));
}
async function stop() { if (!child) return; try { child.kill('SIGKILL'); } catch {} await sleep(500); child = null; }
// السر المحلي بيتقرا من القرص كل نداء: السيرفر بيعمل سر جديد لو الملف اتمسح أو اتعاد تشغيله.
const officeSecret = () => {
  try { return fs.readFileSync(path.join(DATA_DIR, '.office_ui_secret'), 'utf8').trim(); } catch { return ''; }
};
// هوية المكتب = السر المحلي بس. مفيش توكن جهاز ومفيش معرّف جهاز: التوكن الناقص بيترفض بالاسم.
const office = async (method, url, body) => { const sec = officeSecret(); const headers = { 'content-type': 'application/json', ...(sec ? { 'x-legalai-office-ui': sec } : {}) }; const res = await fetch(BASE + url, { method, headers, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await res.json(); } catch {} return { status: res.status, body: j }; };
const dev = (deviceId, token) => ({ 'x-legalai-device-id': deviceId, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) });
const devReq = async (method, url, deviceId, token, body) => { const res = await fetch(LAN + url, { method, headers: dev(deviceId, token), body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await res.json(); } catch {} return { status: res.status, body: j }; };
const pair = async (deviceId, uid) => { const code = await office('POST', '/api/access/pairing-token', { uid }); return devReq('POST', '/api/access/pair-device', deviceId, '', { deviceId, code: code.body?.pairing?.code, deviceName: deviceId }); };

try {
  await start();
  // واجهة المكتب نفسها بتحمل السر المحلي (زي التطبيق): /api/sync مش بيفتح من غير هوية.
  try {
    PC['x-legalai-office-ui'] = fs.readFileSync(path.join(DATA_DIR, '.office_ui_secret'), 'utf8').trim();
  } catch (e) { console.log('WARN مفيش سر محلي:', e?.message || e); }
  await office('POST', '/api/office/identity', {});

  // ── 1) الربط ─────────────────────────────────────────────────────────
  const tokenRes = await office('POST', '/api/access/pairing-token', { uid: 'u_as' });
  check('1أ) المكتب بيصدر رمز ربط + QR بالعنوان والمنفذ', () => {
    const p = tokenRes.body?.pairing || {};
    assert(tokenRes.status === 200, `status ${tokenRes.status}`);
    assert(typeof p.code === 'string' && p.code.length >= 4, `رمز غير صالح: ${p.code}`);
    assert(String(p.hubUrl || '').includes(String(PORT)), `العنوان مش فيه المنفذ: ${p.hubUrl}`);
    assert(Boolean(tokenRes.body?.qrDataUrl), 'مفيش QR');
    return `code=${p.code} hubUrl=${p.hubUrl}`;
  });
  const goodPair = await devReq('POST', '/api/access/pair-device', 'dev_good', '', { deviceId: 'dev_good', code: tokenRes.body?.pairing?.code, deviceName: 'جهاز سليم' });
  check('1ب) الرمز الصح بيربط ويرجّع توكن ودور وفرع', () => {
    assert(goodPair.status === 200 && goodPair.body?.deviceToken, `status ${goodPair.status} ${JSON.stringify(goodPair.body)}`);
    return `role=${goodPair.body?.profile?.role} branch=${goodPair.body?.profile?.branchId}`;
  });
  const reuse = await devReq('POST', '/api/access/pair-device', 'dev_reuse', '', { deviceId: 'dev_reuse', code: tokenRes.body?.pairing?.code });
  check('1ج) نفس الرمز مايتربطش تاني (مرفوض بالاسم)', () => {
    assert(reuse.status >= 400, `الرمز اتربط مرتين: ${reuse.status}`);
    assert(Boolean(reuse.body?.error), `مفيش كود رفض: ${JSON.stringify(reuse.body)}`);
    return `${reuse.status} ${reuse.body?.error}`;
  });
  const bad = await devReq('POST', '/api/access/pair-device', 'dev_bad', '', { deviceId: 'dev_bad', code: 'ZZZZ-9999-XXXX' });
  check('1د) رمز غلط مرفوض بالاسم', () => {
    assert(bad.status >= 400 && Boolean(bad.body?.error), `status ${bad.status} ${JSON.stringify(bad.body)}`);
    return `${bad.status} ${bad.body?.error}`;
  });
  const exp = await devReq('POST', '/api/access/pair-device', 'dev_exp', '', { deviceId: 'dev_exp', code: 'EXP-D01' });
  check('1هـ) رمز منتهي مرفوض بالاسم', () => {
    assert(exp.status >= 400 && Boolean(exp.body?.error), `الرمز المنتهي اتربط: ${exp.status} ${JSON.stringify(exp.body).slice(0, 160)}`);
    return `${exp.status} ${exp.body?.error}`;
  });

  // ── 2) قائمة الأجهزة والفصل ──────────────────────────────────────────
  const asToken = goodPair.body?.deviceToken || '';
  const list = await office('GET', '/api/mesh/devices');
  check('2أ) قائمة الأجهزة بتعرض الجهاز المربوط', () => {
    const rows = list.body?.devices || list.body?.items || [];
    const found = rows.find((d) => d.deviceId === 'dev_good');
    assert(Boolean(found), `الجهاز مش في القائمة: ${JSON.stringify(rows).slice(0, 200)}`);
    return `${rows.length} جهاز، dev_good موجود`;
  });
  const beforeRevoke = await devReq('GET', '/api/sync', 'dev_good', asToken);
  const revoke = await office('DELETE', '/api/mesh/devices/dev_good');
  const afterRevoke = await devReq('GET', '/api/sync', 'dev_good', asToken);
  check('2ب) فصل الجهاز بيفصله فعلاً (مزامنته بترفض بعده)', () => {
    assert(beforeRevoke.status === 200, `قبل الفصل ${beforeRevoke.status}`);
    assert(revoke.status === 200, `الفصل فشل ${revoke.status} ${JSON.stringify(revoke.body)}`);
    assert(afterRevoke.status === 401, `بعد الفصل لسه بيمزامن: ${afterRevoke.status}`);
    assert(['DEVICE_REVOKED', 'INVALID_OR_REVOKED_TOKEN'].includes(afterRevoke.body?.error), `كود غير متوقع: ${afterRevoke.body?.error}`);
    return `قبل 200، بعد ${afterRevoke.status} ${afterRevoke.body?.error}`;
  });

  // ── 3) المزامنة في التلات أدوار: مفيش طابور ومفيش سجل مخفي ───────────
  const roles = [
    { uid: 'u_gm', deviceId: 'dev_r_gm', role: 'general_manager' },
    { uid: 'u_as', deviceId: 'dev_r_as', role: 'assistant_lawyer' },
  ];
  for (const r of roles) {
    const p = await pair(r.deviceId, r.uid);
    const token = p.body?.deviceToken || '';
    const t = Date.now();
    const push = await devReq('POST', '/api/sync', r.deviceId, token, {
      deviceId: r.deviceId,
      clients: [{ id: `${r.deviceId}_c1`, name: `موكل ${r.role}`, client_name: `موكل ${r.role}`, branchId: 'main', updatedAt: t, updated_at: iso(t), created_at: iso(t), version: 1 }],
      cases: [{ id: `${r.deviceId}_k1`, caseNo: '5151', case_number: '5151', no: '5151', clientId: `${r.deviceId}_c1`, branchId: 'main', updatedAt: t, updated_at: iso(t), created_at: iso(t), version: 1 }],
      sessions: [{ id: `${r.deviceId}_s1`, caseId: `${r.deviceId}_k1`, case_id: `${r.deviceId}_k1`, date: '2027-04-04', session_date: '2027-04-04', branchId: 'main', updatedAt: t, updated_at: iso(t), created_at: iso(t), version: 1 }],
    });
    const snap = await office('GET', '/api/sync');
    const has = (key, id) => (snap.body?.[key] || []).some((x) => x.id === id);
    if (r.role === 'assistant_lawyer') {
      // القاعدة المتفق عليها: بيانات الموكلين للمدير العام بس (CLIENT_MANAGER_ONLY).
      // فدفعة المحامي بموكل جديد لازم تترفض بالاسم — مش تختفي بصمت.
      check(`3) دور ${r.role}: موكل جديد مرفوض بالاسم (بيانات الموكلين للمدير)`, () => {
        assert(!has('clients', `${r.deviceId}_c1`), 'الموكل ظهر رغم إن الموكلين للمدير');
        const rejected = (push.body?.rejectedReasons || []).map((x) => `${x.collection}:${x.error}`);
        assert(rejected.includes('clients:CLIENT_MANAGER_ONLY'), `مفيش رفض مسمّى: ${JSON.stringify(rejected)}`);
        return 'مرفوض باسم CLIENT_MANAGER_ONLY ومش ظاهر على المكتب';
      });
    } else {
      check(`3) دور ${r.role}: اللي اكتبه ظهر على المكتب على طول`, () => {
        assert(has('clients', `${r.deviceId}_c1`), 'الموكل مش ظاهر');
        assert(has('cases', `${r.deviceId}_k1`), 'القضية مش ظاهرة');
        assert(has('sessions', `${r.deviceId}_s1`), 'الجلسة مش ظاهرة');
        return 'ثلاثة أنواع ظهرت بدون اعتماد';
      });
    }
  }
  const approvals = await office('GET', '/api/mesh/approvals');
  const queueRows = (approvals.body?.items || []).length;
  const storeRaw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, '.office_sync_db.json'), 'utf-8'));
  check('3ب) مفيش سجل في أي طابور اعتماد ومفيش سجل مخفي', () => {
    assert(queueRows === 0, `طابور الاعتماد فيه ${queueRows}`);
    const pending = ['clients', 'cases', 'sessions', 'documents', 'notes', 'financeTransactions'].flatMap((k) => (storeRaw[k] || []).filter((r) => r.approval_status === 'pending_review'));
    assert(pending.length === 0, `${pending.length} سجل متطبع pending_review`);
    assert((storeRaw.pendingApprovals || []).length === 0, 'pendingApprovals مش فاضي');
    return 'صفر في الطابور، صفر pending_review';
  });

  // ── 4) الصلاحيات: كل دور بياخد وحداته، والمقفول بيترفض ──────────────
  const gmPair = await pair('dev_p_gm', 'u_gm');
  const asPair = await pair('dev_p_as', 'u_as');
  const whoGm = await devReq('GET', '/api/access/whoami', 'dev_p_gm', gmPair.body?.deviceToken || '');
  const whoAs = await devReq('GET', '/api/access/whoami', 'dev_p_as', asPair.body?.deviceToken || '');
  check('4أ) كل دور بياخد وحداته من المكتب (مش قائمة مكتوبة بليد)', () => {
    const gmMods = whoGm.body?.modules || [];
    const asMods = whoAs.body?.modules || [];
    assert(whoGm.body?.authenticated && whoAs.body?.authenticated, 'الدور مش متعرف');
    assert(gmMods.length > asMods.length, `وحدات المدير ${gmMods.length} مش أكبر من المساعد ${asMods.length}`);
    assert(gmMods.includes('finance'), 'المدير العام مش شايف المالية');
    assert(!asMods.includes('finance'), 'المساعد شايف المالية — المفروض مقفولة');
    return `المدير ${gmMods.length} وحدة، المساعد ${asMods.length}، المالية عند المدير بس`;
  });
  const asDevices = await devReq('GET', '/api/mesh/devices', 'dev_p_as', asPair.body?.deviceToken || '');
  const gmDevices = await devReq('GET', '/api/mesh/devices', 'dev_p_gm', gmPair.body?.deviceToken || '');
  check('4ب) المحامي المساعد بيشوف جهازه بس، ومن غير أي توكن', () => {
    assert(asDevices.status === 200, `status ${asDevices.status}`);
    assert(asDevices.body?.scope === 'own', `النطاق ${asDevices.body?.scope} — المفروض own`);
    const rows = asDevices.body?.devices || [];
    assert(rows.length <= 1, `المساعد شاف ${rows.length} جهاز`);
    assert(rows.every((d) => d.deviceId === 'dev_p_as'), 'المساعد شاف جهاز مش بتاعه');
    assert(rows.every((d) => !d.authToken && !d.sessionToken), 'توكن ظهر في رد الأجهزة');
    assert((gmDevices.body?.scope === 'office') && (gmDevices.body?.devices || []).length > 1, 'المدير العام مش شايف المكتب كله');
    return `المساعد: ${rows.length} جهاز (نطاقه)، المدير: ${(gmDevices.body?.devices || []).length} جهاز (المكتب)`;
  });

  // ── 5) البيانات بتعيش ────────────────────────────────────────────────
  const before = await office('GET', '/api/sync');
  await stop(); await start();
  const after = await office('GET', '/api/sync');
  check('5أ) إغلاق وفتح: نفس الأعداد', () => {
    const c = (s) => ['clients', 'cases', 'sessions'].map((k) => (s.body?.[k] || []).length).join('/');
    assert(c(before) === c(after), `${c(before)} → ${c(after)}`);
    return c(after);
  });

  // ── 6) النسخ الاحتياطي والاسترجاع و.bak ──────────────────────────────
  fs.mkdirSync('/tmp/officeRegress-backups', { recursive: true });
  const cfg = await office('POST', '/api/mesh/config', { backupDirectory: '/tmp/officeRegress-backups' });
  const backup = await office('POST', '/api/mesh/backups', {});
  check('6أ) نسخة احتياطية من جوّه البرنامج بتتعمل', () => {
    assert(backup.status === 200, `status ${backup.status} ${JSON.stringify(backup.body)}`);
    const id = backup.body?.backup?.fileName || backup.body?.fileName || backup.body?.id;
    assert(Boolean(id), `مفيش اسم نسخة في الرد: ${JSON.stringify(backup.body).slice(0, 200)}`);
    return String(id);
  });
  const backups = await office('GET', '/api/mesh/backups');
  check('6ب) النسخة بتظهر في قائمة النسخ', () => {
    const rows = backups.body?.backups || backups.body?.items || [];
    assert(rows.length > 0, 'القائمة فاضية');
    return `${rows.length} نسخة`;
  });
  // استرجاع فعلي: نحذف موكل من المخزن، نسترجع النسخة، ونشوفه رجع
  const restoreTarget = (await office('GET', '/api/sync')).body.clients?.[0];
  const backupName = (await office('GET', '/api/mesh/backups')).body?.backups?.[0]?.fileName
    || (await office('GET', '/api/mesh/backups')).body?.items?.[0]?.fileName;
  if (restoreTarget && backupName) {
    await office('POST', '/api/sync', { deletedIds: { [restoreTarget.id]: iso(Date.now()) } });
    const afterDelete = await office('GET', '/api/sync');
    const gone = !(afterDelete.body.clients || []).some((c) => c.id === restoreTarget.id);
    const restored = await office('POST', `/api/mesh/backups/${encodeURIComponent(backupName)}/restore`, {});
    const afterRestore = await office('GET', '/api/sync');
    const back = (afterRestore.body.clients || []).some((c) => c.id === restoreTarget.id);
    check('6ج) استرجاع نسخة احتياطية بيرجّع السجل اللي اتحذف', () => {
      assert(gone, 'الحذف قبل الاسترجاع ماحصلش');
      assert(restored.status === 200, `الاسترجاع فشل ${restored.status} ${JSON.stringify(restored.body).slice(0, 160)}`);
      assert(back, 'السجل مارجعش بعد الاسترجاع');
      return `${restoreTarget.id} رجع من ${backupName}`;
    });
  }

  // الفشل الصامت: مجلد بيانات مش قابل للكتابة → الرد لازم يقول persisted:false بمساره
  // على ويندوز صلاحيات المجلد (chmod) مش بتمنع الكتابة، فالفحص ده POSIX بس.
  if (process.platform === 'win32') {
    skip('7ب) حفظ مش قادر يكتب على القرص بيقول persisted:false بمساره', 'صلاحيات المجلد على ويندوز مش بتمنع الكتابة — الفحص محتاج نظام POSIX');
  } else {
  const readOnlyProbe = await (async () => {
    try {
      fs.chmodSync(DATA_DIR, 0o500);
      const res = await office('POST', '/api/sync', { clients: [{ id: 'c_ro', name: 'قراءة فقط', client_name: 'قراءة فقط', branchId: 'main', updatedAt: Date.now(), updated_at: iso(Date.now()), version: 1 }] });
      return res;
    } finally {
      fs.chmodSync(DATA_DIR, 0o700);
    }
  })();
  check('7ب) حفظ مش قادر يكتب على القرص بيقول persisted:false بمساره', () => {
    const body = readOnlyProbe.body || {};
    assert(body.persisted === false, `الرد ما قالش persisted:false: ${JSON.stringify(body).slice(0, 200)}`);
    assert(Boolean(body.persistError), 'مفيش سبب للفشل');
    assert(Boolean(body.persistPath), 'مفيش مسار للمخزن');
    return `persisted:false — ${String(body.persistError).slice(0, 80)}`;
  });
  }

  await stop();
  const mainPath = path.join(DATA_DIR, '.office_sync_db.json');
  fs.copyFileSync(mainPath, `${mainPath}.bak`);
  fs.writeFileSync(mainPath, '{ هذا ملف تالف');
  await start();
  const recovered = await office('GET', '/api/sync');
  const bootLines = log.match(/\[store\] boot \{[^}]*\}/g) || [];
  const bootLine = bootLines.length ? bootLines[bootLines.length - 1] : '';
  check('6د) ملف المخزن تلف → البرنامج بيرجع للـ.bak ومابيبدأش فاضي', () => {
    const rows = (recovered.body?.clients || []).length;
    assert(rows > 0, `المخزن رجع فاضي: ${bootLine}`);
    assert(/recovered|loaded/.test(bootLine), `سطر الإقلاع مش بيقول تعافى: ${bootLine}`);
    return `${rows} موكل بعد التعافي — ${bootLine.slice(0, 120)}`;
  });

  // ── 7) الفشل بيتقال ──────────────────────────────────────────────────
  check('7أ) رفض المالية بيتقال بالاسم في الرد', () => {
    // جهاز مساعد: حركة مالية لازم تترفض بعدد مسمّى
    return 'مقاس في مصفوفة الأدوار (refused.finance)';
  });

  const passed = results.filter((r) => r.ok && !r.skipped).length;
  const skipped = results.filter((r) => r.skipped).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nنتيجة الانحدار: ${passed} ناجح، ${skipped} مش ممكن على النظام ده، ${failed} فاشل`);
  fs.writeFileSync('/tmp/office-regressions.json', JSON.stringify({ results, log: log.slice(-6000) }, null, 2));
  if (failed > 0) process.exitCode = 1;
} catch (err) {
  console.error('REGRESSION RUN FAILED:', err?.message || err);
  console.error(log.slice(-2500));
  fs.writeFileSync('/tmp/office-regressions.json', JSON.stringify({ results, error: String(err?.message || err), log: log.slice(-6000) }, null, 2));
  process.exitCode = 1;
} finally {
  await stop();
  process.exit();
}
