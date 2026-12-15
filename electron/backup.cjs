/**
 * النسخ الاحتياطي الكامل — نسخة واحدة كل يوم، ملف zip واحد، والاحتفاظ بآخر ٣.
 *
 * القواعد اللي الكود ده بيحترمها:
 * - مكان النسخة اختياره هو (مفيش اختيار تلقائي لقرص)، وبيتحفظ بعد كده.
 * - لو المجلد مش موجود وقت التشغيل (فلاشة مش موصولة) بنقول كده ونرفع البانر — مفيش كتابة في مكان تاني.
 * - النسخة كاملة كل مرة (كل بيانات التطبيق)، مش تعديلات تراكمية.
 * - بعد الكتابة بنفتح النسخة ونعدّ الموكلين والقضايا والجلسات والحركات المالية ونقارن بالحيّ.
 * - نسخة خارجية اختيارية: نفس الـzip مشفّر AES-256-GCM بمفتاح محمي بـDPAPI، والاحتفاظ بآخر ٧.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const KEEP_LOCAL = 3;
const KEEP_OFFSITE = 7;
const BANNER_AFTER_MS = 48 * 60 * 60 * 1000;
const CONFIG_NAME = 'backup-config.json';
const STATUS_NAME = 'backup-status.json';

function dataDirs() {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return ['LegalAIPro-Main', 'LegalAIPro-Assistant']
    .map((name) => path.join(appData, name))
    .filter((dir) => fs.existsSync(dir));
}

function configPath(userDataDir) {
  return path.join(userDataDir, CONFIG_NAME);
}
function statusPath(userDataDir) {
  return path.join(userDataDir, STATUS_NAME);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
}

function getConfig(userDataDir) {
  return readJson(configPath(userDataDir), {
    localFolder: '',
    offsiteFolder: '',
    offsiteEnabled: false,
    passphraseSet: false,
  });
}

function setConfig(userDataDir, patch) {
  const next = { ...getConfig(userDataDir), ...patch };
  writeJson(configPath(userDataDir), next);
  return next;
}

function getStatus(userDataDir) {
  const status = readJson(statusPath(userDataDir), {
    local: { lastRunAt: '', lastOkAt: '', sizeBytes: 0, counts: null, error: '' },
    offsite: { lastRunAt: '', lastOkAt: '', sizeBytes: 0, error: '' },
  });
  const lastOk = status.local.lastOkAt ? new Date(status.local.lastOkAt).getTime() : 0;
  status.banner = !lastOk || Date.now() - lastOk > BANNER_AFTER_MS;
  status.hoursSinceOk = lastOk ? Math.round((Date.now() - lastOk) / 3600000) : null;
  return status;
}

function runPowerShell(script) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
  );
}

function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** ضغط مجلدات البيانات في ملف zip واحد. */
function zipDataDirs(dirs, zipPath) {
  const sources = dirs.map(psQuote).join(',');
  const script = [
    '$ErrorActionPreference = "Stop"',
    `$sources = @(${sources})`,
    `$dest = ${psQuote(zipPath)}`,
    'if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Force }',
    'Compress-Archive -Path $sources -DestinationPath $dest -CompressionLevel Optimal -Force',
    'Write-Output (Get-Item -LiteralPath $dest).Length',
  ].join('\n');
  const out = runPowerShell(script).trim();
  const size = Number(out.split(/\r?\n/).pop());
  return Number.isFinite(size) ? size : fs.statSync(zipPath).size;
}

function unzipTo(zipPath, targetDir) {
  const script = [
    '$ErrorActionPreference = "Stop"',
    `$target = ${psQuote(targetDir)}`,
    'if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }',
    'New-Item -ItemType Directory -Path $target -Force | Out-Null',
    `Expand-Archive -LiteralPath ${psQuote(zipPath)} -DestinationPath $target -Force`,
    'Write-Output "ok"',
  ].join('\n');
  runPowerShell(script);
}

function countRecordsFromExtracted(extractedRoot) {
  const counts = { clients: 0, cases: 0, sessions: 0, finance: 0 };
  const readList = (file) => {
    const value = readJson(file, null);
    return Array.isArray(value) ? value.filter((row) => row && !row.isDeleted) : [];
  };
  const walk = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.json$/i.test(entry.name)) continue;
      if (/pro_clients/i.test(entry.name)) counts.clients += readList(full).length;
      else if (/pro_cases/i.test(entry.name)) counts.cases += readList(full).length;
      else if (/pro_sessions|pro_hearings/i.test(entry.name)) counts.sessions += readList(full).length;
      else if (/finance|transactions/i.test(entry.name)) counts.finance += readList(full).length;
    }
  };
  walk(extractedRoot);
  return counts;
}

