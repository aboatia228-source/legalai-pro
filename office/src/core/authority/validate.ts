/**
 * بوابة السجل قبل ما يتخزن.
 *
 * السجل اللي مالوش معرّف بيتخزن، وبعد كده كل دمج بيدوّر بالمعرّف فمابيلاقيهوش:
 * يختفي في أول مزامنة من غير رسالة. السجل ده بيترفض هنا باسم واضح، وبيتبعت
 * في الرد كعدّاد وأسباب — الرفض بيبان، مش بيتخفي.
 */
export type RejectReason = 'not-an-object' | 'missing-id' | 'empty-id' | 'id-not-text';

export interface RejectedRecord {
  collection: string;
  reason: RejectReason;
  /** للتعريف بس: أول حقل اسم موجود في السجل المرفوض */
  label: string;
}

export function validateRecord(collection: string, row: unknown): RejectedRecord | null {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    return { collection, reason: 'not-an-object', label: '' };
  }
  const anyRow = row as Record<string, unknown>;
  const rawId = anyRow.id;
  const label = String(anyRow.name ?? anyRow.title ?? anyRow.client_name ?? anyRow.description ?? '');
  if (rawId === undefined || rawId === null) return { collection, reason: 'missing-id', label };
  if (typeof rawId !== 'string') return { collection, reason: 'id-not-text', label };
  if (!rawId.trim()) return { collection, reason: 'empty-id', label };
  return null;
}

/** بيفصل السجلات المقبولة عن المرفوضة، وبيحافظ على ترتيب اللي اتقبل. */
export function partitionRecords(collection: string, rows: unknown): { accepted: any[]; rejected: RejectedRecord[] } {
  const accepted: any[] = [];
  const rejected: RejectedRecord[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const problem = validateRecord(collection, row);
    if (problem) rejected.push(problem);
    else accepted.push(row);
  }
  return { accepted, rejected };
}
