'use strict';
/**
 * النسخة المحمولة: أرشيف واحد فيه البيانات والمستندات، مقفول بعبارة مرور
 * بيحددها صاحب المكتب.
 *
 * - مفيش DPAPI ولا أي حاجة مربوطة بجهاز أو حساب ويندوز: المفتاح بيتولد من
 *   عبارة المرور نفسها (scrypt) ويفتح على أي جهاز.
 * - مفيش عبارة مرور مخزّنة في أي صورة تسمح للتطبيق يفتح الأرشيف لوحده.
 * - لو العبارة اتنسيت، الأرشيف ما بيتفتحش — لا بإحنا ولا بغيره.
 */
const fs = require('node:fs');
const crypto = require('node:crypto');

const MAGIC = Buffer.from('LAIPPORT1');
const VERSION = 1;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const LOG_N = 15; // scrypt N = 2^15
const BLOCK = 1024 * 1024;

function deriveKey(passphrase, salt) {
  const phrase = String(passphrase || '');
  if (phrase.length < 12) throw new Error('عبارة المرور لازم تكون 12 حرفًا على الأقل.');
  return crypto.scryptSync(phrase.normalize('NFKC'), salt, KEY_BYTES, { N: 1 << LOG_N, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
}

/** بيقفل ملف ZIP في أرشيف محمول. */
async function seal({ zipPath, outPath, passphrase, onProgress, shouldCancel }) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const key = deriveKey(passphrase, salt);
  try {
    const header = Buffer.concat([MAGIC, Buffer.from([VERSION, LOG_N, 8, 1]), salt, iv]);
    const input = fs.openSync(zipPath, 'r');
    const output = fs.openSync(outPath, 'wx', 0o600);
    try {
      fs.writeSync(output, header);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const total = fs.fstatSync(input).size;
      const buffer = Buffer.allocUnsafe(BLOCK);
      let done = 0;
      for (;;) {
        if (shouldCancel?.()) throw new Error('اتلغت النسخة.');
        const read = fs.readSync(input, buffer, 0, buffer.length, null);
        if (!read) break;
        const chunk = cipher.update(buffer.subarray(0, read));
        if (chunk.length) fs.writeSync(output, chunk);
        done += read;
        onProgress?.({ phase: 'encrypt', bytes: done, total });
        await new Promise((resolve) => setImmediate(resolve));
      }
      const tail = cipher.final();
      if (tail.length) fs.writeSync(output, tail);
      fs.writeSync(output, cipher.getAuthTag());
    } finally {
      fs.closeSync(input);
      fs.closeSync(output);
    }
    return { bytes: fs.statSync(outPath).size };
  } finally {
    key.fill(0);
  }
}

/** بيفتح الأرشيف المحمول ويرجّع ZIP على القرص. عبارة غلط = فشل واضح. */
async function open({ archivePath, outPath, passphrase, onProgress, shouldCancel }) {
  const fd = fs.openSync(archivePath, 'r');
  try {
    const head = Buffer.alloc(MAGIC.length + 4 + SALT_BYTES + IV_BYTES);
    const readHead = fs.readSync(fd, head, 0, head.length, 0);
    if (readHead !== head.length || !head.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new Error('الملف ده مش نسخة محمولة من Legal AI Pro.');
    }
    const version = head[MAGIC.length];
    if (version !== VERSION) throw new Error('نسخة الأرشيف غير مدعومة.');
    const salt = head.subarray(MAGIC.length + 4, MAGIC.length + 4 + SALT_BYTES);
    const iv = head.subarray(MAGIC.length + 4 + SALT_BYTES, MAGIC.length + 4 + SALT_BYTES + IV_BYTES);
    const key = deriveKey(passphrase, salt);
    try {
      const size = fs.fstatSync(fd).size;
      const bodyStart = head.length;
      const bodyLength = size - bodyStart - TAG_BYTES;
      if (bodyLength <= 0) throw new Error('الأرشيف ناقص.');
      const tag = Buffer.alloc(TAG_BYTES);
      fs.readSync(fd, tag, 0, TAG_BYTES, size - TAG_BYTES);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const output = fs.openSync(outPath, 'wx', 0o600);
      try {
        const buffer = Buffer.allocUnsafe(BLOCK);
        let position = bodyStart;
        while (position < bodyStart + bodyLength) {
          if (shouldCancel?.()) throw new Error('اتلغت الاستعادة.');
          const want = Math.min(BLOCK, bodyStart + bodyLength - position);
          const read = fs.readSync(fd, buffer, 0, want, position);
          if (!read) break;
          position += read;
          const chunk = decipher.update(buffer.subarray(0, read));
          if (chunk.length) fs.writeSync(output, chunk);
          onProgress?.({ phase: 'decrypt', bytes: position - bodyStart, total: bodyLength });
          await new Promise((resolve) => setImmediate(resolve));
        }
        const tail = decipher.final();
        if (tail.length) fs.writeSync(output, tail);
      } finally {
        fs.closeSync(output);
      }
    } catch (error) {
      try { fs.rmSync(outPath, { force: true }); } catch { /* اتمسح */ }
      if (/unable to authenticate|bad decrypt/i.test(String(error && error.message))) {
        throw new Error('عبارة المرور غلط، أو الملف اتغيّر. مش ممكن فتح النسخة.');
      }
      throw error;
    } finally {
      key.fill(0);
    }
    return { bytes: fs.statSync(outPath).size };
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { seal, open, MAGIC, VERSION };
