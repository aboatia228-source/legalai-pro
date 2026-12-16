import React from 'react';
import { Network, RefreshCw } from 'lucide-react';
import { getHubBaseUrl } from '../lib/hubEndpoint';

/**
 * منفذ الربط الحقيقي: الرقم اللي المكتب بيسمع عليه فعلًا، والعنوان اللي الـQR
 * بيحمله. قبل كده الشاشة كانت بتوري منفذ خدمة Mesh (5050) والربط بيمشي على
 * 3000 — رقمين لسيرفر واحد، والرقم اللي على الشاشة مش اللي شغّال.
 */
export const HubConnectionCard: React.FC<{ onNotify?: (message: string) => void }> = ({ onNotify }) => {
  const [conn, setConn] = React.useState<{ hubPort: number; hubUrl: string; meshPort: number } | null>(null);
  // حالة واحدة صريحة بدل دوران أبدي: يا بنقرأ، يا مقروء، يا الجهاز مش مربوط
  // (فمفيش عنوان نقرأ منه أصلاً)، يا فشلت القراءة والسبب مكتوب.
  const [status, setStatus] = React.useState<'unpaired' | 'reading' | 'ok' | 'failed'>('reading');
  const [failure, setFailure] = React.useState('');
  const [portInput, setPortInput] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [saved, setSaved] = React.useState('');

  const load = React.useCallback(() => {
    // مش مربوط = مفيش عنوان للمكتب نقرأ منه. بنقولها ونقف، مش بندور على الفاضي.
    if (!getHubBaseUrl()) {
      setConn(null);
      setStatus('unpaired');
      setFailure('');
      return;
    }
    setStatus('reading');
    setFailure('');
    fetch('/api/health', { headers: { 'Cache-Control': 'no-store' } })
      .then((r) => {
        if (!r.ok) throw new Error(`المكتب رد ${r.status}`);
        return r.json();
      })
      .then((body) => {
        const c = body?.connection;
        if (!c) throw new Error('رد المكتب مفيهوش حالة اتصال');
        setConn({ hubPort: Number(c.hubPort), hubUrl: String(c.hubUrl || ''), meshPort: Number(c.meshPort) });
        setPortInput(String(c.hubPort));
        setStatus('ok');
      })
      .catch((err) => {
        setConn(null);
        setStatus('failed');
        setFailure(String((err as Error)?.message || err));
      });
  }, []);
  React.useEffect(load, [load]);

  const save = async () => {
    const value = Number(portInput);
    setBusy(true);
    try {
      const res = await fetch('/api/mesh/hub-port', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ port: value }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        onNotify?.(String(body?.message || 'مش ممكن حفظ المنفذ.'));
        return;
      }
      setSaved(
        body.restartRequired
          ? `اتحفظ. اقفل البرنامج وافتحه تاني — الربط هيبقى على ${body.port}.`
          : `المنفذ ${body.port} هو الشغّال دلوقتي.`
      );
      load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-white/[0.03] p-3 space-y-2">
      <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
        <Network className="w-4 h-4 text-sky-400" />
        <span>منفذ الربط والمزامنة (اللي الـQR بيحمله)</span>
      </div>
      {conn ? (
        <>
          <p className="text-[11px] leading-5 text-slate-400">
            المكتب بيسمع دلوقتي على المنفذ <bdi className="font-mono text-slate-200">{conn.hubPort}</bdi>، والـQR بيحمل
            العنوان <bdi className="font-mono text-slate-200">{conn.hubUrl || '—'}</bdi>.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              dir="ltr"
              inputMode="numeric"
              value={portInput}
              onChange={(e) => setPortInput(e.target.value)}
              className="w-28 liquid-glass-input rounded-lg px-3 py-1.5 text-slate-100 font-mono tabular-nums focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy}
              className="px-3 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/30 text-sky-200 text-[11px] font-bold hover:bg-sky-500/30 disabled:opacity-60"
            >
              {busy ? '...' : 'احفظ المنفذ'}
            </button>
            <button
              type="button"
              onClick={load}
              className="px-2 py-1.5 rounded-lg border border-slate-200/70 dark:border-white/10 text-slate-400 text-[11px]"
              title="اقرأ الحالة من المكتب من جديد"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
          {saved && <p className="text-[11px] text-amber-200">{saved}</p>}
          <p className="text-[10px] leading-4 text-slate-500 dark:text-slate-400">
            خدمة Mesh بتشتغل على منفذ منفصل (<bdi className="font-mono">{conn.meshPort}</bdi>) ومالهاش علاقة بالربط.
          </p>
        </>
      ) : status === 'unpaired' ? (
        <p className="text-[11px] leading-5 text-slate-400">
          الجهاز مش مربوط بالمكتب، فمفيش عنوان أقرأ منه المنفذ. اربط الجهاز من فوق الأول، وبعدها القسم ده هيقول
          المنفذ والعنوان اللي الـQR بيحملهما.
        </p>
      ) : status === 'reading' ? (
        <p className="text-[11px] text-slate-500">بقرأ حالة الاتصال من المكتب…</p>
      ) : (
        <div className="space-y-1">
          <p className="text-[11px] text-rose-300">مش قادر أقرأ حالة المكتب: {failure || 'سبب غير معروف'}.</p>
          <button
            type="button"
            onClick={load}
            className="px-2 py-1 rounded-lg border border-slate-200/70 dark:border-white/10 text-slate-300 text-[11px]"
          >
            جرّب تاني
          </button>
        </div>
      )}
    </div>
  );
};

export default HubConnectionCard;
