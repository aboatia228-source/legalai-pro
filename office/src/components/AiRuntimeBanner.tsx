import { useEffect, useState } from 'react';
import { Cpu, RefreshCw } from 'lucide-react';

/**
 * حالة الذكاء المحلي على أول تشغيل: التنزيل، التحقق، التحميل، والفشل.
 *
 * من غير الشريط ده المستخدم بيقعد قدام برنامج ساكت 3.2 جيجا وهو مش عارف
 * بيحصل إيه. الحالة بتيجي من /api/ai/status اللي بيقرا ملف الحالة اللي
 * محرك النسخة بيكتبه.
 */
type RuntimeState = {
  state?: string;
  progress?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  detail?: string;
  model?: string;
};

const GB = (bytes: number) => (bytes / 1073741824).toFixed(2);

export function AiRuntimeBanner() {
  const [runtime, setRuntime] = useState<RuntimeState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const res = await fetch('/api/ai/status', { headers: { Accept: 'application/json' } });
        if (!res.ok) return;
        const body = await res.json();
        if (!alive) return;
        setRuntime(body?.config?.managed ? (body.runtime as RuntimeState) : null);
      } catch {
        /* الهب لسه بيقوم — المحاولة الجاية */
      }
    };
    poll();
    const timer = setInterval(poll, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const state = String(runtime?.state || '');
  if (!runtime || state === '' || state === 'idle' || state === 'ready') return null;

  const total = Number(runtime.totalBytes || 0);
  const done = Number(runtime.downloadedBytes || 0);
  const percent = Math.max(0, Math.min(100, Number(runtime.progress || 0)));
  const failed = state === 'error';

  const label = failed
    ? `الذكاء المحلي مش جاهز: ${runtime.detail || 'المحرك ما اشتغلش'}`
    : state === 'downloading'
      ? `بننزّل موديل الذكاء المحلي (${runtime.model || 'Jais-3-3.7B'}) — ${GB(done)} من ${GB(total)} جيجا`
      : state === 'verifying'
        ? 'بنتأكد إن ملف الموديل سليم قبل ما نستخدمه'
        : state === 'retrying'
          ? String(runtime.detail || 'بنحاول تاني لوحدنا')
          : 'بنشغّل موديل الذكاء المحلي';

  const retry = async () => {
    setBusy(true);
    try {
      await fetch('/api/ai/retry', { method: 'POST', headers: { Accept: 'application/json' } });
    } catch {
      /* الشريط هيفضل يقول الحالة */
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside
      aria-label="حالة الذكاء المحلي"
      className={`mx-2 mt-2 flex flex-wrap items-center gap-2 rounded-lg border p-2.5 text-xs ${
        failed
          ? 'border-rose-400/60 bg-rose-50 text-rose-950 dark:bg-rose-950/40 dark:text-rose-100'
          : 'border-sky-400/60 bg-sky-50 text-sky-950 dark:bg-sky-950/40 dark:text-sky-100'
      }`}
    >
      <Cpu className="size-4" aria-hidden="true" />
      <span className="flex-1">{label}</span>
      {state === 'downloading' && (
        <span className="h-1.5 w-40 overflow-hidden rounded-full bg-slate-300/60 dark:bg-slate-700">
          <span className="block h-full rounded-full bg-sky-500" style={{ width: `${percent}%` }} />
        </span>
      )}
      {failed && (
        <button
          type="button"
          onClick={retry}
          disabled={busy}
          className="inline-flex items-center gap-1 font-semibold underline disabled:opacity-50"
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          حاول تاني
        </button>
      )}
    </aside>
  );
}
