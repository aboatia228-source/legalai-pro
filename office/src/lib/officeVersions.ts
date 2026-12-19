/**
 * سياسة الدفع: الجهاز المربوط مايدفعش نسخة كاملة من كل حاجة كل مرة.
 *
 * المشكلة اللي حصلت: التليفون كان بيبعت نسخته المحلية كلها في كل مزامنة، فأي
 * نسخة قديمة أو غلط عنده كانت بتغلب نسخة المكتب لو وقتها أحدث. الحل: بنسجّل
 * «نسخة المكتب» اللي وصلت للجهاز لكل سجل، والسجل مايتدفعش تاني إلا لو المستخدم
 * عدّله على الجهاز فعلًا (وقت تحديثه بقى مختلف عن اللي وصل من المكتب).
 */

export interface OfficeVersionEntry {
  /** وقت تحديث السجل كما وصل من المكتب. */
  at: string;
  /** رقم نسخة السجل على المكتب. */
  v: number;
}

export type OfficeVersions = Record<string, Record<string, OfficeVersionEntry>>;

const STORAGE_KEY = 'legalai_office_versions';

function readAll(): OfficeVersions {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as OfficeVersions) : {};
  } catch {
    return {};
  }
}

function writeAll(versions: OfficeVersions): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(versions));
  } catch {
    /* best effort */
  }
}

function rowTime(row: any): string {
  const raw = row?.updated_at ?? row?.updatedAt ?? '';
  if (typeof raw === 'number') return new Date(raw).toISOString();
  return String(raw || '');
}

const COLLECTIONS = [
  'clients',
  'cases',
  'sessions',
  'hearings',
  'documents',
  'archive',
  'executions',
  'borrowings',
  'notes',
  'audioNotes',
  'audio_notes',
  'reviewCases',
  'review_cases',
  'financeTransactions',
];

/** بيتنادى بعد كل سحبة: بيسجّل نسخة المكتب لكل سجل وصل. */
export function recordOfficeVersions(payload: any): void {
  if (!payload || typeof payload !== 'object') return;
  const versions = readAll();
  for (const key of COLLECTIONS) {
    const list = Array.isArray(payload[key]) ? payload[key] : null;
    if (!list) continue;
    const bucket = versions[key] || {};
    for (const row of list) {
      const id = String(row?.id || row?.uuid || '').trim();
      if (!id) continue;
      bucket[id] = { at: rowTime(row), v: Number(row?.version) > 0 ? Math.floor(Number(row.version)) : 0 };
    }
    versions[key] = bucket;
  }
  writeAll(versions);
}

/**
 * بيرجّع السجلات اللي فعلاً اتغيرت على الجهاز. السجل اللي لسه بنفس نسخة
 * المكتب مايتدفعش، حتى لو وقت تحديثه قديم أو غريب.
 */
export function filterPushable<T extends Record<string, any>>(collection: string, rows: T[]): T[] {
  if (!Array.isArray(rows)) return [];
  const versions = readAll()[collection];
  if (!versions) return rows;
  return rows.filter((row) => {
    const id = String(row?.id || row?.uuid || '').trim();
    if (!id) return true;
    const officeVersion = versions[id];
    if (officeVersion === undefined) return true; // سجل جديد على المكتب
    return rowTime(row) !== officeVersion.at;
  });
}

/**
 * السجلات اللي هتتدفع، ومعاها رقم نسخة أعلى من نسخة المكتب.
 *
 * ده اللي بيفرّق بين تعديل حقيقي على الجهاز ونسخة قديمة: التعديل بياخد
 * نسخة أحدث فيتقبل، والنسخة القديمة اللي معندهاش نسخة أحدث بتتحفظ للمراجعة.
 */
export function withBumpedVersion<T extends Record<string, any>>(collection: string, rows: T[]): T[] {
  const pushable = filterPushable(collection, rows);
  const versions = readAll()[collection] || {};
  return pushable.map((row) => {
    const id = String(row?.id || row?.uuid || '').trim();
    const officeVersion = id ? versions[id] : undefined;
    const base = officeVersion?.v || 0;
    return { ...row, version: base + 1 };
  });
}

/** للاختبار والتشخيص: كام سجل متسجل لكل نوع. */
export function officeVersionCounts(): Record<string, number> {
  const versions = readAll();
  const out: Record<string, number> = {};
  for (const key of Object.keys(versions)) out[key] = Object.keys(versions[key] || {}).length;
  return out;
}

export function clearOfficeVersions(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * أساس التعديل اللي الجهاز بيدفعه مع كل صف (__base): نسخة المكتب اللي المستخدم
 * عدّل منها. المكتب بيحسب بيها الحقول اللي اتغيّرت فعلاً، فمابيخلطش بين حقل
 * عدّله الجهاز وحقل جه قديم بس.
 *
 * بنحفظ نسخة مختصرة: كل الحقول ما عدا الحقول التقيلة (بايتات مستندات) والحقول
 * المحسوبة، عشان التخزين يفضل صغير والفرق يبقى على القيم بس.
 */
const BASE_STORAGE_KEY = 'legalai_office_base_rows';

type BaseRows = Record<string, Record<string, Record<string, any>>>;

function readBases(): BaseRows {
  try {
    const raw = localStorage.getItem(BASE_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? (parsed as BaseRows) : {};
  } catch {
    return {};
  }
}

function writeBases(bases: BaseRows): void {
  try {
    localStorage.setItem(BASE_STORAGE_KEY, JSON.stringify(bases));
  } catch {
    /* best effort */
  }
}

function compactRow(row: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(row || {})) {
    if (typeof value === 'string' && value.length > 2000) continue;
    if (/(base64|blob|dataUrl|thumbnail)/i.test(key)) continue;
    if (key === '__base' || key === '_base') continue;
    out[key] = value;
  }
  return out;
}

/** بعد كل سحب: بنحفظ نسخة المكتب لكل سجل، وهي اللي هتتبعت كأساس في الدفع. */
export function recordOfficeBaseRows(payload: any): void {
  if (!payload || typeof payload !== 'object') return;
  const bases = readBases();
  for (const [key, value] of Object.entries(payload)) {
    if (!Array.isArray(value)) continue;
    const bucket = bases[key] || {};
    for (const row of value as any[]) {
      const id = String(row?.id || row?.uuid || '').trim();
      if (!id) continue;
      bucket[id] = compactRow(row);
    }
    bases[key] = bucket;
  }
  writeBases(bases);
}

/** بيضيف __base للصفوف اللي عندنا لها نسخة مكتب — من غيره مفيش دمج حقل بحقل. */
export function attachBaseRows<T extends Record<string, any>>(collection: string, rows: T[]): T[] {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const bucket = readBases()[collection];
  if (!bucket) return rows;
  return rows.map((row) => {
    const id = String((row as any)?.id || '').trim();
    const base = id ? bucket[id] : null;
    return base ? ({ ...row, __base: base } as T) : row;
  });
}
