import React, { useEffect, useState } from 'react';
import { formatDateTime, formatNumber } from '../lib/format';
import { ClipboardCheck, Copy, RefreshCw, Stethoscope } from 'lucide-react';
import { formatSyncDiagnostic, readSyncDiagnostic, type SyncDiagnostic } from '../lib/syncDiagnostics';

interface Props {
  /** إعادة قراءة التقرير لما المزامنة تخلص. */
  refreshToken?: string | number;
}

/**
 * تقرير آخر مزامنة: بيورّي الطلب والرد والأعداد على الجهاز والمكتب،
 * عشان أي فرق بين الشاشتين يبان بالأرقام بدل التخمين.
 */
export const SyncDiagnosticCard: React.FC<Props> = ({ refreshToken }) => {
  const [report, setReport] = useState<SyncDiagnostic | null>(() => readSyncDiagnostic());
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setReport(readSyncDiagnostic());
  }, [refreshToken]);

  const text = formatSyncDiagnostic(report);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/60 p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200 flex items-center justify-center">
            <Stethoscope className="w-5 h-5" />
          </span>
          <div>
            <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">تقرير آخر مزامنة</h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              أرقام الطلب والرد والأعداد على التليفون والمكتب
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200"
          >
            {open ? 'إخفاء' : 'عرض'}
          </button>
          <button
            type="button"
            onClick={() => setReport(readSyncDiagnostic())}
            className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200"
            title="تحديث التقرير"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void copy()}
            className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-600 text-white flex items-center gap-1.5"
          >
            {copied ? <ClipboardCheck className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'اتنسخ' : 'نسخ التقرير'}
          </button>
        </div>
      </div>

      {report && (
        <p className="text-[11px] text-slate-600 dark:text-slate-300">
          المكتب: <strong>{report.hubVersion || 'غير معروف'}</strong>
          {report.hubStartedAt ? ` — شغال من ${formatDateTime(new Date(report.hubStartedAt))}` : ''}
          {report.aborted ? ' — الرد اتقطع' : ''}
        </p>
      )}

      {open && (
        <pre
          dir="rtl"
          className="text-[11px] leading-relaxed whitespace-pre-wrap break-words bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-white/10 rounded-xl p-3 max-h-80 overflow-auto text-slate-800 dark:text-slate-100"
        >
          {text}
        </pre>
      )}
    </div>
  );
};

export default SyncDiagnosticCard;
