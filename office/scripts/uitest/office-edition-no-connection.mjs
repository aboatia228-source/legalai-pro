/**
 * نسخة المكتب: مسار الاتصال مش موجود خالص — مش مخفي بكلمة.
 *
 * الاختبار بيقلّد قشرة سطح المكتب (electronAPI) فالنسخة تبقى «المكتب»، وبعدين:
 *  1) عدّاد الفحص (__legalaiHubProbeCalls) لازم يفضل صفر من أول ما البرنامج يفتح.
 *  2) مفيش عنصر حالة اتصال (data-offline-local-mode / سطر «مش واصل» / «مربوط»).
 *  3) شاشة «الربط والمزامنة» مش بتتركّب على نسخة المكتب.
 *  4) أي جملة على الشاشة فيها كلمة اتصال/ربط + المكتب = فشل، بنصها.
 *  5) لوحة الحالة بتقول حالة المخزن بس (data-office-store-state).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/officenoConn-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));

const PORT = 4703;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: 'ignore',
});
const base = `http://127.0.0.1:${PORT}`;
// قياس النقطة ١: من لحظة تشغيل العملية لحد ما المخزن يبقى مقروء وجاهز.
const spawnAt = Date.now();
let storeReadyMs = -1;
let storeInfo = null;
for (let i = 0; i < 240; i += 1) {
  try {
    const r = await fetch(`${base}/api/health`);
    if (r.ok) {
      const b = await r.json().catch(() => null);
      const st = b && b.store ? b.store : null;
      if (st && st.loaded !== false) { storeReadyMs = Date.now() - spawnAt; storeInfo = st; break; }
    }
  } catch {}
  await sleep(100);
}
let secret = '';
for (let i = 0; i < 40; i += 1) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }

// الجمل اللي ممنوعة على نسخة المكتب: كلمة اتصال/ربط في نفس الجملة مع «المكتب».
// نطاق القاعدة: حالة اتصال المكتب بنفسه. ربط أجهزة المحامين بالمكتب إدارة
// أجهزة، مش اتصال المكتب بنفسه — عشان كده مش في القائمة (ومحتاج تأكيد من المستخدم).
const CONNECTION_WORDS = [
  'الاتصال بالمكتب', 'مش واصل', 'المكتب غير متاح', 'غير متاح — شغال محلي',
  'مش مربوط', 'خادم المكتب', 'مفتاح الربط',
  'أنت المكتب', 'مزامنة مع المكتب', 'بنوصل بالمكتب', 'المكتب مش مستجيب',
  'جهاز مربوط', 'أجهزة مربوطة', 'بالمكتب',
];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
// قشرة سطح المكتب = نسخة المكتب.
await ctx.addInitScript(() => {
  window.electronAPI = { isElectron: true, openPdf: async () => ({ success: true }) };
  window.__probeSeen = [];
  window.__fetchLog = [];
  const t0 = Date.now();
  const origFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    try {
      const url = String(typeof input === 'string' ? input : input && input.url);
      const absolute = /^https?:/i.test(url) ? url : location.origin + (url.startsWith('/') ? url : '/' + url);
      window.__probeSeen.push(url);
      window.__fetchLog.push({ url, at: Date.now() - t0, outbound: new URL(absolute).origin !== location.origin });
    } catch {}
    return origFetch(input, init);
  };
});
const page = await ctx.newPage();
const bootStart = Date.now();
await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
for (let i = 0; i < 30; i += 1) {
  if (await page.evaluate(() => document.body.innerText.trim().length > 200)) break;
  await page.waitForTimeout(250);
}
const bootMs = Date.now() - bootStart;
const usableMsAt = Date.now() - bootStart;
await page.waitForTimeout(2500);

const usableMs = usableMsAt;
const fetchLog = await page.evaluate(() => window.__fetchLog || []);
const outbound = fetchLog.filter((f) => f.outbound);
const outboundBeforeUsable = outbound.filter((f) => f.at <= usableMs);
const firstLocalStoreRead = fetchLog.find((f) => /\/api\/(health|sync|office\/devices)/.test(f.url) && !f.outbound);
const probeCalls = await page.evaluate(() => Number(window.__legalaiHubProbeCalls || 0));
const probeHits = await page.evaluate(() => (window.__probeSeen || []).filter((u) => /\/api\/health|\/api\/sync|hub/.test(u)));
const offlineBanner = await page.locator('[data-offline-local-mode]').count();
const prepScreen = await page.evaluate(() => document.body.innerText.includes('بنوصل بالمكتب'));
const storeState = await page.locator('[data-office-store-state]').count();

const scan = async (label) => {
  const sentences = await page.evaluate(() => {
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const el = n.parentElement;
      if (!el || !el.getClientRects().length) continue;
      const t = (n.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) out.push(t);
    }
    return out;
  });
  // «عنوان المكتب» لوحده = العنوان البريدي (بيتطبع في المستندات). الممنوع هو
  // العنوان بمعنى وصلة: عنوان + منفذ/ربط/اتصال في نفس الجملة.
  const bad = sentences.filter((s) => CONNECTION_WORDS.some((w) => s.includes(w))
    || (/عنوان المكتب/.test(s) && /منفذ|ربط|اتصال/.test(s)));
  return { label, bad };
};

const results = [];
results.push(await scan('boot'));

// نلف على الشاشات كلها ونعيد الفحص.
const navLabels = await page.evaluate(() => Array.from(document.querySelectorAll('button, a')).map((b) => (b.textContent || '').trim()).filter((t) => t && t.length < 30));
const clickByText = async (text) => page.evaluate((t) => {
  const hit = Array.from(document.querySelectorAll('button, a, div, span')).find((n) => (n.textContent || '').trim() === t && n.getBoundingClientRect().width > 0);
  if (!hit) return false;
  hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  return true;
}, text);
for (const label of ['الموكلون', 'القضايا', 'الجلسات', 'المستخدمون والمزامنة', 'الإعدادات', 'الرئيسية']) {
  if (await clickByText(label)) {
    await page.waitForTimeout(1200);
    results.push(await scan(label));
    const slug = label.replace(/[^\u0621-\u064Aa-zA-Z0-9]+/g, '_');
    await page.screenshot({ path: `/downloads/office-edition-${slug}.png` });
  }
}
// شاشة الربط نفسها لو وصلناها: لازم ما يكونش فيها لوحة ربط على نسخة المكتب.
const p2pPanel = await page.evaluate(() => {
  const t = document.body.innerText;
  return t.includes('الربط والمزامنة') && (t.includes('عنوان المكتب') || t.includes('مفتاح الربط'));
});

// تبويب «الربط والمزامنة» مش بيتعرض على نسخة المكتب، والقيمة القديمة 'sync'
// ما تسيبش المكان فاضي: لازم شاشة المستخدمين تتركّب.
await clickByText('المستخدمون والمزامنة');
await page.waitForTimeout(1200);
const usersSyncProbe = await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll('button')).map((b) => (b.textContent || '').trim());
  const bodyText = document.body.innerText || '';
  return {
    syncTabOffered: btns.includes('الربط والمزامنة'),
    usersScreenRendered: bodyText.includes('حسابات المكتب') || bodyText.includes('إدارة حسابات المكتب'),
  };
});

const allBad = results.flatMap((r) => r.bad.map((s) => `${r.label}: ${s}`));
fs.mkdirSync('/downloads', { recursive: true });
await page.screenshot({ path: '/downloads/office-edition-no-connection.png', fullPage: false });
console.log(JSON.stringify({
  storeReadyMs, storePath: storeInfo && storeInfo.path ? storeInfo.path : '', storeLoaded: storeInfo ? storeInfo.loaded !== false : null,
  usableMs, firstLocalStoreReadAt: firstLocalStoreRead ? firstLocalStoreRead.at : null,
  outboundCount: outbound.length, outboundBeforeUsable: outboundBeforeUsable.map((f) => f.url),
  bootMs, probeCalls, probeHits, offlineBanner, prepScreen, storeState, p2pPanel, usersSyncProbe,
  scans: results.map((r) => ({ label: r.label, bad: r.bad.length })),
  violations: allBad,
}, null, 2));

await ctx.close();
await browser.close();
child.kill('SIGKILL');
const ok = probeCalls === 0 && offlineBanner === 0 && prepScreen === false && storeState > 0 && p2pPanel === false && allBad.length === 0 && storeReadyMs >= 0 && outboundBeforeUsable.length === 0 && usersSyncProbe.syncTabOffered === false && usersSyncProbe.usersScreenRendered === true;
console.log(ok ? 'OFFICE_NO_CONNECTION_OK' : 'OFFICE_NO_CONNECTION_FAILED');
process.exit(ok ? 0 : 1);
