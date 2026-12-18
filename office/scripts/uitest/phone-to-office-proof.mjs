// إثبات مسار التليفون → المكتب للعمليتين اللي المستخدم قال عليهم:
// (١) جلسة اتضافت على التليفون، (٢) موكل اتحذف على التليفون.
import { startOffice, officeSecretHeader } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';

const now = new Date().toISOString();
const clients = [{ id: 'c_del', clientId: 'c_del', fullName: 'موكل هيتمسح', name: 'موكل هيتمسح', branchId: 'main', status: 'active', createdAt: now, updatedAt: now }];
const cases = [{ id: 'k1', caseId: 'k1', caseNumber: '2024/1', title: 'قضية للجلسة', clientId: 'c_del', branchId: 'main', status: 'active', createdAt: now, updatedAt: now }];
const extraUsers = [{ uid: 'u_as', email: 'as@x.example', username: 'as', displayName: 'مساعد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }];
const office = await startOffice({ role: 'general_manager', port: 4701, clients, cases, extraUsers });
const results = [];
const check = (n, ok, d) => { results.push({ n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n} — ${d}`); };

try {
  // ربط تليفون المساعد بتوكن موقّع
  const pr = await fetch(office.base + '/api/access/pairing-token', { method: 'POST', headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) }, body: JSON.stringify({ username: 'as', role: 'assistant_lawyer', hubUrl: office.lanBase }) });
  const code = (await pr.json())?.pairing?.code;
  const dr = await fetch(office.lanBase + '/api/access/pair-device', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_as1', ...officeSecretHeader(office) }, body: JSON.stringify({ deviceId: 'phone_as1', code }) });
  const token = (await dr.json())?.deviceToken || '';
  const H = { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_as1', 'x-device-id': 'phone_as1', authorization: `Bearer ${token}` };

  // (١) جلسة جديدة من التليفون
  const session = { id: 's_new', sessionId: 's_new', caseId: 'k1', date: '2026-12-22', court: 'أسيوط', branchId: 'main', createdAt: now, updatedAt: now };
  const r1 = await fetch(office.lanBase + '/api/sync', { method: 'POST', headers: H, body: JSON.stringify({ deviceId: 'phone_as1', data: { sessions: [session] } }) });
  const b1 = await r1.json().catch(() => ({}));
  check('جلسة من التليفون وصلت', r1.status === 200 && (b1.applied || 0) >= 1, `HTTP ${r1.status} applied=${b1.applied} rejected=${b1.rejected} error=${b1.error || ''}`);
  const snap1 = await (await fetch(office.base + '/api/sync', { headers: officeSecretHeader(office) })).json().catch(() => ({}));
  const hasSession = (snap1.sessions || []).some((s) => s.id === 's_new');
  check('الجلسة موجودة في مخزن المكتب', hasSession, `جلسات=${(snap1.sessions || []).length}`);

  // (٢) حذف موكل من التليفون
  const r2 = await fetch(office.lanBase + '/api/sync', { method: 'POST', headers: H, body: JSON.stringify({ deviceId: 'phone_as1', data: { deletedIds: { c_del: now } } }) });
  const b2 = await r2.json().catch(() => ({}));
  check('حذف موكل من التليفون', r2.status === 200, `HTTP ${r2.status} error=${b2.error || ''} مرفوض=${JSON.stringify(b2.rejectedDeletions || [])}`);
  const snap2 = await (await fetch(office.base + '/api/sync', { headers: officeSecretHeader(office) })).json().catch(() => ({}));
  const stillThere = (snap2.clients || []).some((c) => c.id === 'c_del');
  console.log(`     الموكل بعد الحذف: ${stillThere ? 'لسه موجود في المكتب' : 'اتمسح من المكتب'}`);

  console.log('\nسطور المكتب:');
  console.log((office.log().match(/\[sync\][^\n]*/g) || []).slice(-4).join('\n'));
} finally { try { office.child.kill('SIGKILL'); } catch {} }

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${failed ? 'PHONE_TO_OFFICE_FAILED' : 'PHONE_TO_OFFICE_OK'} ${results.length - failed}/${results.length}`);
