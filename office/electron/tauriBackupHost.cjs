'use strict';
/**
 * منفّذ النسخة الاحتياطية لنسخة Tauri: بياخد الطلب JSON على stdin، بينفّذ
 * عملية واحدة، وبيرجّع سطر JSON واحد على stdout. الغلاف (Rust) هو اللي
 * بيشغّله بـnode الـsidecar، فالواجهة ما بتتجمدش والعبارة بتوصل من الذاكرة بس.
 */
const fs = require('node:fs');
const path = require('node:path');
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

// المجلد اللي اختاره صاحب المكتب بيتحفظ في ملف صغير جنب المخزن،
// ومستبعد من النسخة نفسها (مش جزء من البيانات).
const folderFile = (dataDir) => path.join(String(dataDir || ''), 'backup-folder.txt');
const readFolder = (dataDir) => {
  try { return String(fs.readFileSync(folderFile(dataDir), 'utf8') || '').trim(); } catch { return ''; }
};
const writeFolder = (dataDir, folder) => {
  try {
    fs.mkdirSync(String(dataDir || ''), { recursive: true });
    fs.writeFileSync(folderFile(dataDir), String(folder || '').trim(), 'utf-8');
    return true;
  } catch { return false; }
};

// شكل الحالة اللي شاشة الإعدادات بتقراه (نفس شكل إلكترون) — عشان الشاشة
// تشتغل زي ما هي من غير أي تغيير فيها.
function screenState(dataDir) {
  const folder = readFolder(dataDir);
  const st = backup.state({ folder });
  const last = st.lastBackup;
  return {
    config: {
      localFolder: folder,
      offsiteFolder: '',
      offsiteEnabled: false,
      passphraseSet: false, // العبارة مش بتتخزن — الشاشة لازم تطلبها كل مرة
      passphraseWarningSeen: false,
    },
    status: {
      portable: last
        ? { lastOkAt: last.at, sizeBytes: last.sizeBytes, file: last.file, error: '' }
        : { lastOkAt: '', sizeBytes: 0, file: '', error: '' },
      lastRunAt: last ? last.at : '',
      busy: false,
    },
  };
}

(async () => {
  let job = {};
  try {
    job = await readJob();
    const op = String(job.op || '');
    if (op === 'state') {
      say({ ok: true, state: screenState(job.dataDir) });
    } else if (op === 'setFolder') {
      const folder = String(job.folder || '').trim();
      if (!folder) { say({ ok: false, error: 'مفيش مجلد' }); process.exitCode = 2; }
      else { writeFolder(job.dataDir, folder); say({ ok: true, state: screenState(job.dataDir) }); }
    } else if (op === 'runPortable') {
      // نفس اللي شاشة إلكترون بتناديه: عبارة المرور بتيجي مع الطلب.
      const folder = String(job.folder || '').trim() || readFolder(job.dataDir);
      if (!folder) { say({ ok: false, error: 'اختار مجلد النسخة الأول.' }); process.exitCode = 2; }
      else {
        const res = await backup.backup({ dataDir: job.dataDir, folder, password: job.password,
          onProgress: (p) => say({ progress: p }) });
        say({ ok: true, state: screenState(job.dataDir), result: { file: res.file, name: res.name, sizeBytes: res.sizeBytes } });
      }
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
