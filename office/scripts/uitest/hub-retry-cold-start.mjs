/**
 * الهب مش جاهز في أول لحظة: أول طلبات الواجهة بترجع فاضية (فشل شبكة، مش رفض
 * من الهب). المطلوب إن العميل يعيد المحاولة ويرجع يوصل بنفسه، بدل ما الشاشة
 * تقعد «مش واصل» لحد ما المستخدم يقفل البرنامج ويفتحه تاني.
 *
 * الاختبار بيحط بوابة بين المتصفح والهب: أول ٤ ثواني بتقطع كل /api/* (زي هب
 * لسه بيقوم)، وبعدها بتوصّل. مش بنستنى قبل ما نفتح الصفحة — بنفتحها على طول.
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { officeRoot, sleep } from './harness.mjs';
import { chromium } from 'playwright';

const HUB_PORT = 4711;
const GATE_PORT = 4712;
const COLD_MS = 4000;
const dir = `/tmp/hubretry-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });

const hub = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(HUB_PORT), LEGALAI_DATA_DIR: dir, NODE_ENV: 'production' },
  stdio: 'ignore',
});
for (let i = 0; i < 240; i += 1) {
  try { const r = await fetch(`http://127.0.0.1:${HUB_PORT}/api/health`); if (r.ok) break; } catch {}
  await sleep(100);
}

const attempts = [];
const t0 = Date.now();
const openAt = t0 + COLD_MS;
const gate = http.createServer((req, res) => {
  const url = String(req.url || '/').split('?')[0];
  if (url.startsWith('/api/')) {
    const rec = { url, at: Date.now() - t0, ok: false };
    attempts.push(rec);
    if (Date.now() < openAt) { req.socket.destroy(); return; }
    const proxy = http.request(
      { host: '127.0.0.1', port: HUB_PORT, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${HUB_PORT}` } },
      (upstream) => {
        rec.ok = upstream.statusCode >= 200 && upstream.statusCode < 300;
        res.writeHead(upstream.statusCode, upstream.headers);
        upstream.pipe(res);
      },
    );
    proxy.on('error', () => { try { res.destroy(); } catch {} });
    req.pipe(proxy);
    return;
  }
  const file = path.join(officeRoot, 'dist', url === '/' ? 'index.html' : url.replace(/^\//, ''));
  const send = (buf, type) => { res.writeHead(200, { 'content-type': type }); res.end(buf); };
  fs.readFile(file, (err, buf) => {
    if (!err) {
      const ext = path.extname(file);
      send(buf, ext === '.js' ? 'text/javascript' : ext === '.css' ? 'text/css' : ext === '.html' ? 'text/html; charset=utf-8' : 'application/octet-stream');
      return;
    }
    fs.readFile(path.join(officeRoot, 'dist', 'index.html'), (e2, idx) => {
      if (e2) { res.writeHead(404); res.end(); return; }
      send(idx, 'text/html; charset=utf-8');
    });
  });
});
await new Promise((resolve) => gate.listen(GATE_PORT, '127.0.0.1', resolve));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await ctx.addInitScript(() => {
  window.electronAPI = { isElectron: true, openPdf: async () => ({ success: true }) };
});
const page = await ctx.newPage();
await page.goto(`http://127.0.0.1:${GATE_PORT}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(12000);

const who = attempts.filter((a) => a.url === '/api/access/whoami');
const report = {
  coldMs: COLD_MS,
  totalApiAttempts: attempts.length,
  whoamiAttempts: who.length,
  whoamiAttemptTimes: who.map((a) => a.at),
  whoamiSuccesses: who.filter((a) => a.ok).length,
  perPath: [...new Set(attempts.map((a) => a.url))].map((u) => ({
    url: u, count: attempts.filter((a) => a.url === u).length, ok: attempts.filter((a) => a.url === u && a.ok).length,
  })),
};
console.log(JSON.stringify(report, null, 2));

await ctx.close();
await browser.close();
gate.close();
hub.kill('SIGKILL');

const recovered = report.whoamiSuccesses >= 1;
const retried = report.whoamiAttempts >= 4;
console.log(recovered && retried ? 'HUB_RETRY_OK' : 'HUB_RETRY_FAILED');
process.exit(recovered && retried ? 0 : 1);
