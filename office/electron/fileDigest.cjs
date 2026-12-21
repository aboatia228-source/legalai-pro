/**
 * بصمة ملف — مكان واحد للاتنين: قراءة الملف كامل (متزامن) أو بالتدفق (غير متزامن).
 * متزامن للجرد القصير، وغير متزامن للملفات الكبيرة زي الموديلات.
 */
const crypto = require('crypto');
const fs = require('fs');

function sha256FileSync(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

module.exports = { sha256File, sha256FileSync };
