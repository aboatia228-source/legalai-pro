'use strict';
/**
 * بيتشغّل تلقائيًا من electron-builder قبل بناء نسخة المكتب:
 * بينزّل محرك llama.cpp (نسخة CPU لويندوز) ويفك ضغطه في build/ai-runtime،
 * فالنسخة المثبتة بتشيل المحرك جوّاها والمستخدم ما بينزّل ولا يظبط حاجة.
 * لو المحرك موجود بالفعل مش بينزّله تاني.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { spawnSync } = require('child_process');

const RUNTIME_URL =
  'https://github.com/ggml-org/llama.cpp/releases/download/b13269/llama-b13269-bin-win-cpu-x64.zip';
// بصمة الأرشيف المثبت: البناء بيفشل لو الملف اللي نزل مش هو نفسه. من غيرها أي
// حد في نص الطريق يقدر يبدّل المحرك اللي بيتشحن جوّا النسخة.
const RUNTIME_ZIP_SHA256 = 'a3e2427a5b3ad338328836e5a1567b3b93a0ac03a80551a3dc129255c45e5a8a';
const RUNTIME_ZIP_BYTES = 27236400;
const OUT_DIR = path.join(__dirname, '..', 'build', 'ai-runtime');
const SERVER_EXE = path.join(OUT_DIR, 'llama-server.exe');

function download(url, dest, redirectsLeft) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'LegalAI-Pro-build' } }, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) return reject(new Error('too many redirects'));
        return resolve(download(new URL(res.headers.location, url).toString(), dest, redirectsLeft - 1));
      }
      if (status !== 200) {
        res.resume();
        return reject(new Error(`download failed: HTTP ${status}`));
      }
      const out = fs.createWriteStream(dest);
      res.pipe(out);
      res.on('error', reject);
      out.on('error', reject);
      out.on('finish', () => out.close(() => resolve()));
    });
    req.on('error', reject);
    req.setTimeout(300000, () => req.destroy(new Error('download timed out')));
  });
}

function extract(zipFile, destDir) {
  const attempts = [];
  if (process.platform === 'win32') {
    // tar.exe موجود في ويندوز 10/11 وسيرفرات البناء، وبيفك الـzip مباشرة
    attempts.push(() => spawnSync('tar', ['-xf', zipFile, '-C', destDir], { stdio: 'inherit' }));
    attempts.push(() =>
      spawnSync(
        'powershell',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${zipFile}', '${destDir}')`,
        ],
        { stdio: 'inherit' }
      )
    );
    attempts.push(() =>
      spawnSync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${zipFile}' -DestinationPath '${destDir}' -Force`],
        { stdio: 'inherit' }
      )
    );
  } else {
    attempts.push(() => spawnSync('unzip', ['-o', zipFile, '-d', destDir], { stdio: 'inherit' }));
  }
  for (const attempt of attempts) {
    try {
      const result = attempt();
      if (result.status === 0 && fs.existsSync(SERVER_EXE)) return;
    } catch {}
  }
  throw new Error('extraction failed: llama-server.exe is not there');
}

module.exports = async function prepareAiRuntime() {
  if (process.platform !== 'win32' && process.env.LEGALAI_FORCE_AI_RUNTIME !== '1') {
    console.log('[ai-runtime] skipped: the bundled engine is a Windows build');
    return;
  }
  if (false) {
    console.log('[ai-runtime] skipped: the assistant edition does not run the model');
    return;
  }
  if (fs.existsSync(SERVER_EXE)) {
    console.log('[ai-runtime] already present, skipping download');
    return;
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const zipFile = path.join(os.tmpdir(), 'llama-cpp-cpu-x64.zip');
  console.log('[ai-runtime] downloading', RUNTIME_URL);
  await download(RUNTIME_URL, zipFile, 6);
  const zipSize = fs.statSync(zipFile).size;
  console.log(`[ai-runtime] downloaded ${Math.round(zipSize / 1048576)} MB, extracting into ${OUT_DIR}`);
  if (zipSize !== RUNTIME_ZIP_BYTES) {
    throw new Error(`حجم أرشيف المحرك مش متوقع: ${zipSize} بايت بدل ${RUNTIME_ZIP_BYTES}`);
  }
  const { sha256File } = require('../electron/fileDigest.cjs');
  const zipHash = await sha256File(zipFile);
  if (zipHash !== RUNTIME_ZIP_SHA256) {
    try {
      fs.unlinkSync(zipFile);
    } catch {}
    throw new Error(`بصمة أرشيف المحرك مش مطابقة: ${zipHash}`);
  }
  extract(zipFile, OUT_DIR);
  if (!fs.existsSync(SERVER_EXE)) {
    throw new Error('llama-server.exe is missing after extraction');
  }
  const files = fs.readdirSync(OUT_DIR);
  const total = files.reduce((sum, name) => {
    try {
      return sum + fs.statSync(path.join(OUT_DIR, name)).size;
    } catch {
      return sum;
    }
  }, 0);
  console.log(`[ai-runtime] ready: ${files.length} files, ${Math.round(total / 1048576)} MB`);
};

// تشغيل مباشر: node scripts/prepare-ai-runtime.cjs (بيستدعاه npm run build قبل البناء)
if (require.main === module) {
  module.exports().catch((err) => {
    console.error('[ai-runtime] failed:', (err && err.message) || err);
    process.exit(1);
  });
}
