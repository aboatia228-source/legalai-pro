import React, { useState } from 'react';
import { History, ChevronDown, ChevronUp, User, Smartphone, Clock } from 'lucide-react';

export interface RecordHistoryEntry {
  at: string;
  uid: string;
  deviceId: string;
  action: 'created' | 'updated' | 'approved-incoming' | 'approved-existing';
  version: number;
}

interface Props {
  record?: {
    history?: RecordHistoryEntry[];
    created_by_uid?: string;
    created_by_device?: string;
    created_at?: string;
    updated_by_uid?: string;
    updated_by_device?: string;
    updated_at?: string;
    version?: number;
  } | null;
  compact?: boolean;
}

const ACTION_LABELS: Record<RecordHistoryEntry['action'], string> = {
  created: 'إنشاء',
  updated: 'تعديل',
  'approved-incoming': 'اعتماد نسخة الجهاز',
  'approved-existing': 'الإبقاء على نسخة المكتب',
};

function formatWhen(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('ar-EG', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Audit trail for one record: who created it, who changed it, when and from
 * which device. The entries travel inside the record itself (stamped by the
 * office hub), so the history is visible on every install, online or offline.
 */
export const RecordHistory: React.FC<Props> = ({ record, compact = false }) => {
  const [open, setOpen] = useState(!compact);
  const entries = Array.isArray(record?.history) ? [...record!.history!].reverse() : [];

  if (!record) return null;

  return (
    <div className="liquid-glass rounded-xl border border-slate-200/70 dark:border-white/10 p-3 text-right" dir="rtl">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 text-[11px] font-bold text-slate-200"
      >
        <span className="flex items-center gap-1.5">
          <History className="w-3.5 h-3.5 text-amber-400" />
          سجل التغييرات
          {entries.length > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-300 border border-amber-400/30">
              {entries.length}
            </span>
          )}
        </span>
        {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
      </button>

      {open && (
        <div className="mt-2 space-y-1.5">
          <div className="grid grid-cols-2 gap-2 text-[10px] text-slate-500 dark:text-slate-400">
            <span className="flex items-center gap-1">
              <User className="w-3 h-3" /> أنشأه: {record.created_by_uid || '—'}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="w-3 h-3" /> {formatWhen(record.created_at)}
            </span>
            <span className="flex items-center gap-1">
              <User className="w-3 h-3" /> آخر تعديل: {record.updated_by_uid || '—'}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="w-3 h-3" /> {formatWhen(record.updated_at)}
            </span>
          </div>

          {entries.length === 0 ? (
            <p className="text-[10px] text-slate-600 dark:text-slate-400">
              لا يوجد سجل بعد — يُسجَّل تلقائياً عند المزامنة مع جهاز المكتب.
            </p>
          ) : (
            <ul className="space-y-1 max-h-40 overflow-y-auto">
              {entries.map((entry, index) => (
                <li
                  key={`${entry.at}-${index}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/70 dark:border-white/10 bg-white/[0.02] px-2 py-1 text-[10px] text-slate-500 dark:text-slate-300"
                >
                  <span className="truncate">
                    {ACTION_LABELS[entry.action] || entry.action}
                    <span className="text-slate-600 dark:text-slate-400"> — {entry.uid || 'غير معروف'}</span>
                  </span>
                  <span className="flex items-center gap-1 text-slate-600 dark:text-slate-400 shrink-0">
                    <Smartphone className="w-3 h-3" />
                    {entry.deviceId || '—'} · v{entry.version} · {formatWhen(entry.at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
