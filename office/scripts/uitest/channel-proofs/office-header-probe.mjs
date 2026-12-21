/**
 * قياس مباشر: واجهة المكتب بتبعت x-legalai-device-id ولا لأ؟
 * بنفتح شاشة المكتب في متصفح، بنسجّل كل هيدر legalai* على أي طلب للـ/api،
 * وبنطبع اللي بان. مفيش تخمين: اللي بيطلع هو اللي الواجهة بعتته.
 */
import { makeSeed, startSeededOffice } from '../harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({ role: 'general_manager', clients: [], cases: [] });
const office = await startSeededOffice({ seed, port: 4894, dataDir: `/tmp/hdr-${Date.now()}` });
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.addInitScript(() => {
  // ده اللي واجهة المكتب بتعمله: هويتها المخزنة محليًا
  localStorage.setItem('legalai_device_id', 'pc_office_local');
});
const page = await ctx.newPage();
const seen = [];
page.on('request', (r) => {
  const u = r.url();
  if (!u.includes('/api/')) return;
  const h = r.headers();
  const hits = Object.entries(h).filter(([k]) => k.toLowerCase().includes('legalai') || k.toLowerCase() === 'authorization');
  if (hits.length) seen.push({ url: u.replace(office.base, ''), method: r.method(), headers: Object.fromEntries(hits) });
});
await page.goto(`${office.base}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(4000);
const withDeviceId = seen.filter((s) => s.headers['x-legalai-device-id']);
console.log('طلبات /api فيها هوية legalai:', seen.length);
for (const s of seen.slice(0, 12)) console.log(' ', s.method, s.url, JSON.stringify(s.headers));
console.log('طلبات فيها x-legalai-device-id:', withDeviceId.length);
console.log(withDeviceId.length ? 'OFFICE_UI_SENDS_DEVICE_ID' : 'OFFICE_UI_SENDS_NO_DEVICE_ID');
await ctx.close(); await browser.close(); office.stop();
process.exit(0);
