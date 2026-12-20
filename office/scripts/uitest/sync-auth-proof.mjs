// إثبات قفل /api/sync: مفيش قراءة ولا كتابة من غير هوية.
// 1) طلب من غير هوية = رفض مسمّى  2) توكن غلط = رفض
// 3) توكن جهاز مربوط = بيقرا ويكتب  4) واجهة المكتب نفسها = بتزامن
import { startOffice, officeSecretHeader } from './harness.mjs';

const port = 4619;
const extraUsers = [{ uid: 'u_as1', email: 'as1@x.example', username: 'as1', displayName: 'مساعد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] }];
const office = await startOffice({
  role: 'general_manager',
  port,
  devices: [],
  extraUsers,
  clients: [{ id: 'c1', clientId: 'c1', fullName: 'عميل تجريبي', name: 'عميل تجريبي', branchId: 'main', createdAt: new Date().toISOString() }],
  cases: [{ id: 'k1', caseId: 'k1', caseNumber: '100', title: 'قضية تجريبية', clientId: 'c1', branchId: 'main', status: 'active', createdAt: new Date().toISOString() }],
});

const lan = office.lanBase;

// ربط حقيقي: المكتب بيدي رمز، والتليفون بياخد بيه توكن موقّع (lai1...)
const pr = await fetch(office.base + '/api/access/pairing-token', { method: 'POST', headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) }, body: JSON.stringify({ username: 'as1', role: 'assistant_lawyer', hubUrl: lan }) });
const code = (await pr.json())?.pairing?.code;
const dr = await fetch(lan + '/api/access/pair-device', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_as1', ...officeSecretHeader(office) }, body: JSON.stringify({ deviceId: 'phone_as1', code }) });
const deviceToken = (await dr.json())?.deviceToken || '';
const device = { deviceId: 'phone_as1', token: deviceToken };
const results = [];
const rec = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name} — ${detail}`); };

async function get(base, headers = {}) {
  const r = await fetch(`${base}/api/sync`, { headers });
  let body = null; try { body = await r.json(); } catch {}
  return { status: r.status, body };
}
async function post(base, headers = {}, payload = {}) {
  const r = await fetch(`${base}/api/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(payload) });
  let body = null; try { body = await r.json(); } catch {}
  return { status: r.status, body };
}

// 1) من غير هوية من الشبكة
{
  const r = await get(lan);
  rec('1 طلب من غير هوية مرفوض', r.status === 401 && r.body?.error === 'SYNC_AUTH_REQUIRED', `HTTP ${r.status} ${r.body?.error || ''}`);
}
// 1ب) حارس، مش إثبات: معرّف جهاز معروف من غير توكن لازم يترفض. الاختبار ده
// عدّى على الكود قبل التحصين كمان (الرفض كان جاي من قاعدة جهاز المكتب نفسه)،
// فهو بيمنع التراجع، وما بيثبتش إن المسار البعيد كان مفتوح.
{
  const r = await get(lan, { 'x-legalai-device-id': device.deviceId });
  rec('1ب معرّف جهاز معروف من غير توكن مرفوض', r.status === 401, `HTTP ${r.status} ${r.body?.error || ''}`);
}
// 2) توكن غلط
{
  const r = await get(lan, { Authorization: 'Bearer WRONG-TOKEN', 'x-legalai-device-id': device.deviceId });
  rec('2 توكن غلط مرفوض', r.status === 401, `HTTP ${r.status} ${r.body?.error || ''}`);
}
// 3) توكن الجهاز المربوط
{
  const r = await get(lan, { Authorization: `Bearer ${device.token}`, 'x-legalai-device-id': device.deviceId, 'x-device-id': device.deviceId });
  const clients = r.body?.data?.clients || r.body?.clients || [];
  rec('3 توكن جهاز مربوط بيقرا', r.status === 200 && Array.isArray(clients) && clients.length > 0, `HTTP ${r.status} عملاء=${Array.isArray(clients) ? clients.length : '؟'}`);
}
// 4) واجهة المكتب (سر محلي) على نفس الجهاز
{
  const r = await get(office.base, officeSecretHeader(office));
  const clients = r.body?.data?.clients || r.body?.clients || [];
  rec('4 واجهة المكتب بتزامن', r.status === 200 && Array.isArray(clients) && clients.length > 0, `HTTP ${r.status} عملاء=${Array.isArray(clients) ? clients.length : '؟'}`);
}
// 5) كتابة من غير هوية
{
  const r = await post(lan, {}, { clients: [{ id: 'evil', fullName: 'دخيل', name: 'دخيل', branchId: 'main' }] });
  rec('5 كتابة من غير هوية مرفوضة', r.status === 401 && r.body?.error === 'SYNC_AUTH_REQUIRED', `HTTP ${r.status} ${r.body?.error || ''}`);
}
// 6) كتابة بتوكن الجهاز المربوط (التليفون لسه بيزامن)
{
  // ملاحظة مش موكّل: تعديل بيانات الموكل من التليفون مرفوض بالاسم (قاعدة المكتب)،
  // فالكتابة اللي بتختبر المسار لازم تكون حاجة المحامي مسموح يكتبها.
  const r = await post(lan, { Authorization: `Bearer ${device.token}`, 'x-legalai-device-id': device.deviceId, 'x-device-id': device.deviceId, 'x-device-type': 'mobile' }, { notes: [{ id: 'n2', text: 'ملاحظة من التليفون', branchId: 'main', updatedAt: new Date().toISOString() }] });
  rec('6 كتابة بتوكن جهاز مربوط', r.status === 200 && r.body?.success !== false, `HTTP ${r.status} ${r.body?.error || 'ok'}`);
}
// 7) التأكد إن الكتابة وصلت للمخزن (التليفون مش مكسور)
{
  const r = await get(office.base, officeSecretHeader(office));
  const notes = r.body?.data?.notes || r.body?.notes || [];
  const found = notes.some((n) => n && (n.id === 'n2' || n.noteId === 'n2'));
  rec('7 كتابة التليفون وصلت للمكتب', found, `ملاحظات=${notes.length} لقينا n2=${found}`);
}

office.child.kill('SIGKILL');
const failed = results.filter((r) => !r.ok);
console.log(`\n${failed.length === 0 ? 'SYNC_AUTH_OK' : 'SYNC_AUTH_FAILED'} ${results.length - failed.length}/${results.length}`);
process.exit(failed.length === 0 ? 0 : 1);
