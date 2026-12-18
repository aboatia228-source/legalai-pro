// الشاشة الفاضية والمخزن مليان: واجهة المكتب كانت بتاخد نطاق جهاز قديم مسجّل
// باسمها، فبترجع صفر سجلات. السر المحلي بقى يغلب معرّف الجهاز.
import { startOffice, officeSecretHeader } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';

const clients = Array.from({ length: 53 }, (_, i) => ({ id: `c${i}`, clientId: `c${i}`, fullName: `موكل ${i}`, name: `موكل ${i}`, branchId: 'main', status: 'active', createdAt: new Date().toISOString() }));
const cases = Array.from({ length: 24 }, (_, i) => ({ id: `k${i}`, caseId: `k${i}`, caseNumber: `2024/${i}`, title: `قضية ${i}`, clientId: `c${i}`, branchId: 'main', status: 'active', createdAt: new Date().toISOString() }));
const extraUsers = [{ uid: 'u_as', email: 'as@x.example', username: 'as', displayName: 'مساعد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }];
// صف جهاز قديم باسم جهاز المكتب، بدور مساعد — ده اللي كان بيخلي الشاشة فاضية
const devices = [{ deviceId: 'dev_99b766681fcd4447', uid: 'u_as', role: 'assistant_lawyer', deviceType: 'desktop' }];

const office = await startOffice({ role: 'general_manager', port: 4691, clients, cases, extraUsers, devices });
const results = [];
const check = (n, ok, d) => { results.push({ n, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${n} — ${d}`); };

try {
  // 1) واجهة المكتب: سر محلي + معرّف الجهاز القديم → لازم تشوف المكتب كله
  const r1 = await fetch(office.base + '/api/sync', { headers: { ...officeSecretHeader(office), 'x-legalai-device-id': 'dev_99b766681fcd4447' } });
  const b1 = await r1.json().catch(() => ({}));
  const n1 = (b1?.clients || []).length;
  check('واجهة المكتب بالسر + معرّف جهاز قديم: بتشوف كل السجلات', r1.status === 200 && n1 === 53, `HTTP ${r1.status} عملاء=${n1}`);

  // 2) نفس الطلب من غير السر: جهاز مجهول → مرفوض
  const r2 = await fetch(office.base + '/api/sync', { headers: { 'x-legalai-device-id': 'dev_99b766681fcd4447' } });
  const b2 = await r2.json().catch(() => ({}));
  check('من غير السر: مرفوض بالاسم', r2.status === 401, `HTTP ${r2.status} ${b2.error || ''}`);

  // 3) تليفون مربوط بتوكنه: نطاقه هو، مش نطاق المكتب
  const pr = await fetch(office.base + '/api/access/pairing-token', { method: 'POST', headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) }, body: JSON.stringify({ username: 'as', role: 'assistant_lawyer', hubUrl: office.lanBase }) });
  const code = (await pr.json())?.pairing?.code;
  const dr = await fetch(office.lanBase + '/api/access/pair-device', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_as1', ...officeSecretHeader(office) }, body: JSON.stringify({ deviceId: 'phone_as1', code }) });
  const token = (await dr.json())?.deviceToken || '';
  const r3 = await fetch(office.lanBase + '/api/sync', { headers: { 'x-legalai-device-id': 'phone_as1', authorization: `Bearer ${token}` } });
  const b3 = await r3.json().catch(() => ({}));
  const n3 = (b3?.clients || []).length;
  check('التليفون المربوط: بيقرا بهويته هو (توكنه الموقّع)', r3.status === 200 && Boolean(token), `HTTP ${r3.status} عملاء=${n3} توكن=${token ? 'موقّع' : 'مفيش'}`);

  // 4) وسطر القراءة في اللوج بيقول مين طلب
  const log = office.log();
  const readLines = (log.match(/\[sync\] read \{[^}]*\}/g) || []).slice(-4);
  console.log('سطور القراءة:\n' + readLines.join('\n'));
  check('اللوج بيسجّل مصدر كل قراءة', readLines.some((l) => l.includes('"source":"office"')) && readLines.some((l) => l.includes('"source":"device"') && l.includes('"role":"assistant_lawyer"')), `${readLines.length} سطر`);
} finally { try { office.child.kill('SIGKILL'); } catch {} }

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${failed ? 'READ_IDENTITY_FAILED' : 'READ_IDENTITY_OK'} ${results.length - failed}/${results.length}`);
process.exit(failed ? 1 : 0);
