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

export type BootstrapSource = 'hub' | 'empty';

/**
 * - hub: مخزن المكتب فيه سجلات → هو المصدر الوحيد.
 * - empty: المخزن فاضي → مفيش حاجة بتتحمّل، والبرنامج بيبدأ فاضي.
 * (ترحيل المخزن المحلي اتشال بقرار المستخدم: مفيش قراءة لبيانات قديمة.)
 */
export function decideBootstrap(hubRows: number): BootstrapSource {
  const hub = Number.isFinite(hubRows) ? Math.max(0, Math.trunc(hubRows)) : 0;
  return hub > 0 ? 'hub' : 'empty';
}
