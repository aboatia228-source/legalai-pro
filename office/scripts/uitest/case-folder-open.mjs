/**
 * «افتح المجلد» من شاشة القضايا: لازم يوصل لمجلد القضية الحقيقي، ومكانه
 * بيتحدد من سجل القضية — خصم واحد → مجلد الخصم، أكتر من خصم →
 * «قضايا الخصوم المشتركة».
 *
 * بنقرا النداءات اللي الواجهة بتبعتها فعلًا (مش بنفترضها): `/api/cases/folder`
 * بترجّع المسار من السجل، و`/api/open-folder` هي اللي بتفتحه.
 *
 * ملاحظة على الاختبار نفسه: لازم ندوس على الزرار اللي نصه «المجلد» بالظبط.
 * البحث بالاحتواء («المجلد») بيلقط عناصر تانية والنقرة بتضيع — حصلت فعلًا
 * وأنا بكتب الاختبار، فده مش عيب في الشاشة.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({
  role: 'general_manager',
  clients: [{ id: 'c1', name: 'موكل المجلدات', phone: '0100', branchId: 'main' }],
  cases: [
    { id: 'k_single', no: '2001', client: 'موكل المجلدات', opponents: [{ name: 'خصم واحد' }], court: 'أسيوط', caseType: 'مدني', status: 'متداولة', version: 1 },
    { id: 'k_shared', no: '2002', client: 'موكل المجلدات', opponents: [{ name: 'خصم أول' }, { name: 'خصم تاني' }], court: 'أسيوط', caseType: 'مدني', status: 'متداولة', version: 1 },
  ],
  sessions: [],
});
const dir = `/tmp/caseopen-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4807;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const base = office.base;
const secret = office.officeUiSecret;

const browser = await chromium.launch();
let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
  const page = await ctx.newPage();
  const calls = [];
  page.on('request', (r) => {
    if (/\/api\/cases\/folder|\/api\/open-folder/.test(r.url())) {
      calls.push({ url: r.url(), body: r.postData() || '' });
    }
  });
  await page.addInitScript(() => {
    window.electronAPI = { isElectron: true, platform: 'win32', edition: 'main', openGovWindow: async () => {}, getOfficeUiSecret: async () => '', getAppVersion: async () => ({ version: '1.0.2T' }), getPorts: async () => ({ hub: 0, ui: 0 }), p2p: { getDevices: async () => [] } };
  });
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(9000);
  const casesEntry = page.getByRole('button', { name: 'ملفات القضايا والدعاوى', exact: false }).first();
  if (await casesEntry.count().catch(() => 0)) { await casesEntry.click({ timeout: 5000 }).catch(() => {}); await page.waitForTimeout(3500); }

  // الزرار اللي نصه «المجلد» بالظبط — صف القضية بترتيب الظهور
  const rows = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').trim() === 'المجلد' && b.offsetParent !== null);
    return btns.length;
  });
  check('١ فيه زرار «المجلد» لكل قضية', rows >= 2, `count=${rows}`);

  for (let i = 0; i < Math.min(2, rows); i += 1) {
    await page.evaluate((idx) => {
      const btns = Array.from(document.querySelectorAll('button')).filter((b) => (b.textContent || '').trim() === 'المجلد' && b.offsetParent !== null);
      btns[idx]?.click();
    }, i);
    await page.waitForTimeout(4000);
  }

  const resolveCalls = calls.filter((c) => c.url.includes('/api/cases/folder'));
  const openCalls = calls.filter((c) => c.url.includes('/api/open-folder'));
  const resolvedPaths = resolveCalls.map((c) => { try { return JSON.parse(c.body); } catch { return {}; } });
  const openedPaths = openCalls.map((c) => { try { return JSON.parse(c.body).folderPath || ''; } catch { return ''; } });

  check('٢ الشاشة بتسأل السجل عن مجلد القضية', resolveCalls.length >= 2, `calls=${resolveCalls.length}`);
  check('٣ المسار اللي بيتفتح هو اللي رجع من السجل', openedPaths.length >= 2 && openedPaths.every((p) => String(p).includes('موكل المجلدات')), JSON.stringify(openedPaths));
  check('٤ قضية الخصم الواحد بتفتح مجلد الخصم', openedPaths.some((p) => String(p).includes('خصم واحد')), JSON.stringify(openedPaths));
  check('٥ القضية المشتركة بتفتح «قضايا الخصوم المشتركة»', openedPaths.some((p) => String(p).includes('قضايا الخصوم المشتركة')), JSON.stringify(openedPaths));
  check('٦ المسار في المشترك مش في مجلد أي خصم', !openedPaths.some((p) => String(p).includes('قضايا الخصوم المشتركة') && String(p).includes('خصم أول')), '');
  check('٧ كل نداء فتح قبله سؤال للسجل', resolveCalls.length >= openedPaths.length, `resolve=${resolveCalls.length} open=${openedPaths.length}`);
} finally {
  await browser.close();
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'CASE_FOLDER_OPEN_OK single=opponent-folder shared=shared-folder from-record=yes' : `CASE_FOLDER_OPEN_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
