#!/usr/bin/env node
/**
 * بوابة: الباركود الوحيد في البرنامج هو QR الربط.
 *
 * تصنيف الباركود للقضايا والمستندات اتشال نهائيًا. أي إشارة لباركود قضية أو
 * مستند أو تصنيف بالباركود = عودة للعيب، والفحص بيفشل.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'build', 'release', '.git', 'android'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|cjs|mjs|js|java)$/.test(entry.name)) out.push(full);
  }
  return out;
};
const files = [...walk(path.join(root, 'src')), ...walk(path.join(root, 'electron')), ...walk(path.join(root, 'scripts'))];
const ALLOWED = new Set([
  path.join(root, 'src/lib/pairingScan.ts'),
  path.join(root, 'src/lib/pairingQr.ts'),
  path.join(root, 'src/lib/pairingFill.ts'),
  path.join(root, 'scripts/verify-barcode-home.mjs'),
]);
const FORBIDDEN = [
  /caseBarcode|documentBarcode|barcodeTaxonomy|barcode_type|barcodeType/i,
  /باركود\s*(القضي[ةه]|المستند|الملف)/,
  /barcode.*(case|document)/i,
];
const failures = [];
for (const file of files) {
  if (ALLOWED.has(file)) continue;
  const src = fs.readFileSync(file, 'utf-8');
  for (const re of FORBIDDEN) {
    if (re.test(src)) failures.push(`${path.relative(root, file)} — ${re}`);
  }
}
const scannerPlugin = path.join(root, 'android/app/src/main/java/com/legalai/lawyerpro/main/BarcodeScannerPlugin.java');
if (!fs.existsSync(scannerPlugin)) failures.push('سكانر الـQR النيتف مش موجود (BarcodeScannerPlugin.java)');
if (failures.length) {
  for (const f of failures) console.log(`FAIL  ${f}`);
  console.log(`FAIL  ${failures.length} إشارة لباركود غير QR الربط`);
  process.exit(1);
}
console.log(`PASS  ${files.length} ملف: مفيش باركود قضايا أو مستندات — الباركود الوحيد هو QR الربط`);
