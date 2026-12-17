/**
 * قفل الصلاحية على كل الأقسام (17 قسم): لكل قسم — الشاشة تختفي، عدّاد مخزنه
 * على الجهاز قبل القفل / بعد القفل / بعد الفتح. قسم قسم بسطر.
 * الأقسام اللي بياناتها مش في مجموعة واحدة بتتسمّى صريح بدل ما تتخطّى بصمت.
 */
import fs from 'node:fs';
import { startOffice, openApp, screenText , officeSecretHeader } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';

const now = Date.now();
const stamp = new Date(now).toISOString();
const clients = [{ id: 'c_a', name: 'موكل 11111', phone: '01000000011', status: 'active', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp }];
const cases = [{ id: 'k_a', no: 'قضية 33333', client: 'موكل 11111', status: 'متداولة', court: 'أسيوط', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp }];
const sessions = [{ id: 's_a', date: new Date(now + 86400000).toISOString().slice(0, 10), status: 'قيد النظر', caseNo: 'قضية 33333', client: 'موكل 11111', branchId: 'main', created_at: stamp, updatedAt: now, updated_at: stamp }];
const extraUsers = [
  { uid: 'u_gm', email: 'gm@x.example', username: 'pgm', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] },
  { uid: 'u_as1', email: 'as1@x.example', username: 'as1', displayName: 'مساعد', role: 'assistant_lawyer', branchId: 'main', disabled: false, deviceIds: [] },
];

// القسم → مفاتيح مخزنه على الجهاز. [] = قسم مالوش مجموعة بيانات (بيتحسب أو بياناته مش على الجهاز).
const SECTIONS = [
  { module: 'clients', label: 'الموكلون والملفات الشاملة', keys: ['pro_clients'] },
  { module: 'cases', label: 'ملفات القضايا والدعاوى', keys: ['pro_cases'] },
  { module: 'calendar-sessions', label: 'التقويم الرقمي ورول الجلسات', keys: ['pro_sessions'] },
  { module: 'execution-notices', label: 'الإعلانات والتنفيذ والخبراء', keys: ['pro_execution'] },
  { module: 'borrowing', label: 'تتبع إعارة المستندات والتوكيلات', keys: ['pro_borrowing'] },
  { module: 'notes', label: 'المفكرة وملاحظات القضايا', keys: ['pro_notes', 'pro_audio_notes'] },
  { module: 'review-cases', label: 'قضايا قيد الاطلاع', keys: ['pro_review_cases'] },
  { module: 'case-document-scanner', label: 'مسح مستندات القضايا', keys: ['pro_phone_documents', 'pro_scanned_case_documents'] },
  { module: 'finance', label: 'المالية وحسابات الموكلين', keys: ['pro_finance_transactions', 'pro_client_agreed_fees', 'pro_client_settlements'] },
  { module: 'field-expenses', label: 'المصروفات الميدانية', keys: ['pro_finance_transactions'], shared: 'بياناتها في نفس مجموعة المالية (سجلات scope=field)' },
  { module: 'dashboard', label: 'الرئيسية وبطاقة المحامي', keys: [], note: 'شاشة محسوبة من باقي الأقسام — مفيش مجموعة بيانات خاصة بيها' },
  { module: 'ai-assistant', label: 'الذكاء الصناعي القضائي', keys: [], note: 'الموسوعة والموديل بيتحزموا مع البرنامج، مفيش بيانات حساب على الجهاز' },
  { module: 'gov-browser', label: 'المتصفح الحكومي والنيابة', keys: [], note: 'مفيش مجموعة بيانات — الجلسات والكوكيز بتاعة التصفح مش سجلات مكتب' },
  { module: 'encyclopedia', label: 'مفاتيح الإجراءات والموسوعة', keys: [], note: 'نفس بيانات المستشار — مفيش مجموعة على الجهاز' },
  { module: 'settings', label: 'إعدادات المستخدم والواجهة', keys: [], note: 'إعدادات محلية (pro_settings) مش سجلات عمل — القفل بيمنع الشاشة' },
  { module: 'users-sync', label: 'المستخدمون والمزامنة', keys: [], note: 'قائمة المستخدمين بتتحكم من المكتب — الجهاز بياخدها من /api/access/users' },
  { module: 'backup', label: 'النسخ الاحتياطي', keys: [], note: 'مفيش مجموعة على الجهاز — النسخة بتتعمل من مخزن المكتب' },
];

