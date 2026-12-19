'use strict';
/**
 * تنزيل الموديل بإمكانية الرجوع من مكانه.
 *
 * بيتكتب في ملف `<target>.part` وبيتبعت `Range` من آخر بايت وصل، فلو
 * الاتصال قطع (أو أول تشغيل ما لقاش إنترنت) المحاولة اللي بعدها بتكمل من
 * نفس المكان — مش من الأول. والملف ما بيتسمّاش `<target>` غير لما الحجم
 * يبقى كامل، فالملف الناقص مايتقراش أبدًا كأنه الموديل.
 *
 * مفيش أي اعتماد على Electron هنا، عشان الاختبار يشغّله لوحده على سيرفر محلي.
 */
const fs = require('fs');
const http = require('http');
const https = require('https');

function partPath(target) {
  return `${target}.part`;
}

function partialBytes(target) {
  try {
    return fs.statSync(partPath(target)).size;
  } catch {
    return 0;
  }
}

/**
 * @param {string} url
 * @param {string} target
 * @param {{ totalBytes: number, onProgress?: (info: {downloadedBytes: number, totalBytes: number, progress: number}) => void, timeoutMs?: number }} options
 */
function downloadFile(url, target, options) {
  const totalBytes = Number(options && options.totalBytes) || 0;
  const onProgress = (options && options.onProgress) || null;
  const timeoutMs = Number(options && options.timeoutMs) || 180000;

  const finish = (resolve, reject) => {
    const size = partialBytes(target);
    if (totalBytes > 0 && size !== totalBytes) {
      // ناقص: مايتسمّاش موديل. الملف الـ.part بيفضل عشان المحاولة الجاية تكمل.
      return reject(new Error(`التنزيل وقف عند ${size} من ${totalBytes} بايت — هيكمل من هنا المرة الجاية`));
    }
    try {
      fs.renameSync(partPath(target), target);
      return resolve({ bytes: size });
    } catch (err) {
      return reject(err);
    }
  };

  return new Promise((resolve, reject) => {
    const request = (currentUrl, redirectsLeft) => {
      let startAt = partialBytes(target);
      if (totalBytes > 0 && startAt >= totalBytes) {
        return finish(resolve, reject);
      }
      const lib = String(currentUrl).startsWith('https:') ? https : http;
      const headers = { 'User-Agent': 'LegalAI-Pro' };
      if (startAt > 0) headers.Range = `bytes=${startAt}-`;
      const req = lib.get(currentUrl, { headers }, (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) return reject(new Error('تحويلات كثيرة أثناء تنزيل الموديل'));
          return request(new URL(res.headers.location, currentUrl).toString(), redirectsLeft - 1);
        }
        if (status === 416) {
          res.resume();
          return finish(resolve, reject);
        }
        if (status !== 200 && status !== 206) {
          res.resume();
          return reject(new Error(`تنزيل الموديل رجع HTTP ${status}`));
        }
        const appending = status === 206 && startAt > 0;
        if (!appending) startAt = 0;
        const out = fs.createWriteStream(partPath(target), { flags: appending ? 'a' : 'w' });
        let received = startAt;
        let lastReport = 0;
        let closedEarly = false;
        res.on('data', (chunk) => {
          received += chunk.length;
          const now = Date.now();
          if (now - lastReport > 1000) {
            lastReport = now;
            const progress = totalBytes > 0 ? Math.min(99, Math.floor((received / totalBytes) * 100)) : 0;
            if (onProgress) onProgress({ downloadedBytes: received, totalBytes, progress });
          }
        });
        res.on('aborted', () => {
          closedEarly = true;
          out.end(() => reject(new Error(`الاتصال قطع عند ${received} بايت — هيكمل من هنا`)));
        });
        res.on('error', (err) => {
          closedEarly = true;
          out.end(() => reject(err));
        });
        out.on('error', reject);
        res.pipe(out);
        out.on('finish', () => {
          if (closedEarly) return;
          out.close(() => finish(resolve, reject));
        });
      });
      req.on('error', reject);
      req.setTimeout(timeoutMs, () => req.destroy(new Error('انتهت مهلة تنزيل الموديل')));
    };
    request(url, 6);
  });
}

module.exports = { downloadFile, partialBytes, partPath };
