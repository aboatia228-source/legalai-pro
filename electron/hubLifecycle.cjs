/**
 * دورة حياة الـhub: قبل ما نفتح واحد جديد، بنقفل اللي سايبه نسخة قديمة.
 * اتنين hub على نفس المخزن = واحد بيكتب والتاني بيرجّع القديم.
 *
 * الدالة هنا مش في main.cjs عشان تتختبر من غير Electron: بتتكلم HTTP عادي
 * وبتقتل عملية بنفسها.
 */
const http = require('http');

function stopStaleHub(port, options = {}) {
  const host = options.host || '127.0.0.1';
  const timeout = Number(options.timeout) || 1500;
  const kill = options.kill || ((pid, signal) => process.kill(pid, signal));
  return new Promise((resolve) => {
    const req = http.get({ host, port, path: '/api/health', timeout }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        let result = { stopped: false, pid: 0, reason: 'not-our-hub' };
        try {
          const json = JSON.parse(body);
          const pid = Number(json && json.hub && json.hub.pid);
          const isOurs = json && json.app === 'legalai-hub';
          if (isOurs && pid > 0 && pid !== process.pid) {
            try {
              kill(pid, 'SIGTERM');
              result = { stopped: true, pid, reason: 'stopped' };
            } catch (err) {
              result = { stopped: false, pid, reason: `kill-failed: ${err && err.message}` };
            }
          }
        } catch {
          result = { stopped: false, pid: 0, reason: 'unreadable-health' };
        }
        resolve(result);
      });
    });
    req.on('error', () => resolve({ stopped: false, pid: 0, reason: 'no-hub-answering' }));
    req.on('timeout', () => { req.destroy(); resolve({ stopped: false, pid: 0, reason: 'timeout' }); });
  });
}

module.exports = { stopStaleHub };
