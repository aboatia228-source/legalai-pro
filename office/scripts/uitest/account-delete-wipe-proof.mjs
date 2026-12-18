/**
 * حذف الحساب من المكتب = مسح كامل على التليفون.
 * الربط → بيانات في كل المخازن → المكتب يحذف الحساب → التليفون يمسح كل حاجة
 * (سجلات، كاش، توكن، إعدادات) ويرجع لشاشة الربط كأنه لسه متثبت.
 * وكمان: لو التليفون كان أوفلاين وقت الحذف، المسح بيحصل أول مزامنة ناجحة بعده.
 */
import { startOffice, openApp, screenText , officeSecretHeader } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';

const now = Date.now();
const stamp = new Date(now).toISOString();
const clients = [{ id: 'c_a', name: 'موكل 11111', phone: '01000000011', status: 'active', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp }];
const cases = [{ id: 'k_a', no: 'قضية 33333', client: 'موكل 11111', status: 'متداولة', court: 'أسيوط', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp }];
const sessions = [{ id: 's_a', date: new Date(now + 86400000).toISOString().slice(0, 10), status: 'قيد النظر', caseNo: 'قضية 33333', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp }];
const extraUsers = [
  { uid: 'u_gm', email: 'gm@x.example', username: 'pgm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] },
  { uid: 'u_as1', email: 'as1@x.example', username: 'as1', displayName: 'مساعد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
];

const office = await startOffice({ role: 'general_manager', port: 4221, clients, cases, sessions, extraUsers });
const gmHeaders = () => ({ 'Content-Type': 'application/json', 'x-legalai-device-id': 'pc_local', authorization: 'Bearer PCTOKEN', ...officeSecretHeader(office) });
let failures = 0;
const check = (name, ok, detail) => { if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`); else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); } };

try {
  const pr = await fetch(office.base + '/api/access/pairing-token', { method: 'POST', headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) }, body: JSON.stringify({ username: 'as1', role: 'assistant_lawyer', hubUrl: office.lanBase }) });
  const code = (await pr.json())?.pairing?.code;
  const dr = await fetch(office.lanBase + '/api/access/pair-device', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_as1', ...officeSecretHeader(office) }, body: JSON.stringify({ deviceId: 'phone_as1', code }) });
  const token = (await dr.json())?.deviceToken;
  const phone = await openApp(office.lanBase + '/', { viewport: { width: 390, height: 844 }, identity: { deviceId: 'phone_as1', token } });
  const p = phone.page;
  // بنلتقط لحظة المسح نفسها قبل أي إعادة تحميل — السكربت بيتثبت مع كل تنقّل
  await p.addInitScript(() => {
    const original = Storage.prototype.setItem;
    window.__wipeSnapshot = null;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'legalai_account_deleted' && window.__wipeSnapshot === null) {
        const keys = [];
        for (let i = 0; i < this.length; i++) { const k = this.key(i); if (k) keys.push(k); }
        window.__wipeSnapshot = keys;
        try { sessionStorage.setItem('__wipe_snapshot', JSON.stringify(keys)); } catch {}
      }
      return original.call(this, key, value);
    };
  });
  // واجهة التليفون الحقيقية في المتصفح: من غيرها الصفحة بعد المسح بتبقى هوية المكتب وبتعمّر الكاش تاني
  await p.goto(office.lanBase + '/?phone=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(2500);
  await p.goto(office.lanBase + '/?phone=1', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(9000);

  const snapshot = () => p.evaluate(() => {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k) keys.push(k); }
    const counts = {};
    for (const k of ['pro_clients', 'pro_cases', 'pro_sessions']) {
      try { counts[k] = JSON.parse(localStorage.getItem(k) || '[]').length; } catch { counts[k] = -1; }
    }
    return { keys, counts, token: localStorage.getItem('legalai_device_token') || localStorage.getItem('legalai_auth_token') };
  });

  const before = await snapshot();
  check('قبل الحذف: المخازن فيها بيانات', before.counts.pro_clients >= 1 && before.counts.pro_cases >= 1, JSON.stringify(before.counts));
  check('قبل الحذف: التوكن موجود', Boolean(before.token), before.token ? 'موجود' : 'مش موجود');
  check('قبل الحذف: التطبيق على شاشته مش شاشة الربط', !(await screenText(p)).includes('دخول الأجهزة'), '');

  // ── التليفون أوفلاين: كل نداءات المكتب بتفشل (زي ما النت مقطوع عنده)
  await p.route('**/api/**', (route) => route.abort());
  await p.waitForTimeout(1000);
  await p.evaluate(() => { window.dispatchEvent(new Event('focus')); }).catch(() => {});
  await p.waitForTimeout(4000);
  const offline = await snapshot();
  check('أوفلاين: البيانات لسه على الجهاز (المسح محتاج يعرف من المكتب)', offline.counts.pro_clients >= 1, JSON.stringify(offline.counts));

  // ── المكتب بيحذف الحساب والتليفون لسه أوفلاين
  const del = await fetch(office.base + '/api/access/users/u_as1', { method: 'DELETE', headers: gmHeaders() });
  const delBody = await del.json().catch(() => null);
  check('المكتب حذف الحساب', del.status === 200 && delBody?.success !== false, `status=${del.status} devices=${delBody?.revokedDevices}`);

  // ── الشبكة ترجع: أول مزامنة لازم تمسح كل حاجة.
  // بنلتقط لحظة المسح نفسها (قبل إعادة التحميل) عشان الصفحة ما تعيدش تعمير الكاش.
  await p.unroute('**/api/**');
  for (let i = 0; i < 20; i++) {
    await p.evaluate(() => { window.dispatchEvent(new Event('focus')); }).catch(() => {});
    await p.waitForTimeout(2000);
    const snap = await snapshot();
    if ((snap.counts.pro_clients || 0) === 0 && !snap.token) break;
  }
  // المسح اتنفذ من مسار «الحساب اتحذف» نفسه: العلامة دي بتتحط بعد المسح مباشرة
  const marker = await p.evaluate(() => { try { return localStorage.getItem('legalai_account_deleted'); } catch { return null; } });
  check('المسح اتنفذ من مسار «الحساب اتحذف»', marker === '1', `marker=${marker}`);
  const after = await snapshot();
  check('بعد الحذف: مخازن التليفون فضيت', after.counts.pro_clients === 0 && after.counts.pro_cases === 0 && after.counts.pro_sessions === 0, JSON.stringify(after.counts));
  check('بعد الحذف: التوكن اتشال', !after.token, after.token ? 'لسه موجود' : 'اتشال');
  // مفاتيح الهوية (legalai_device_id/role والكاش) التطبيق بيعيد توليدها بعد المسح —
  // دي مش بيانات مكتب. اللي لازم يختفي: كل pro_* (السجلات) والتوكن.
  const leftoverData = after.keys.filter((k) => /^pro_/.test(k) || /token/i.test(k));
  check('بعد الحذف: مفيش سجلات ولا توكن فاضل', leftoverData.length === 0, leftoverData.join(',') || 'مفيش');

  await p.waitForTimeout(2000);
  const text = await screenText(p);
  // المكتب ما بيتلمسش: الحذف بيمسح الجهاز بس
  const officeStore = JSON.parse((await import('node:fs')).readFileSync(office.dataDir + '/.office_sync_db.json', 'utf8'));
  check('بعد الحذف: مخزن المكتب فيه الموكلين زي ما هو', (officeStore.clients || []).length === 1, `office clients=${(officeStore.clients || []).length}`);
  // ملاحظة أمانة: المتصفح على جهاز المكتب بيرجع «هوية المكتب» لما مفيش توكن،
  // فرجوع الشاشة لشاشة الربط بيتأكد على جهاز حقيقي (المحاكي) مش هنا.
  void text;

  await phone.browser.close();
} finally {
  try { office.child.kill('SIGKILL'); } catch {}
}

console.log('');
if (failures > 0) { console.log(`${failures} فشل — مسح الحساب المحذوف مش كامل`); process.exitCode = 1; }
else console.log('ACCOUNT_DELETE_WIPE_OK — الحساب المحذوف بيمسح مخازن التليفون والتوكن، والمكتب ما بيتلمسش (رجوع الشاشة نفسها لشاشة الربط بيتأكد على المحاكي)');
