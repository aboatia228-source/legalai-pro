// تنسيق موحّد للتواريخ في كل الشاشات بنفس صيغة الواجهة (ar-EG).
// بياخد ISO كامل أو تاريخ يوم فقط (YYYY-MM-DD) ويرجّع ١٦‏/١٢‏/٢٠٢٦.
export function formatDateAr(value?: string | number | Date | null): string {
  if (value === undefined || value === null || value === '') return '—';
  const raw = typeof value === 'string' ? value.trim() : value;
  const date =
    typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw)
      ? new Date(`${raw}T00:00:00`)
      : new Date(raw as any);
  if (Number.isNaN(date.getTime())) return String(raw);
  return date.toLocaleDateString('ar-EG', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function formatDateTimeAr(value?: string | number | Date | null): string {
  if (value === undefined || value === null || value === '') return '—';
  const date = new Date(value as any);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('ar-EG', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
