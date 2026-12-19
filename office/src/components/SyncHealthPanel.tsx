import React, { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { readSyncDiagnostic } from '../lib/syncDiagnostics';
import { readHubReachability, probeHubReachability } from '../lib/hubReachability';
import { formatDateTime } from '../lib/format';

/**
 * حالة الأجهزة والمزامنة بلغة بسيطة.
 *
 * القاعدة: النقطة الحمراء ما تظهرش غير لما يكون فيه فحص فشل فعلاً — مش لما
 * تكون البيانات قديمة. وكل عطل جنبه وقت الفحص بالظبط، عشان اللي بيقرا يعرف
 * المشكلة حصلت إمتى، مش إن فيه «مشكلة» بشكل عام.
 */
interface Props {
  onNotify?: (msg: string) => void;
}

const formatMs = (ms: number | null | undefined): string =>
  typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? `${Math.round(ms)} مللي ثانية` : '—';

export const SyncHealthPanel: React.FC<Props> = ({ onNotify }) => {
  const [reach, setReach] = useState(() => readHubReachability());
  const [diag, setDiag] = useState(() => readSyncDiagnostic());
  const [checking, setChecking] = useState(false);

  const refresh = useCallback(() => {
    setReach(readHubReachability());
    setDiag(readSyncDiagnostic());
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const runCheck = async () => {
    setChecking(true);
    try {
      const report = await probeHubReachability();
      setReach(report);
      onNotify?.(report.ok ? '✅ المكتب بيرد' : `⚠️ المكتب مش بيرد: ${report.reason}`);
    } catch (err) {
      onNotify?.(`⚠️ الفحص نفسه فشل: ${String((err as Error)?.message || err)}`);
    } finally {
      setChecking(false);
      refresh();
    }
  };

  const reachFailed = Boolean(reach && reach.ok === false);
  const syncFailed = Boolean(diag && (diag.error || (typeof diag.status === 'number' && diag.status >= 400) || diag.aborted));
  const hasFault = reachFailed || syncFailed;

  const faultLines: string[] = [];
  if (reachFailed && reach) {
    faultLines.push(`آخر فحص اتصال بالمكتب فشل (${formatDateTime(reach.at)}): ${reach.reason || 'من غير سبب مسجّل'}`);
  }
  if (syncFailed && diag) {
    faultLines.push(
      `آخر مزامنة فشلت (${formatDateTime(diag.at)}): ${diag.error || `المكتب رد بحالة ${diag.status}`}${diag.aborted ? ' — الطلب اتقطع' : ''}`
    );
  }

  return (
    <div data-sync-health-panel="1" className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/60 p-3 sm:p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
          <Activity className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          <span>حالة الأجهزة والمزامنة</span>
          {hasFault ? (
            <span data-sync-fault-dot="1" className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 dark:text-rose-300">
              <span className="w-2 h-2 rounded-full bg-rose-600 dark:bg-rose-400" aria-hidden="true" />
              عطل
            </span>
          ) : (
            <span data-sync-ok="1" className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5" />
              سليم
            </span>
          )}
        </h4>
        <button
          type="button"
          data-sync-health-check="1"
          onClick={() => void runCheck()}
          disabled={checking}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border border-slate-200 dark:border-white/15 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/10 disabled:opacity-60 cursor-pointer"
          title="افحص اتصال المكتب الآن"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
          <span>{checking ? 'بيفحص…' : 'افحص الآن'}</span>
        </button>
      </div>

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11.5px]">
        <div className="rounded-xl bg-slate-50 dark:bg-white/5 px-2.5 py-2">
          <dt className="text-slate-600 dark:text-slate-300">آخر فحص اتصال</dt>
          <dd data-sync-health-reach-at className="font-semibold text-slate-900 dark:text-slate-100">
            {reach ? formatDateTime(reach.at) : 'مفيش فحص اتسجل'}
          </dd>
          <dd className="text-slate-600 dark:text-slate-300">زمن الاستجابة: <span data-sync-health-reach-ms className="font-mono tabular-nums">{formatMs(reach?.ms)}</span></dd>
        </div>
        <div className="rounded-xl bg-slate-50 dark:bg-white/5 px-2.5 py-2">
          <dt className="text-slate-600 dark:text-slate-300">آخر مزامنة</dt>
          <dd data-sync-health-sync-at className="font-semibold text-slate-900 dark:text-slate-100">
            {diag ? formatDateTime(diag.at) : 'مفيش مزامنة اتسجلت'}
          </dd>
          <dd className="text-slate-600 dark:text-slate-300">
            {diag ? (diag.kind === 'full' ? 'سحب كامل' : 'سحب جزئي') : '—'} · زمن الرد:{' '}
            <span data-sync-health-sync-ms className="font-mono tabular-nums">{formatMs(diag?.ms)}</span>
          </dd>
        </div>
      </dl>

      {hasFault ? (
        <ul data-sync-fault-report="1" className="space-y-1 rounded-xl border border-rose-300 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-2.5 py-2">
          {faultLines.map((line) => (
            <li key={line} className="text-[11.5px] leading-5 text-rose-800 dark:text-rose-200 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[11.5px] text-slate-600 dark:text-slate-300">
          آخر فحص وآخر مزامنة نجحوا. لو البيانات على جهاز تاني مش باينة، اضغط «افحص الآن» الأول قبل ما تفترض إن فيه عطل.
        </p>
      )}
    </div>
  );
};

export default SyncHealthPanel;
