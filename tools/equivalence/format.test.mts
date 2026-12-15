import { formatNumber, formatMoney, formatDate, westernDigits } from '../../src/lib/format';
let failures = 0;
const check = (n: string, ok: boolean, d?: unknown) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };
check('thousands separator is a comma', formatNumber(1234567.5) === '1,234,567.5', formatNumber(1234567.5));
check('no trailing decimals on a whole number', formatNumber(1234) === '1,234', formatNumber(1234));
check('two decimals kept', formatNumber(1234.25) === '1,234.25', formatNumber(1234.25));
check('negative money keeps its sign', formatNumber(-1234.5) === '-1,234.5', formatNumber(-1234.5));
check('a text amount is read', formatNumber('2500') === '2,500', formatNumber('2500'));
check('garbage counts as zero', formatNumber('غير رقم') === '0', formatNumber('غير رقم'));
check('Arabic-Indic input becomes Western', westernDigits('١٢٣٤') === '1234', westernDigits('١٢٣٤'));
check('Arabic decimal separator becomes a point', westernDigits('١٢٣٫٥') === '123.5', westernDigits('١٢٣٫٥'));
check('money carries the currency', formatMoney(1500) === '1,500 ج.م', formatMoney(1500));
check('a date is day/month/year in Western digits', formatDate('2026-12-16') === '16/12/2026', formatDate('2026-12-16'));
check('a date already in Arabic digits is converted', formatDate('٢٠٢٦-١٢-١٦') === '16/12/2026', formatDate('٢٠٢٦-١٢-١٦'));
check('an empty date is empty, not "Invalid Date"', formatDate('') === '', formatDate(''));
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;

// مفيش شاشة بتنسّق لوحدها: صفر استخدام لـtoLocale* في الواجهة بعد النهاردة.
import fsMod from 'node:fs';
import pathMod from 'node:path';
const walk = (dir: string, out: string[] = []): string[] => {
  for (const entry of fsMod.readdirSync(dir, { withFileTypes: true })) {
    const full = pathMod.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
};
const offenders = walk('/downloads/legalai-local-reminders/src')
  .filter((f) => !f.endsWith('/src/lib/format.ts'))
  .filter((f) => /\.toLocale(String|DateString|TimeString)\(/.test(fsMod.readFileSync(f, 'utf8')));
check('no screen formats numbers or dates on its own', offenders.length === 0, offenders.map((f) => f.replace('/downloads/legalai-local-reminders/', '')));
console.log(failures === 0 ? 'ALL PASS (with sweep)' : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
