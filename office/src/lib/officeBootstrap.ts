/**
 * قرار الإقلاع: من فين بتتحمّل السجلات على جهاز المكتب.
 *
 * القاعدة اللي الليلة دي علّمتنا إياها: مخزن المكتب هو المصدر الوحيد للسجلات،
 * والمخزن المحلي المشفر (MasterStorage) بقى ملف قديم بيتقري مرة واحدة بس —
 * وبس لو مخزن المكتب فاضي. قبل كده كان في مخزنين، وأي اختلاف بينهم كان بيبان
 * كأن البيانات ضاعت.
 */

/** السجلات بس — من غير إعدادات ولا أجهزة ولا توكنات. */
const RECORD_KEYS = [
  'clients',
  'cases',
  'sessions',
  'hearings',
  'documents',
  'notes',
  'financeTransactions',
  'executions',
  'borrowings',
  'archive',
  'reviewCases',
  'audioNotes',
  'audio_notes',
  'notebook_notes',
] as const;

export function countRecordRows(data: unknown): number {
  if (!data || typeof data !== 'object') return 0;
  const anyData = data as Record<string, unknown>;
  let total = 0;
  for (const key of RECORD_KEYS) {
    const list = anyData[key];
    if (Array.isArray(list)) total += list.length;
  }
  return total;
}

export type BootstrapSource = 'hub' | 'migrate-local' | 'empty';

/**
 * - hub: مخزن المكتب فيه سجلات → هو المصدر، والمحلي مايتقراش.
 * - migrate-local: مخزن المكتب فاضي والمحلي فيه سجلات → ترحيل مرة واحدة
 *   (نسخة المحلي بتتحفظ جانبًا، وبعدها بيترفع للمكتب).
 * - empty: الاتنين فاضيين → مفيش حاجة تتحمّل.
 */
export function decideBootstrap(hubRows: number, localRows: number): BootstrapSource {
  const hub = Number.isFinite(hubRows) ? Math.max(0, Math.trunc(hubRows)) : 0;
  const local = Number.isFinite(localRows) ? Math.max(0, Math.trunc(localRows)) : 0;
  if (hub > 0) return 'hub';
  if (local > 0) return 'migrate-local';
  return 'empty';
}
