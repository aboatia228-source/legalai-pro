'use strict';
/**
 * عملية النسخة الاحتياطية: بتشتغل لوحدها (ELECTRON_RUN_AS_NODE) عشان النافذة
 * ما تتجمدش. بتاخد المفاتيح من الأب على stdin (مش على سطر الأوامر)، وبتطبع
 * تقدّم كل شوية ونتيجة في الآخر.
 */
const fs = require('node:fs');
const { snapshot, verifySnapshot } = require('./backupSnapshot.cjs');
const { manifestMac } = require('./backupCrypto.cjs');
const { zipFromDirectory, expandZipSafely } = require('./backupZipWin.cjs');

const say = (value) => { process.stdout.write(JSON.stringify(value) + '\n'); };

function readJob() {
  return new Promise((resolve, reject) => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { raw += chunk; });
    process.stdin.on('end', () => { try { resolve(JSON.parse(raw)); } catch (e) { reject(e); } });
    process.stdin.on('error', reject);
  });
}

(async () => {
  const job = await readJob();
  const keys = job.keys || {};
  const unseal = (sealed) => {
    const hex = keys[Buffer.from(sealed).toString('base64')];
    if (!hex) throw new Error('مفتاح قراءة بيانات التطبيق غير متاح.');
    return hex;
  };
  const archiveKey = () => Buffer.from(String(job.archiveKeyHex || ''), 'hex');
  const signed = (body, expected) => manifestMac(archiveKey, body, expected);
  const started = Date.now();
  try {
    say({ type: 'progress', phase: 'copy', files: 0, total: 0 });
    const copyStart = Date.now();
    const manifest = await snapshot(job.appData, job.stage, unseal, {}, signed, {
      onProgress: (p) => say({ type: 'progress', ...p }),
      shouldCancel: () => false,
    });
    const copyMs = Date.now() - copyStart;

    say({ type: 'progress', phase: 'compress' });
    const zipStart = Date.now();
    const bytes = await zipFromDirectory(job.stage, job.outPath);
    const zipMs = Date.now() - zipStart;

    say({ type: 'progress', phase: 'verify' });
    const verifyStart = Date.now();
    const verifyDir = fs.mkdtempSync(require('node:path').join(job.work, 'verify-'));
    await expandZipSafely(job.outPath, verifyDir);
    verifySnapshot(verifyDir, unseal, signed);
    fs.rmSync(verifyDir, { recursive: true, force: true });
    const verifyMs = Date.now() - verifyStart;

    say({
      type: 'result',
      bytes,
      counts: manifest.editions.find((e) => e.counts)?.counts || null,
      editions: manifest.editions.map((e) => ({ name: e.name, counts: e.counts, files: e.inventory.files.length })),
      ms: { copy: copyMs, zip: zipMs, verify: verifyMs, total: Date.now() - started },
    });
  } catch (error) {
    say({ type: 'error', message: String((error && error.message) || error) });
    process.exitCode = 1;
  }
})();
