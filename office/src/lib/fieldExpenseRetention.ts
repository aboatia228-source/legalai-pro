/**
 * تنظيف المصروفات الميدانية على التليفون: مسحة واحدة كل أسبوع.
 *
 * القاعدة اللي المستخدم قالها: المصروف الميداني بيتسجل على التليفون وبيضاف
 * لمالية المكتب، ومالية المكتب بتفضل للأبد. على التليفون بيتشال تلقائيًا كل
 * أسبوع — إلا الصف اللي المكتب ما أكّدوش، فده بيفضل عشان ما يضيعش شغل أوفلاين.
 *
 * ممنوع تمامًا: ما بنبعتش للمكتب أي حذف (مفيش tombstone)، والمكتب مش بيتلمس.
 * وبنفتكر اللي اتمسح محليًا عشان السحب ما يرجّعهوش تاني.
 */
import type { FinanceTransaction } from '../types';

export const FIELD_PURGE_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
const LAST_KEY = 'legalai_field_purge_last';
const IDS_KEY = 'legalai_field_purge_ids';
const MAX_IDS = 2000;

const store = () => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** الصفوف اللي اتمسحت محليًا — السحب بيتخطاها. */
export function readPurgedFieldIds(): Set<string> {
  const s = store();
  if (!s) return new Set();
  try {
    const raw = s.getItem(IDS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.map(String) : []);
  } catch {
    return new Set();
  }
}

export function isFieldExpense(row: any): boolean {
  return String(row?.scope || '').toLowerCase().includes('field');
}

/**
 * المكتب أكّد الصف؟ المصروف اللي المكتب استلمه بيرجع في السحب وعليه
 * approval_status=approved (أو نسخة أحدث من 1، أو المكتب هو اللي كتبه).
 * اللي لسه ما وصلش المكتب بيبقى نسخته 1 ومن غير ختم المكتب.
 */
export function isConfirmedByOffice(row: any): boolean {
  if (!row) return false;
  // المكتب خد الصف في دفعة ناجحة (ختم محلي وقت الرفع). المحامي بيبعت
  // ومابيستقبلش، فمفيش رد بيرجعله يقول «اتأكد» — والختم ده هو الدليل.
  if (row?.office_received_at || row?.officeReceivedAt) return true;
  const status = String(row?.approval_status || row?.approvalStatus || '').toLowerCase();
  if (status === 'approved') return true;
  const version = Number(row?.version || 0);
  if (version > 1) return true;
  const writer = String(row?.updated_by_device || row?.created_by_device || '').toLowerCase();
  return writer === 'office';
}

export interface SweepResult {
  rows: FinanceTransaction[];
  purged: string[];
  ran: boolean;
  nextDueAt: number | null;
}

/**
 * مسحة الأسبوع. بترجع الصفوف اللي تفضل على الجهاز.
 * أول تشغيل بيسجّل البداية بس (عشان ما نمسحش بيانات أول ما يفتح).
 */
export function runFieldExpenseSweep(rows: FinanceTransaction[], now = Date.now()): SweepResult {
  const list = Array.isArray(rows) ? rows : [];
  const s = store();
  if (!s) return { rows: list, purged: [], ran: false, nextDueAt: null };
  let last = 0;
  try { last = Number(s.getItem(LAST_KEY) || 0) || 0; } catch { last = 0; }
  // مفيش صفوف ميدانية على الجهاز؟ ما بنسجّلش «مسحة حصلت» — وإلا أول فتح
  // والقائمة لسه بتتحمّل بيحرق المسحة، والصفوف اللي توصل بعدها تفضل للأبد.
  if (!list.some((row) => isFieldExpense(row))) {
    return { rows: list, purged: [], ran: false, nextDueAt: last ? last + FIELD_PURGE_INTERVAL_MS : now + FIELD_PURGE_INTERVAL_MS };
  }
  if (!last) {
    try { s.setItem(LAST_KEY, String(now)); } catch { /* ignore */ }
    return { rows: list, purged: [], ran: false, nextDueAt: now + FIELD_PURGE_INTERVAL_MS };
  }
  if (now - last < FIELD_PURGE_INTERVAL_MS) {
    return { rows: list, purged: [], ran: false, nextDueAt: last + FIELD_PURGE_INTERVAL_MS };
  }
  const purgedIds: string[] = [];
  const kept = list.filter((row) => {
    if (!isFieldExpense(row)) return true;
    if (!isConfirmedByOffice(row)) return true; // ما اتبعتش/ما اتأكدش: يفضل
    const id = String((row as any)?.id || '');
    if (id) purgedIds.push(id);
    return false;
  });
  try {
    const previous = Array.from(readPurgedFieldIds());
    const next = Array.from(new Set([...previous, ...purgedIds])).slice(-MAX_IDS);
    s.setItem(IDS_KEY, JSON.stringify(next));
    s.setItem(LAST_KEY, String(now));
  } catch {
    /* ignore */
  }
  return { rows: kept, purged: purgedIds, ran: true, nextDueAt: now + FIELD_PURGE_INTERVAL_MS };
}

/** الصفوف الجاية من المكتب: بنستبعد اللي اتمسح محليًا عشان ما يرجعش. */
export function dropLocallyPurged<T extends Record<string, any>>(rows: T[]): T[] {
  const purged = readPurgedFieldIds();
  if (purged.size === 0 || !Array.isArray(rows)) return rows;
  return rows.filter((row) => !purged.has(String(row?.id || '')));
}
