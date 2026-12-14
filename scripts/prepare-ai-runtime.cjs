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
  if (process.platform === 'win32') {
    const script = `Expand-Archive -LiteralPath '${zipFile}' -DestinationPath '${destDir}' -Force`;
    const result = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
      stdio: 'inherit',
    });
    if (result.status !== 0) throw new Error('Expand-Archive failed');
    return;
  }
  const result = spawnSync('unzip', ['-o', zipFile, '-d', destDir], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('unzip failed');
}

module.exports = async function prepareAiRuntime() {
  if (process.platform !== 'win32' && process.env.LEGALAI_FORCE_AI_RUNTIME !== '1') {
    console.log('[ai-runtime] skipped: the bundled engine is a Windows build');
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
  console.log('[ai-runtime] extracting into', OUT_DIR);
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
