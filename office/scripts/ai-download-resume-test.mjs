/**
 * تنزيل الموديل بيرجع من مكانه: نقطع الاتصال في النص، ونكمل، والملف النهائي
 * لازم يبقى سليم بالبصمة. ده اللي بيخلّي أول تشغيل بلا إنترنت أو اتصال اتقطع
 * ما يحتاجش المستخدم يعمل حاجة — المحاولة اللي بعدها بتكمل من نفس المكان.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { downloadFile, partialBytes } = require('../electron/aiDownload.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-download-'));
const target = path.join(dir, 'model.gguf');
const TOTAL = 3 * 1024 * 1024;
const payload = crypto.randomBytes(TOTAL);
const expected = crypto.createHash('sha256').update(payload).digest('hex');

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};

// سيرفر محلي بيدعم Range، وبيقطع الاتصال عند حدّ معيّن من البايتات.
let cutAfter = 0;
let rangeRequests = 0;
const server = http.createServer((req, res) => {
  const range = String(req.headers.range || '');
  const match = /bytes=(\d+)-/.exec(range);
  let start = match ? Number(match[1]) : 0;
  if (match) rangeRequests += 1;
  const body = payload.subarray(start);
  res.writeHead(match ? 206 : 200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(body.length),
    ...(match ? { 'Content-Range': `bytes ${start}-${TOTAL - 1}/${TOTAL}` } : {}),
  });
  if (cutAfter > 0) {
    res.write(body.subarray(0, cutAfter));
    setTimeout(() => { try { res.destroy(); } catch { /* ignore */ } }, 30);
    return;
  }
  res.end(body);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/model.gguf`;

try {
  // ١) الاتصال بيقطع بعد ١ ميجا: التنزيل بيفشل، والملف الجزئي بيفضل.
  cutAfter = 1024 * 1024;
  const progress = [];
  let firstError = '';
  try {
    await downloadFile(url, target, { totalBytes: TOTAL, onProgress: (p) => progress.push(p.downloadedBytes) });
  } catch (err) {
    firstError = String(err?.message || err);
  }
  const partial = partialBytes(target);
  check('١ اتصال اتقطع: التنزيل بيرجع خطأ والملف الجزئي بيفضل', Boolean(firstError) && partial > 0 && partial < TOTAL,
    `error="${firstError}" partial=${partial}`);
  check('١ب الملف النهائي ما اتكتبش ناقص', !fs.existsSync(target), `target_exists=${fs.existsSync(target)}`);

  // ٢) الاتصال رجع: التنزيل بيكمل من مكانه بنفس الطلب (Range).
  cutAfter = 0;
  const before = rangeRequests;
  const progress2 = [];
  await downloadFile(url, target, { totalBytes: TOTAL, onProgress: (p) => progress2.push(p.downloadedBytes) });
  const size = fs.statSync(target).size;
  const hash = crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex');
  check('٢ اتصال رجع: التنزيل كمّل من مكانه', rangeRequests > before, `range_requests=${rangeRequests - before}`);
  check('٢ب الملف النهائي كامل وبالبصمة الصح', size === TOTAL && hash === expected, `size=${size} hash_ok=${hash === expected}`);

  // ٣) تنزيل تاني بعد ما خلص: ما بينزّلش من الأول.
  const before2 = rangeRequests;
  await downloadFile(url, target, { totalBytes: TOTAL });
  check('٣ ملف مكتمل موجود: مفيش تنزيل تاني', rangeRequests === before2, `extra_requests=${rangeRequests - before2}`);
} finally {
  server.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'AI_DOWNLOAD_RESUME_OK cut=1MB resumed=yes final_hash_ok=yes' : `AI_DOWNLOAD_RESUME_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