const office = await startOffice({ role: 'general_manager', port: 4211, clients, cases, sessions, extraUsers });
const gmHeaders = () => ({ 'Content-Type': 'application/json', 'x-legalai-device-id': 'pc_local', authorization: 'Bearer PCTOKEN', ...officeSecretHeader(office) });
const out = [];
const log = (line) => { console.log(line); out.push(line); };

try {
  const pr = await fetch(office.base + '/api/access/pairing-token', { method: 'POST', headers: { 'Content-Type': 'application/json', ...officeSecretHeader(office) }, body: JSON.stringify({ username: 'as1', role: 'assistant_lawyer', hubUrl: office.lanBase }) });
  const code = (await pr.json())?.pairing?.code;
  const dr = await fetch(office.lanBase + '/api/access/pair-device', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-legalai-device-id': 'phone_as1', ...officeSecretHeader(office) }, body: JSON.stringify({ deviceId: 'phone_as1', code }) });
  const token = (await dr.json())?.deviceToken;
  const phone = await openApp(office.lanBase + '/', { viewport: { width: 390, height: 844 }, identity: { deviceId: 'phone_as1', token } });
  const p = phone.page;
  await p.waitForTimeout(9000);

  const counts = async (keys) => p.evaluate((ks) => {
    const res = {};
    for (const k of ks) {
      let n = -1;
      try { const raw = localStorage.getItem(k); n = raw ? JSON.parse(raw).length : 0; } catch { n = -1; }
      res[k] = n;
    }
    return res;
  }, keys);

  const setModules = async (modules) => {
    const r = await fetch(office.base + '/api/access/users/u_as1/modules', { method: 'PATCH', headers: gmHeaders(), body: JSON.stringify({ modules }) });
    // دفعة تحديث فورية: البرنامج بيسحب الصلاحيات على حدث focus
    await p.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); }).catch(() => {});
    return r.status;
  };
  const waitFor = async (fn, ms = 12000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await fn()) return true; await p.waitForTimeout(1000); }
    return false;
  };

  const base = await counts(['pro_clients', 'pro_cases', 'pro_sessions', 'pro_execution', 'pro_borrowing', 'pro_notes', 'pro_review_cases', 'pro_phone_documents', 'pro_finance_transactions']);
  log('المخزن قبل أي قفل: ' + JSON.stringify(base));

  const ALL = SECTIONS.map((s) => s.module).filter((m) => m !== 'dashboard');
  const [from, to] = (process.argv[2] || '0-17').split('-').map(Number);
  for (const section of SECTIONS.slice(from, to)) {
    const locked = ALL.filter((m) => m !== section.module);
    await setModules(locked);
    const screenGone = await waitFor(async () => !(await screenText(p)).includes(section.label.split(' ')[0]));
    const afterLock = section.keys.length ? await counts(section.keys) : {};
    await setModules(null);
    const screenBack = await waitFor(async () => (await screenText(p)).includes(section.label.split(' ')[0]));
    const afterOpen = section.keys.length ? await counts(section.keys) : {};
    const line = section.keys.length
      ? `${section.module}: الشاشة ${screenGone ? 'اختفت' : 'فضلت'} | المخزن قبل ${JSON.stringify(section.keys.map((k) => base[k] ?? 0))} → بعد القفل ${JSON.stringify(section.keys.map((k) => afterLock[k]))} → بعد الفتح ${JSON.stringify(section.keys.map((k) => afterOpen[k]))} | رجعت ${screenBack ? 'أيوه' : 'لأ'}${section.shared ? ' | ' + section.shared : ''}`
      : `${section.module}: الشاشة ${screenGone ? 'اختفت' : 'فضلت'} | مفيش مجموعة بيانات: ${section.note} | رجعت ${screenBack ? 'أيوه' : 'لأ'}`;
    log(line);
  }
  await phone.browser.close();
} finally {
  try { office.child.kill('SIGKILL'); } catch {}
}
fs.appendFileSync('/tmp/sections-lock-proof.txt', out.join('\n') + '\n');
console.log('WROTE /tmp/sections-lock-proof.txt');
