/**
 * الكود التعريفي اللي بيتطبع على الورق والملفات: نوع السجل + رقمه الدائم +
 * رقم تحقق. مفيش أي بيانات موكل جواه — المكتب هو اللي بيحلّه ويرد باللي
 * دور الجهاز يقدر يشوفه.
 */
export type RecordCodeType = 'C' | 'K' | 'S' | 'D' | 'X' | 'B' | 'N' | 'F';

export const RECORD_CODE_TYPES: Record<RecordCodeType, string> = {
  C: 'موكل',
  K: 'قضية',
  S: 'جلسة',
  D: 'مستند',
  X: 'إعلان أو تنفيذ',
  B: 'إعارة مستند',
  N: 'ملاحظة',
  F: 'سند مالي',
};

export const RECORD_CODE_PREFIX = 'LAI1';
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** رقم تحقق Luhn على 36 رمزاً (أرقام وحروف كبيرة). */
export function luhnMod36(payload: string): string {
  const clean = payload.toUpperCase().replace(/[^0-9A-Z]/g, '');
  let factor = 2;
  let sum = 0;
  const n = ALPHABET.length;
  for (let i = clean.length - 1; i >= 0; i -= 1) {
    const codePoint = ALPHABET.indexOf(clean[i]);
    if (codePoint < 0) continue;
    let addend = factor * codePoint;
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / n) + (addend % n);
    sum += addend;
  }
  const remainder = sum % n;
  const check = (n - remainder) % n;
  return ALPHABET[check];
}

export interface RecordCode {
  type: RecordCodeType;
  number: string;
  check: string;
}

/** الكود اللي بيتطبع: LAI1|K|1452|7 */
export function buildRecordCode(type: RecordCodeType, number: string): string {
  const digits = String(number || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  const body = `${RECORD_CODE_PREFIX}${type}${digits}`;
  return `${RECORD_CODE_PREFIX}|${type}|${digits}|${luhnMod36(body)}`;
}

export type RecordCodeParse =
  | { ok: true; code: RecordCode }
  | { ok: false; error: 'BAD_FORMAT' | 'BAD_TYPE' | 'BAD_CHECK' };

export function parseRecordCode(raw: string): RecordCodeParse {
  const text = String(raw || '').trim().toUpperCase();
  const parts = text.split('|');
  if (parts.length !== 4 || parts[0] !== RECORD_CODE_PREFIX) return { ok: false, error: 'BAD_FORMAT' };
  const [, type, number, check] = parts;
  if (!(type in RECORD_CODE_TYPES)) return { ok: false, error: 'BAD_TYPE' };
  if (!number || check.length !== 1) return { ok: false, error: 'BAD_FORMAT' };
  const expected = luhnMod36(`${RECORD_CODE_PREFIX}${type}${number}`);
  if (expected !== check) return { ok: false, error: 'BAD_CHECK' };
  return { ok: true, code: { type: type as RecordCodeType, number, check } };
}
