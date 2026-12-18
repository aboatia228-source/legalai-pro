import React, { useEffect, useState } from 'react';
import { formatNumber, formatSyncTime } from '../lib/format';
import { Activity, Wifi, WifiOff, RefreshCw, Smartphone, Monitor, FolderOpen, ShieldCheck, Clock } from 'lucide-react';
import { isNativeShell } from '../lib/hubEndpoint';
import { listLawyerDevices } from '../lib/meshLinkClient';
import { announceSheetOpen, onOtherSheetOpen } from '../lib/sheetBus';

/**
 * بديل زر «إجراءاتي» في الشريط العلوي.
 *
 * على التليفون: حالة الاتصال + حالة المزامنة + البيانات اللي في تاب المزامنة.
 * على الكمبيوتر: عدد الأجهزة المربوطة + حالة مزامنة كل جهاز + ملفات جهة الكمبيوتر.
 */
interface Props {
  syncStatus?: 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
  /** السحب نجح والبيانات محدَّثة، واللي لسه ما تمّ هو رفع تعديلات الجهاز. */
  pushPending?: boolean;
  pushPendingMessage?: string;
  lastSyncTime?: string | null;
  onTriggerSync?: () => void;
  onOpenPhoneFiles?: () => void;
  pendingApprovalsCount?: number;
  counts: { clients: number; cases: number; sessions: number; documents: number };
}

interface MeshDevice {
  deviceId?: string;
  deviceName?: string;
  lawyerName?: string;
  status?: string;
  isActive?: boolean;
  isOnline?: boolean;
  lastSyncAt?: string | null;
  pairedAt?: string | null;
}

// على تليفون المحامي: مش «متزامن» المبهمة — التاريخ الفعلي لآخر رفع ناجح للمكتب.
// المحامي بيبعت للمكتب ومابيستقبلش، فالمهم هو آخر مرة رفعه وصلت.
const phoneSyncedLabel = (lastSyncTime?: string | null): string =>
  lastSyncTime ? `آخر رفع ناجح: ${formatSyncTime(lastSyncTime)}` : 'لسه مرفعش للمكتب';

const statusLabel: Record<string, string> = {
  idle: 'جاهز',
  syncing: 'جارٍ المزامنة',
  synced: 'متزامن',
  offline: 'غير متصل',
  error: 'تعذرت المزامنة',
};



