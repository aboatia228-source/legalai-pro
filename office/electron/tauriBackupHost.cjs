'use strict';
/**
 * منفّذ النسخة الاحتياطية لنسخة Tauri: بياخد الطلب JSON على stdin، بينفّذ
 * عملية واحدة، وبيرجّع سطر JSON واحد على stdout. الغلاف (Rust) هو اللي
 * بيشغّله بـnode الـsidecar، فالواجهة ما بتتجمدش والعبارة بتوصل من الذاكرة بس.
 */
const backup = require('./tauriBackup.cjs');

const say = (value) => process.stdout.write(JSON.stringify(value) + '\n');

function readJob() {
  return new Promise((resolve, reject) => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { raw += chunk; });
    process.stdin.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch (e) { reject(e); } });
    process.stdin.on('error', reject);
  });
}

(async () => {
  let job = {};
  try {
    job = await readJob();
    const op = String(job.op || '');
    if (op === 'state') {
      say({ ok: true, state: backup.state({ folder: job.folder }) });
    } else if (op === 'backup') {
      const res = await backup.backup({
        dataDir: job.dataDir,
        folder: job.folder,
        password: job.password,
        onProgress: (p) => say({ progress: p }),
      });
      say({ ok: true, result: { file: res.file, name: res.name, sizeBytes: res.sizeBytes, files: res.records, createdAt: res.createdAt } });
    } else if (op === 'inspect') {
      const res = await backup.inspect({ archivePath: job.archivePath, password: job.password });
      say({ ok: true, result: { files: res.files, createdAt: res.createdAt } });
    } else if (op === 'restore') {
      const res = await backup.restore({ archivePath: job.archivePath, password: job.password, dataDir: job.dataDir });
      say({ ok: true, result: { files: res.files, previousStoreKeptAt: res.previousStoreKeptAt } });
    } else {
      say({ ok: false, error: 'عملية غير معروفة' });
      process.exitCode = 2;
    }
  } catch (err) {
    say({ ok: false, error: String((err && err.message) || err) });
    process.exitCode = 1;
  }
})();
