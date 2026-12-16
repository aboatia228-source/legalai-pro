// تنسيق موحّد للتواريخ في كل الشاشات. الشكل واحد في البرنامج كله: يوم/شهر/سنة
// بأرقام غربية (16/12/2026)، زي ما المستخدم قرر — والورقة زي الشاشة.
import { formatDate as fmtDate, formatDateTime as fmtDateTime } from './format';

const EMPTY = '—';

export function formatDateAr(value?: string | number | Date | null): string {
  if (value === undefined || value === null || value === '') return EMPTY;
  const raw = typeof value === 'string' ? value.trim() : value;
  if (raw === '') return EMPTY;
  const date = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00`) : new Date(raw as any);
  if (Number.isNaN(date.getTime())) return fmtDate(String(raw)) || String(raw);
  return fmtDate(date);
}

export function formatDateTimeAr(value?: string | number | Date | null): string {
  if (value === undefined || value === null || value === '') return EMPTY;
  const date = new Date(value as any);
  if (Number.isNaN(date.getTime())) return String(value);
  return fmtDateTime(date);
}