export const SyncStatusMenu: React.FC<Props> = ({
  syncStatus = 'synced',
  pushPending = false,
  pushPendingMessage = '',
  lastSyncTime,
  onTriggerSync,
  onOpenPhoneFiles,
  pendingApprovalsCount = 0,
  counts,
}) => {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => onOtherSheetOpen('sync', () => setIsOpen(false)), []);
  useEffect(() => { if (isOpen) announceSheetOpen('sync'); }, [isOpen]);
  const [online, setOnline] = useState<boolean>(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [devices, setDevices] = useState<MeshDevice[] | null>(null);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const isPhone = isNativeShell();

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  const [devicesDenied, setDevicesDenied] = React.useState(false);
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoadingDevices(true);
    // التليفون بيسأل المكتب من عنوانه، مش من أصله المحلي: قبل كده كان السؤال
    // مقفول على التليفون خالص، فالعداد كان بيقول صفر دايمًا وهو بيزامن فعلًا.
    const load = isPhone
      ? listLawyerDevices().then((rows) => ({ devices: rows }))
      : fetch('/api/mesh/devices').then((res) => (res.ok ? res.json() : { denied: res.status }));
    load
      .then((json) => {
        if (cancelled) return;
        // الرفض مش «صفر أجهزة»: لو المكتب رفض العرض، الشاشة تقول كده.
        setDevicesDenied(Boolean((json as any)?.denied));
        const list: MeshDevice[] = Array.isArray(json?.devices) ? json.devices : [];
        setDevices(list.filter((d) => d && d.isActive !== false && d.status !== 'revoked'));
      })
      .catch(() => {
        if (!cancelled) setDevices([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingDevices(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, isPhone]);

  const statusColor =
    syncStatus === 'error'
      ? 'text-rose-400'
      : syncStatus === 'syncing'
      ? 'text-amber-300'
      : syncStatus === 'offline' || !online
      ? 'text-slate-500 dark:text-slate-400'
      : 'text-emerald-400';

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border border-slate-200/70 dark:border-white/10 bg-white/5 hover:bg-white/10 transition cursor-pointer"
        title={isPhone ? 'حالة الاتصال والمزامنة' : 'حالة الأجهزة والمزامنة'}
      >
        {online ? <Wifi className={`w-3.5 h-3.5 ${statusColor}`} /> : <WifiOff className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />}
        <span className="hidden xs:inline sm:inline">{isPhone ? 'الاتصال' : 'الأجهزة'}</span>
      </button>

      {isOpen && (
        <div className="absolute left-0 top-full mt-2 w-72 dropdown-surface-clean rounded-2xl shadow-2xl p-3 space-y-2.5 z-50 text-xs fast-gpu max-sm:fixed max-sm:inset-x-2 max-sm:top-16 max-sm:w-auto max-sm:max-h-[70vh] max-sm:overflow-y-auto max-sm:z-[85]" dir="rtl">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-slate-200">
              <Activity className="w-4 h-4 text-sky-400" />
              {isPhone ? 'حالة الاتصال والمزامنة' : 'الأجهزة والمزامنة'}
            </span>
            <button
              type="button"
              onClick={() => {
                onTriggerSync?.();
              }}
              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 cursor-pointer"
              title="مزامنة الآن"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="rounded-xl bg-slate-100 dark:bg-black/20 border border-slate-200 dark:border-white/5 p-2 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-400">الاتصال</span>
              <span className={online ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                {online ? 'متصل' : 'غير متصل'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-400">المزامنة</span>
              <span className={`font-bold ${statusColor}`}>
                {isPhone && syncStatus === 'synced'
                  ? phoneSyncedLabel(lastSyncTime)
                  : statusLabel[syncStatus] || syncStatus}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-400">{isPhone ? 'آخر رفع ناجح' : 'آخر مزامنة'}</span>
              <span className="text-slate-900 dark:text-slate-200 font-mono">{lastSyncTime || formatSyncTime(null)}</span>
            </div>
            {pushPending && (
              <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-2 py-1.5 text-[11px] text-amber-300 leading-relaxed">
                البيانات نزلت من المكتب. رفع تعديلاتك لسه ما تمّ، والمحاولة بتتكرر تلقائياً.
                {pushPendingMessage ? ` (${pushPendingMessage})` : ''}
              </div>
            )}
            {pendingApprovalsCount > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">بانتظار الاعتماد</span>
                <span className="text-amber-300 font-bold">{pendingApprovalsCount}</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {[
              { label: 'موكلون', value: counts.clients },
              { label: 'قضايا', value: counts.cases },
              { label: 'جلسات', value: counts.sessions },
              { label: 'مستندات', value: counts.documents },
            ].map((item) => (
              <div key={item.label} className="rounded-lg bg-white dark:bg-white/5 border border-slate-200 dark:border-white/5 px-2 py-1.5 flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">{item.label}</span>
                <span className="font-bold text-slate-900 dark:text-slate-100">{item.value}</span>
              </div>
            ))}
          </div>

          {!isPhone && (
            <div className="rounded-xl bg-slate-100 dark:bg-black/20 border border-slate-200 dark:border-white/5 p-2 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-slate-800 dark:text-slate-300 font-bold">
                  <Monitor className="w-3.5 h-3.5 text-sky-400" /> أجهزة المكتب
                </span>
                <span className="text-slate-900 dark:text-slate-100 font-bold">{devices ? devices.length : '—'}</span>
              </div>
              {loadingDevices && <p className="text-slate-600 dark:text-slate-400">جارٍ قراءة الأجهزة…</p>}
              {!loadingDevices && devices && devices.length === 0 && (
                <p className="text-slate-600 dark:text-slate-400">
                  {devicesDenied
                    ? 'المكتب رفض عرض قائمة الأجهزة لهذا الحساب (إدارة الأجهزة للمدير العام).'
                    : 'لا توجد أجهزة مربوطة.'}
                </p>
              )}
              {!loadingDevices &&
                devices?.map((device) => (
                  <div key={device.deviceId || device.deviceName} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-slate-800 dark:text-slate-300 truncate">
                      <Smartphone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="truncate">{device.deviceName || device.lawyerName || device.deviceId}</span>
                      {(device as any).platform && (
                        <span className="shrink-0 rounded bg-slate-200 dark:bg-white/10 px-1 text-[9px] text-slate-700 dark:text-slate-400">
                          {(device as any).platform}
                        </span>
                      )}
                    </span>
                    <span className="flex items-center gap-1 text-[10px] text-slate-600 dark:text-slate-400 font-mono shrink-0">
                      <Clock className="w-3 h-3" />
                      {formatSyncTime(device.lastSyncAt)}
                    </span>
                  </div>
                ))}
            </div>
          )}

          {isPhone && onOpenPhoneFiles && (
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                onOpenPhoneFiles();
              }}
              className="w-full flex items-center justify-between px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/5 cursor-pointer"
            >
              <span className="flex items-center gap-1.5 text-slate-200 font-bold">
                <FolderOpen className="w-4 h-4 text-amber-400" /> ملفات الهاتف والمستندات
              </span>
              <span className="text-slate-500 dark:text-slate-400 font-bold">{counts.documents}</span>
            </button>
          )}

          <div className="flex items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-400">
            <ShieldCheck className="w-3 h-3" />
            <span>المزامنة تمر عبر جهاز المكتب فقط</span>
          </div>
        </div>
      )}
    </div>
  );
};
