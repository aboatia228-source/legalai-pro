import React from 'react';
import { QrCode, Printer } from 'lucide-react';
import { buildRecordCode, type RecordCodeType } from '../lib/recordCode';

/**
 * بطاقة باركود السجل: الكود التعريفي اللي بيتطبع على الورق (Code128)، وكود
 * النقل الموقّع اللي بيتقرا على التليفون (QR). نفس المحرك (bwip-js) على
 * المكتب وعلى التليفون، فنفس السجل بيطلع نفس الباركود.
 */
interface Props {
  type: RecordCodeType;
  number: string;
  title: string;
}

export const RecordBarcodeCard: React.FC<Props> = ({ type, number, title }) => {
  const code = React.useMemo(() => buildRecordCode(type, number), [type, number]);
  const [labelSvg, setLabelSvg] = React.useState('');
  const [qrSvg, setQrSvg] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const bwip = await import('bwip-js');
        const svg = bwip.toSVG({ bcid: 'code128', text: code, scale: 3, height: 12, includetext: true, textxalign: 'center' });
        if (alive) setLabelSvg(svg);
      } catch {
        if (alive) setError('محرك الباركود ما اتحمّلش. جرّب تحديث الشاشة.');
      }
    })();
    return () => {
      alive = false;
    };
  }, [code]);

  const makeTransfer = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/barcode/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.qr) {
        setError(body?.message || 'تعذر عمل كود النقل.');
        return;
      }
      const bwip = await import('bwip-js');
      setQrSvg(bwip.toSVG({ bcid: 'qrcode', text: String(body.qr), scale: 4, eclevel: 'M' }));
    } catch (err) {
      setError(String((err as Error)?.message || err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-white/[0.03] p-3 space-y-2" dir="rtl">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-bold text-slate-100">باركود {title}</h4>
        <span className="font-mono text-[10px] text-slate-400">{code}</span>
      </div>
      {labelSvg ? (
        <div className="rounded-lg bg-white p-2 overflow-x-auto" dangerouslySetInnerHTML={{ __html: labelSvg }} />
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => window.print()}
          className="flex items-center gap-1 rounded-lg border border-slate-200/70 dark:border-white/10 px-2.5 py-1.5 text-[11px] font-bold text-slate-200"
        >
          <Printer className="h-3.5 w-3.5" /> طباعة الملصق
        </button>
        <button
          type="button"
          onClick={() => void makeTransfer()}
          disabled={busy}
          className="flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 text-[11px] font-bold text-slate-950 disabled:opacity-60"
        >
          <QrCode className="h-3.5 w-3.5" /> كود نقل للتليفون
        </button>
      </div>
      {qrSvg ? (
        <div className="rounded-lg bg-white p-2 w-40" dangerouslySetInnerHTML={{ __html: qrSvg }} />
      ) : null}
      {error ? <p className="text-[11px] text-rose-400">{error}</p> : null}
    </section>
  );
};
