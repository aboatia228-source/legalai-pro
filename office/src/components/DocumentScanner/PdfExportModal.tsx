import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Download, FileText, Loader2, X } from 'lucide-react';
import type { PdfExportOptions, PdfMargin, PdfPageSize, PdfQuality, ScannedPage } from '../../types/documentScanner';
import { generateHighQualityPdf, triggerBlobDownload } from '../../utils/documentScanner/pdfGenerator';
import { formatBytesArabic } from '../../utils/documentScanner/storageFormat';

interface PdfExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultFilename: string;
  pages: ScannedPage[];
  onExportPdf?: (
    pdf: { blob: Blob; sizeBytes: number; filename: string },
    options: PdfExportOptions,
    pages: ScannedPage[],
    categoryId: string
  ) => Promise<void>;
  categoryId?: string;
}

export function PdfExportModal({
  isOpen,
  onClose,
  defaultFilename,
  pages,
  onExportPdf,
  categoryId = 'general',
}: PdfExportModalProps) {
  const [filename, setFilename] = useState(defaultFilename || 'مستند-ممسوح');
  const [pageSize, setPageSize] = useState<PdfPageSize>('a4');
  const [quality, setQuality] = useState<PdfQuality>('high');
  const [margin, setMargin] = useState<PdfMargin>('small');
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSize, setLastSize] = useState<number | null>(null);

  useEffect(() => {
    if (isOpen) {
      setFilename(defaultFilename || 'مستند-ممسوح');
      setError(null);
      setLastSize(null);
    }
  }, [isOpen, defaultFilename]);

  if (!isOpen) return null;

  const handleExport = async (e: FormEvent) => {
    e.preventDefault();
    if (exporting || pages.length === 0) return;
    setExporting(true);
    setError(null);

    try {
      const options: PdfExportOptions = {
        filename: filename.trim() || 'مستند-ممسوح',
        pageSize,
        quality,
        margin,
      };
      const result = await generateHighQualityPdf(pages, options);
      if (onExportPdf) {
        await onExportPdf(result, options, pages, categoryId);
      } else {
        triggerBlobDownload(result.blob, result.filename);
      }
      setLastSize(result.sizeBytes);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'تعذر تصدير ملف PDF.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={onClose}>
      <div
        role="dialog"
        onClick={(e) => e.stopPropagation()}
        aria-modal="true"
        aria-labelledby="pdf-modal-title"
        className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-blue-700 dark:text-blue-400" />
            <h2 id="pdf-modal-title" className="font-display text-lg font-bold text-slate-900 dark:text-white">
              تصدير ملف PDF عالي الجودة
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleExport} className="mt-5 space-y-5">
          <div>
            <label htmlFor="pdf-filename" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              اسم الملف
            </label>
            <input
              id="pdf-filename"
              type="text"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              placeholder="أدخل اسم ملف PDF..."
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                مقاس الصفحة
              </label>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                {(
                  [
                    { id: 'a4', label: 'A4' },
                    { id: 'letter', label: 'Letter' },
                    { id: 'fit', label: 'تلقائي' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPageSize(opt.id)}
                    className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      pageSize === opt.id
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                الهوامش
              </label>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                {(
                  [
                    { id: 'none', label: 'بدون' },
                    { id: 'small', label: 'ضيقة' },
                    { id: 'normal', label: 'قياسية' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setMargin(opt.id)}
                    className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      margin === opt.id
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              دقة الصورة والضغط
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'high', title: 'جودة فائقة', desc: 'مثالية للطباعة والأرشفة' },
                  { id: 'balanced', title: 'متوازنة', desc: 'وضوح ممتاز وحجم مناسب' },
                  { id: 'compact', title: 'مضغوطة', desc: 'سريعة للمشاركة الفورية' },
                ] as const
              ).map((q) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setQuality(q.id)}
                  className={`rounded-lg border p-3 text-right transition-colors ${
                    quality === q.id
                      ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                      : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {q.title}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {q.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 pt-1">
            <span>
              عدد الصفحات: <strong className="tabular-nums text-slate-800 dark:text-slate-200">{pages.length}</strong>
            </span>
            {lastSize !== null && (
              <span>
                حجم الملف الناتج: <strong className="tabular-nums text-emerald-700 dark:text-emerald-400">{formatBytesArabic(lastSize)}</strong>
              </span>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              إغلاق
            </button>
            <button
              type="submit"
              disabled={exporting}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              {exporting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>جاري التوليد...</span>
                </>
              ) : (
                <>
                  <Download className="h-4 w-4" />
                  <span>{onExportPdf ? 'حفظ في ملف القضية' : 'تنزيل PDF'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
