import React from 'react';
import { bootLog } from '../lib/bootLog';

/**
 * شاشة تحضير المكتب: البرنامج ما بيفتحش على مكتب نصّه فاضي.
 * بتقول هو واقف على إيه بالاسم، ولما كل حاجة تجهز بيفتح المكتب مرة واحدة.
 */
export function StartupPrepScreen({
  step,
  detail,
  onRetry,
}: {
  step: string;
  detail?: string;
  onRetry?: () => void;
}) {
  // دليل قاطع على التسلسل: الشاشة ظهرت في اللحظة كذا واختفت في اللحظة كذا،
  // والمكتب ما اترسمش في النص. أصدق من لقطة شاشة بتصادف توقيتها.
  React.useEffect(() => {
    bootLog(`prep-shown step=${step}`);
    return () => bootLog('prep-hidden');
  }, [step]);
  return (
    <div
      data-testid="startup-prep"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-5 bg-slate-950 text-slate-100"
    >
      <div className="flex flex-col items-center gap-3">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-800">
          <span className="inline-block h-7 w-7 animate-spin rounded-full border-[3px] border-sky-400 border-t-transparent" />
        </div>
        <div className="text-xl font-semibold">بنجهّز مكتبك…</div>
        <div className="text-base text-sky-300" data-testid="startup-prep-step">
          {step}
        </div>
        <div className="max-w-md text-center text-sm text-slate-400">
          بياناتك على الجهاز. البرنامج بيفتح المكتب كامل مرة واحدة بعد ما يخلص، مش نص مكتب.
        </div>
        {detail ? (
          <div className="max-w-lg rounded-lg bg-slate-900 px-4 py-2 text-center text-xs text-amber-300">
            {detail}
          </div>
        ) : null}
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="mt-2 rounded-lg bg-sky-600 px-5 py-2 text-sm font-medium text-white hover:bg-sky-500"
          >
            إعادة المحاولة
          </button>
        ) : null}
      </div>
    </div>
  );
}