/** تشفير الملف بمفتاح محفوظ في DPAPI (عشان المهمة اليومية تشتغل من غير كلمة سر). */
function encryptForOffsite(zipPath, outPath, passphrase, keyFile) {
  if (passphrase) {
    const key = crypto.createHash('sha256').update(String(passphrase), 'utf8').digest();
    return encryptWithKey(zipPath, outPath, key);
  }
  const key = crypto.randomBytes(32);
  // المفتاح بيتحفظ محميًا بـDPAPI — مش بيتكتب في النسخة ولا في السجلات.
  const protectedKey = runPowerShell([
    '$ErrorActionPreference = "Stop"',
    `$bytes = [Convert]::FromBase64String(${psQuote(key.toString('base64'))})`,
    '$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser',
    '$protected = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, $scope)',
    '[Convert]::ToBase64String($protected)',
  ].join('\n')).trim();
  fs.writeFileSync(keyFile, protectedKey, 'utf8');
  return encryptWithKey(zipPath, outPath, key);
}

function encryptWithKey(zipPath, outPath, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = fs.readFileSync(zipPath);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  fs.writeFileSync(outPath, Buffer.concat([Buffer.from('LPAI1'), iv, tag, body]));
  return fs.statSync(outPath).size;
}

function prune(folder, keep, pattern) {
  try {
    const files = fs
      .readdirSync(folder)
      .filter((name) => pattern.test(name))
      .map((name) => ({ name, time: fs.statSync(path.join(folder, name)).mtimeMs }))
      .sort((a, b) => b.time - a.time);
    for (const stale of files.slice(keep)) {
      fs.unlinkSync(path.join(folder, stale.name));
    }
  } catch {
    // الاحتفاظ مش حرج: لو فشل الحذف النسخة الجديدة موجودة بالفعل.
  }
}

function runBackup(userDataDir, liveCounts) {
  const config = getConfig(userDataDir);
  const status = getStatus(userDataDir);
  const now = new Date();
  const stamp = now.toISOString().slice(0, 16).replace(/[:T]/g, '-');
  status.local.lastRunAt = now.toISOString();
  status.offsite.lastRunAt = now.toISOString();
  status.local.error = '';
  status.offsite.error = '';

  if (!config.localFolder) {
    status.local.error = 'مكان النسخة مش متحدد';
    writeJson(statusPath(userDataDir), status);
    return status;
  }
  if (!fs.existsSync(config.localFolder)) {
    status.local.error = 'مجلد النسخة غير متاح — وصّله أو اختر مكان تاني';
    writeJson(statusPath(userDataDir), status);
    return status;
  }

  const dirs = dataDirs();
  if (!dirs.length) {
    status.local.error = 'مفيش مجلد بيانات للتطبيق';
    writeJson(statusPath(userDataDir), status);
    return status;
  }

  const zipName = `LegalAI-Pro-${stamp}.zip`;
  const zipPath = path.join(config.localFolder, zipName);
  try {
    const size = zipDataDirs(dirs, zipPath);
    const extractDir = path.join(os.tmpdir(), `legalai-verify-${Date.now()}`);
    unzipTo(zipPath, extractDir);
    const copied = countRecordsFromExtracted(extractDir);
    try {
      fs.rmSync(extractDir, { recursive: true, force: true });
    } catch {}

    const mismatch =
      liveCounts &&
      (copied.clients !== liveCounts.clients ||
        copied.cases !== liveCounts.cases ||
        copied.sessions !== liveCounts.sessions ||
        copied.finance !== liveCounts.finance);

    if (mismatch) {
      status.local.error = 'النسخة مرفوضة: الأعداد مختلفة عن البيانات الحيّة';
      status.local.counts = { copied, live: liveCounts };
      writeJson(statusPath(userDataDir), status);
      return status;
    }

    status.local.lastOkAt = now.toISOString();
    status.local.sizeBytes = size;
    status.local.counts = { copied, live: liveCounts || null };
    status.local.file = zipName;
    prune(config.localFolder, KEEP_LOCAL, /^LegalAI-Pro-.*\.zip$/i);
  } catch (error) {
    status.local.error = `فشلت النسخة: ${error && error.message ? error.message : error}`;
    writeJson(statusPath(userDataDir), status);
    return status;
  }

  if (config.offsiteEnabled) {
    if (!config.offsiteFolder || !fs.existsSync(config.offsiteFolder)) {
      status.offsite.error = 'مجلد النسخة الخارجية غير متاح (Google Drive مش شغّال أو المجلد مش موجود)';
    } else {
      try {
        const encName = `LegalAI-Pro-${stamp}.zip.enc`;
        const encPath = path.join(config.offsiteFolder, encName);
        const keyFile = path.join(userDataDir, 'backup-offsite.key');
        const size = encryptForOffsite(zipPath, encPath, '', keyFile);
        status.offsite.lastOkAt = now.toISOString();
        status.offsite.sizeBytes = size;
        status.offsite.file = encName;
        prune(config.offsiteFolder, KEEP_OFFSITE, /^LegalAI-Pro-.*\.zip\.enc$/i);
      } catch (error) {
        status.offsite.error = `فشلت النسخة الخارجية: ${error && error.message ? error.message : error}`;
      }
    }
  }

  writeJson(statusPath(userDataDir), status);
  return status;
}

module.exports = {
  KEEP_LOCAL,
  KEEP_OFFSITE,
  dataDirs,
  getConfig,
  setConfig,
  getStatus,
  runBackup,
  encryptForOffsite,
  countRecordsFromExtracted,
};
