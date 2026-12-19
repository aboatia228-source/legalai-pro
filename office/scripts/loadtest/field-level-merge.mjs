/**
 * الدمج على مستوى الحقل (قرار محمد): جهازين عدّلوا حقلين مختلفين في نفس السجل
 * بيتطبق الاتنين، والتعارض بس لما نفس الحقل يتغيّر من الاتنين — والحقل ده وحده
 * هو اللي بيتحفظ للمراجعة، وباقي الحقول بتتطبق.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const officeRoot = path.resolve(new URL('../..', import.meta.url).pathname);
const DATA_DIR = `/tmp/fieldmerge-${Date.now()}`;
fs.mkdirSync(DATA_DIR, { recursive: true });
const iso = (t) => new Date(t).toISOString();
const baseSession = { id: 's1', caseId: 'k1', case_id: 'k1', lawyerId: 'u_a', lawyerName: 'محامي أ', lawyer_id: 'u_a', subject: 'موضوع أصلي', notes: 'ملاحظات أصلية', date: '2027-01-10', session_date: '2027-01-10', branchId: 'main', updatedAt: Date.now() - 86400000, updated_at: iso(Date.now() - 86400000), created_at: iso(Date.now() - 86400000), version: 1 };
const seed = {
  users: [
    { uid: 'u_owner', email: 'owner@office.example', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] },
    { uid: 'u_a', email: 'a@office.example', username: 'a', displayName: 'محامي أ', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
    { uid: 'u_b', email: 'b@office.example', username: 'b', displayName: 'محامي ب', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
  ],
  lawyerDevices: [{ deviceId: 'pc_local', uid: 'u_owner', role: 'general_manager', branchId: 'main', lawyerId: 'u_owner', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', isActive: true, status: 'active', pairedAt: iso(Date.now() - 86400000) }],
  clients: [{ id: 'c1', name: 'موكل', client_name: 'موكل', branchId: 'main', updatedAt: Date.now(), updated_at: iso(Date.now()), created_at: iso(Date.now()), version: 1 }],
  cases: [{ id: 'k1', caseNo: '100', case_number: '100', no: '100', clientId: 'c1', branchId: 'main', updatedAt: Date.now(), updated_at: iso(Date.now()), created_at: iso(Date.now()), version: 1 }],
  sessions: [baseSession],
  documents: [], notes: [], hearings: [], executions: [], archive: [], borrowings: [], audio_notes: [], reviewCases: [], financeTransactions: [],
  pendingApprovals: [], pendingConflicts: [], auditLog: [], meshConfig: { officeId: 'legalai_master_office', officeName: 'المكتب القانوني الرئيسي' }, officeId: 'legalai_master_office', tombstones: {}, deletedIds: {}, updated_at: iso(Date.now()),
};
fs.writeFileSync(path.join(DATA_DIR, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4781;
const BASE = `http://127.0.0.1:${PORT}`;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DATA_DIR, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: ['ignore','pipe','pipe'] });
let srvLog = '';
child.stdout.on('data', (d) => (srvLog += d));
child.stderr.on('data', (d) => (srvLog += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 120; i += 1) { try { const r = await fetch(`${BASE}/api/health`); if (r.ok) break; } catch {} await sleep(250); }
const secret = (() => { try { return fs.readFileSync(path.join(DATA_DIR, '.office_ui_secret'), 'utf8').trim(); } catch { return ''; } })();
const office = async (method, url, body) => {
  const res = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await res.json(); } catch {}
  return { status: res.status, body: j };
};
const devReq = async (method, url, deviceId, token, body) => {
  const res = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', 'x-legalai-device-id': deviceId, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await res.json(); } catch {}
  return { status: res.status, body: j };
};
const pair = async (deviceId, uid) => {
  const code = (await office('POST', '/api/access/pairing-token', { uid })).body?.pairing?.code;
  const r = await devReq('POST', '/api/access/pair-device', deviceId, '', { deviceId, code, deviceName: deviceId });
  return r.body?.deviceToken || '';
};
let failed = 0;
const check = (name, fn) => { try { const note = fn(); console.log(`PASS  ${name}${note ? ' — ' + note : ''}`); } catch (e) { failed += 1; console.log(`FAIL  ${name} — ${e.message}`); } };
const assert = (c, m) => { if (!c) throw new Error(m); };
const readStore = () => JSON.parse(fs.readFileSync(path.join(DATA_DIR, '.office_sync_db.json'), 'utf8'));
const sessionNow = () => (readStore().sessions || []).find((s) => s.id === 's1') || {};

try {
  const tokenA = await pair('dev_a', 'u_a');
  const tokenB = await pair('dev_b', 'u_a');

  // أ) جهاز أ عدّل «الموضوع» بس، ومعه أساس التعديل.
  const pushA = await devReq('POST', '/api/sync', 'dev_a', tokenA, {
    device_id: 'dev_a',
    sessions: [{ ...baseSession, subject: 'موضوع عدّله أ', __base: baseSession }],
  });
  check('١) جهاز أ غيّر «الموضوع» → بيتطبق بلا تعارض', () => {
      console.log('SRVLOG', srvLog.split('\n').filter((l) => /sync|scope|refus|role/i.test(l)).slice(-8).join(' || ').slice(0, 800));
    assert(pushA.status === 200, `status ${pushA.status}`);
    assert((pushA.body?.conflicts || 0) === 0, `فتح تعارض: ${JSON.stringify(pushA.body?.conflicts)}`);
    assert(String(sessionNow().subject) === 'موضوع عدّله أ', `المخزن: ${sessionNow().subject}`);
    return 'subject applied';
  });

  // ب) جهاز ب عدّل «الملاحظات» بس، ومعه نفس الأساس: لازم يتطبق مع موضوع أ.
  const pushB = await devReq('POST', '/api/sync', 'dev_b', tokenB, {
    device_id: 'dev_b',
    sessions: [{ ...baseSession, notes: 'ملاحظات عدّلها ب', __base: baseSession }],
  });
  check('٢) جهاز ب غيّر «الملاحظات» → يتطبق، وموضوع أ يفضل (حقلين مختلفين مش تعارض)', () => {
    assert(pushB.status === 200, `status ${pushB.status}`);
    assert((pushB.body?.conflicts || 0) === 0, `فتح تعارض: ${JSON.stringify(pushB.body?.conflicts)}`);
    const s = sessionNow();
    assert(String(s.notes) === 'ملاحظات عدّلها ب', `الملاحظات: ${s.notes}`);
    assert(String(s.subject) === 'موضوع عدّله أ', `الموضوع اتمسح: ${s.subject}`);
    return 'notes + subject both applied';
  });

  // ج) جهاز ب يحاول يغيّر نفس الحقل (الموضوع) بقيمة تانية: تعارض على الحقل ده وحده.
  const pushC = await devReq('POST', '/api/sync', 'dev_b', tokenB, {
    device_id: 'dev_b',
    sessions: [{ ...baseSession, subject: 'موضوع عدّله ب', notes: 'ملاحظات عدّلها ب', __base: baseSession }],
  });
  check('٣) نفس الحقل من الجهتين → تعارض واحد على «الموضوع» بس', () => {
    assert(pushC.status === 200, `status ${pushC.status}`);
    assert((pushC.body?.conflicts || 0) === 1, `عدد التعارضات: ${pushC.body?.conflicts}`);
    const conflicts = readStore().pendingConflicts || [];
    const cf = conflicts[conflicts.length - 1];
    assert(cf && cf.field === 'subject', `الحقل المتعارض: ${cf && cf.field}`);
    assert(cf.existingValue === 'موضوع عدّله أ' && cf.incomingValue === 'موضوع عدّله ب', `القيم: ${JSON.stringify({ e: cf.existingValue, i: cf.incomingValue })}`);
    const s = sessionNow();
    assert(String(s.subject) === 'موضوع عدّله أ', `الموضوع اتغيّر من غير قرار: ${s.subject}`);
    assert(String(s.notes) === 'ملاحظات عدّلها ب', `الملاحظات اتأثرت: ${s.notes}`);
    return 'field=subject, other fields intact';
  });

  // د) أثر التعديل لكل حقل: مين غيّر إيه وامتى ومن أي جهاز.
  check('٤) أثر لكل حقل: who/what/when/device', () => {
    const s = sessionNow();
    const audit = Array.isArray(s.fieldAudit) ? s.fieldAudit : [];
    const subject = audit.find((a) => a.field === 'subject');
    const notes = audit.find((a) => a.field === 'notes');
    assert(subject && notes, `الأثر ناقص: ${JSON.stringify(audit).slice(0, 200)}`);
    assert(subject.deviceId === 'dev_a' && notes.deviceId === 'dev_b', `الجهاز غلط: ${JSON.stringify({ s: subject.deviceId, n: notes.deviceId })}`);
    assert(Boolean(subject.at) && subject.uid, 'مفيش وقت أو مستخدم');
    return `${audit.length} entries`;
  });

  // هـ) من غير أساس: بنرجع لقاعدة السجل (تعارض كامل) — مفيش دمج حقل بحقل بالتخمين.
  const pushD = await devReq('POST', '/api/sync', 'dev_a', tokenA, {
    device_id: 'dev_a',
    sessions: [{ ...baseSession, subject: 'بدون أساس', version: 99 }],
  });
  check('٥) من غير أساس مفيش دمج حقل بحقل (قاعدة السجل)', () => {
    assert(pushD.status === 200, `status ${pushD.status}`);
    const conflicts = readStore().pendingConflicts || [];
    assert(conflicts.length >= 2, `مفيش تعارض سجل: ${conflicts.length}`);
    return 'record-level fallback';
  });
} finally {
  try { child.kill('SIGKILL'); } catch {}
}
console.log(failed === 0 ? 'FIELD_LEVEL_MERGE_OK' : `FIELD_LEVEL_MERGE_FAILED ${failed}`);
process.exit(failed === 0 ? 0 : 1);
