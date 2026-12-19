import React, { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { readSyncDiagnostic } from '../lib/syncDiagnostics';
import { isOfficeHostEdition } from '../lib/hubEndpoint';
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

const formatMs = (ms: number | null | undefined, measured: boolean): string => {
  if (!measured) return 'مفيش رد';
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? `${Math.round(ms)} مللي ثانية` : '—';
};

/** جهاز ظاهر في شاشة الأجهزة: كل جهاز وحالته، مش الجهاز اللي أنت عليه بس. */
interface OfficeDevice {
  deviceId: string;
  deviceName: string;
  platform: string;
  appVersion: string;
  lastSeen: string;
}

const DEVICE_STALE_MS = 15 * 60 * 1000;

const deviceState = (device: OfficeDevice) => {
  const seenAt = device.lastSeen ? Date.parse(device.lastSeen) : NaN;
  if (!Number.isFinite(seenAt)) {
    return { stale: true, unknown: true, label: 'آخر ظهور غير معروف', at: '—' };
  }
  const ageMs = Date.now() - seenAt;
  return {
    stale: ageMs > DEVICE_STALE_MS,
    unknown: false,
    label: ageMs > DEVICE_STALE_MS ? `آخر ظهور من ${Math.round(ageMs / 60000)} دقيقة` : 'متصل',
    at: formatDateTime(device.lastSeen),
  };
};

export const SyncHealthPanel: React.FC<Props> = ({ onNotify }) => {
  const [reach, setReach] = useState(() => (isOfficeHostEdition() ? null : readHubReachability()));
  const [diag, setDiag] = useState(() => readSyncDiagnostic());
  const [checking, setChecking] = useState(false);
  const [devices, setDevices] = useState<OfficeDevice[] | null>(null);
  const [devicesError, setDevicesError] = useState('');
  const [officeStorePath, setOfficeStorePath] = useState('');
  const [officeStoreError, setOfficeStoreError] = useState('');

  const loadOfficeStoreState = useCallback(async () => {
    try {
      const res = await fetch('/api/health', { headers: { Accept: 'application/json' } });
      const body = await res.json().catch(() => null);
      const store = body && body.store ? body.store : null;
      setOfficeStorePath(String(store?.path || ''));
      setOfficeStoreError(store && store.loaded === false ? String(store.error || 'ملف البيانات ما اتحمّلش') : '');
    } catch (err) {
      setOfficeStoreError(String((err as Error)?.message || err));
    }
  }, []);

  const loadDevices = useCallback(async () => {
    try {
      const res = await fetch('/api/office/devices', { headers: { Accept: 'application/json' } });
      if (res.status === 403) {
        setDevices(null);
        setDevicesError('قائمة الأجهزة بتتقرأ من جهاز المكتب بس');
        return;
      }
      const body = await res.json().catch(() => null);
      const list = body && Array.isArray(body.devices) ? body.devices : [];
      setDevices(
        list.map((d: any) => ({
          deviceId: String(d.deviceId || d.device_id || ''),
          deviceName: String(d.deviceName || d.device_name || 'جهاز غير معروف'),
          platform: String(d.platform || ''),
          appVersion: String(d.appVersion || d.app_version || ''),
          lastSeen: String(d.lastSeen || d.last_seen || ''),
        }))
      );
      setDevicesError('');
    } catch (err) {
      setDevices(null);
      setDevicesError(`مقدرناش نقرأ قائمة الأجهزة: ${String((err as Error)?.message || err)}`);
    }
  }, []);

  const refresh = useCallback(() => {
    if (!isOfficeHostEdition()) setReach(readHubReachability());
    setDiag(readSyncDiagnostic());
    if (isOfficeHostEdition()) void loadOfficeStoreState();
    else void loadDevices();
  }, [loadDevices]);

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

  // نسخة المكتب: مسار الاتصال مش موجود أصلاً. اللي بنقوله هو حالة المخزن
  // (ملف البيانات) على الجهاز ده — مفيش وصلة، مفيش فحص، مفيش «مش واصل».
  if (isOfficeHostEdition()) {
    return (
      <div data-sync-health-panel="1" data-office-edition="1" className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/60 p-3 sm:p-4 space-y-2">
        <h4 className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
          <Activity className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          <span>ملف البيانات</span>
        </h4>
        <p data-office-store-state="1" className="text-[11.5px] leading-5 text-slate-700 dark:text-slate-200">
          {officeStoreError
            ? `مقدرناش نقرأ ملف البيانات: ${officeStoreError}`
            : `البيانات متسجلة على الجهاز ده${officeStorePath ? ` في: ${officeStorePath}` : ''}.`}
        </p>
      </div>
    );
  }

  return (
    <div data-sync-health-panel="1" className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/60 p-3 sm:p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
          <Activity className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          <span>حالة الأجهزة والمزامنة</span>
          <div data-sync-devices="1" className="rounded-xl border border-slate-200 dark:border-white/10">
        <div className="px-2.5 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-white/10">
          أجهزة المكتب {devices ? `(${devices.length})` : ''}
        </div>
        {devicesError ? (
          <p data-sync-devices-error="1" className="px-2.5 py-2 text-[11.5px] text-slate-600 dark:text-slate-300">{devicesError}</p>
        ) : !devices ? (
          <p className="px-2.5 py-2 text-[11.5px] text-slate-600 dark:text-slate-300">بنقرا الأجهزة…</p>
        ) : devices.length === 0 ? (
          <p className="px-2.5 py-2 text-[11.5px] text-slate-600 dark:text-slate-300">مفيش أجهزة مسجّلة على المكتب لسه.</p>
        ) : (
          <ul className="divide-y divide-slate-200/70 dark:divide-white/5">
            {devices.map((device) => {
              const state = deviceState(device);
              return (
                <li key={device.deviceId || device.deviceName} data-sync-device-row={device.deviceId} className="px-2.5 py-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold text-slate-900 dark:text-slate-100 truncate">{device.deviceName}</div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      {device.platform || 'نظام غير معروف'}{device.appVersion ? ` · إصدار ${device.appVersion}` : ''} · آخر ظهور: {state.at}
                    </div>
                  </div>
                  <span
                    data-sync-device-state={state.stale ? 'stale' : 'fresh'}
                    className={`shrink-0 inline-flex items-center gap-1 text-[11px] font-bold ${state.stale ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300'}`}
                  >
                    {state.stale && <span className="w-2 h-2 rounded-full bg-rose-600 dark:bg-rose-400" aria-hidden="true" />}
                    {state.label}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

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
          <dd className="text-slate-600 dark:text-slate-300">زمن الاستجابة: <span data-sync-health-reach-ms className="font-mono tabular-nums">{formatMs(reach?.ms, Boolean(reach && reach.ok))}</span></dd>
        </div>
        <div className="rounded-xl bg-slate-50 dark:bg-white/5 px-2.5 py-2">
          <dt className="text-slate-600 dark:text-slate-300">آخر مزامنة</dt>
          <dd data-sync-health-sync-at className="font-semibold text-slate-900 dark:text-slate-100">
            {diag ? formatDateTime(diag.at) : 'مفيش مزامنة اتسجلت'}
          </dd>
          <dd className="text-slate-600 dark:text-slate-300">
            {diag ? (diag.kind === 'full' ? 'سحب كامل' : 'سحب جزئي') : '—'} · زمن الرد:{' '}
            <span data-sync-health-sync-ms className="font-mono tabular-nums">{formatMs(diag?.ms, Boolean(diag && !diag.error && !diag.aborted && (diag.status || 0) < 400))}</span>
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
