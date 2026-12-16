import React, { useState, useEffect, useCallback } from 'react';
import { formatTime } from '../lib/format';
import { formatNumber } from '../lib/format';
import { safeJsonStringify } from '../lib/safeJson';
import {
  ShieldCheck,
  ShieldOff,
  Server,
  KeyRound,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Copy,
  Check,
  DatabaseBackup,
  ClipboardCheck,
  Terminal,
  Activity,
  QrCode,
  UserPlus,
  Users,
  HardDriveDownload,
  RotateCcw,
  Clock,
  Unlock,
  Power,
  Trash2,
  Maximize2,
  Minimize2,
  Play,
  Radar,
  Key,
  Lock,
  LockOpen,
  Eye,
  ChevronUp,
  Download,
  Upload,
  CheckCheck,
  X,
  FileJson,
} from 'lucide-react';
import type {
  MeshConfig,
  MeshInterfaceInfo,
  MeshServerStatus,
  MeshTestResult,
  LawyerDeviceCredential,
  PendingApprovalItem,
  LocalBackupInfo,
  P2pNodeStatus,
  AuditLogEntry,
} from '../types';
import {
  fetchMeshConfig,
  saveMeshConfig,
  testMeshConnection,
  listLawyerDevices,
  issueLawyerDevice,
  revokeLawyerDevice,
  activateLawyerDevice,
  blockLawyerDevice,
  unblockLawyerDevice,
  deleteLawyerDevice,
  listPendingApprovals,
  approvePendingSubmission,
  rejectPendingSubmission,
  listLocalBackups,
  createLocalBackup,
  restoreLocalBackup,
  deleteLocalBackup,
  deleteAllLocalBackups,
  chooseBackupDirectory,
  chooseBackupFile,
  inspectBackupFile,
  openBackupDirectory,
  restoreLocalBackupFromPath,
  getP2pStatus,
  startMeshListener,
  restartMeshListener,
  detectMeshInterfaces,
  setAllowNewPairing,
  generateDeviceProvisionQr,
  regenerateP2pKeys,
  fetchMeshAuditLog,
} from '../lib/meshLinkClient';
import { hubCreatePairingToken, hubListUsers, hubListBranches, hubUnbindDevice, hubUnbindDeviceResult } from '../auth/hubClient';
import { ROLE_LABELS, type UserRole } from '../auth/roles';
import { isOfficeHostEdition } from '../lib/hubEndpoint';
import { PairingScanner } from './PairingScanner';
import { SyncDiagnosticCard } from './SyncDiagnosticCard';
import { LegacyDataNotice } from './LegacyDataNotice';
import { HubConnectionCard } from './HubConnectionCard';

interface Props {
  onNotify?: (msg: string) => void;
  officeName?: string;
  onIngestMeshRecords?: (payload: {
    cases?: any[];
    clients?: any[];
    sessions?: any[];
    documents?: any[];
    archive?: any[];
    executions?: any[];
    borrowings?: any[];
    notes?: any[];
    audioNotes?: any[];
    fieldExpenses?: any[];
    deletedIds?: Record<string, any>;
    restored?: boolean;
  }) => void;
  onApprovalsCountChange?: (count: number) => void;
  onApprovalsListChange?: (items: PendingApprovalItem[]) => void;
  onBeforeCreateBackup?: () => Promise<void>;
  onTriggerSync?: () => Promise<void> | void;
  syncStatus?: 'idle' | 'syncing' | 'synced' | 'offline' | 'error';
  lastSyncTime?: string | null;
  onExportJsonBackup?: () => void;
  onImportJsonBackup?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onOpenUsersPermissions?: () => void;
  /** الدور الحالي: عمليات الإدارة تظهر للمدير العام فقط. */
  viewerRole?: UserRole;
  viewerBranchId?: string;
  /** الهاتف نسخة فرعية: الشاشة كلها مسح كود + حالة + فصل الربط فقط. */
  isPhone?: boolean;
  phonePairing?: {
    paired: boolean;
    deviceLabel?: string;
    roleLabel?: string;
    lastSyncLabel?: string;
    recentSync?: Array<{ type: string; title: string; sub?: string; ts: number; source?: string }>;
    onPaired?: () => void;
    onUnpair: () => void;
  };
}

const ENTITY_LABELS: Record<string, string> = {
  client: 'موكل',
  case: 'قضية',
  session: 'جلسة',
  document: 'مستند',
  archive: 'أرشيف',
  execution: 'إعلان / تنفيذ / خبراء',
  borrow: 'إعارة مستند',
  note: 'ملاحظة',
  audio_note: 'تسجيل صوتي',
  field_expense: 'مصروف ميداني',
};

const BLOCK_DURATION_PRESETS = [
  { label: '15 دقيقة', minutes: 15 },
  { label: 'ساعة واحدة', minutes: 60 },
  { label: '6 ساعات', minutes: 360 },
  { label: '24 ساعة', minutes: 1440 },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * شاشة الربط لغير المدير العام: قراءة حالة الاتصال واختبارها، ومدير الفرع
 * يربط أجهزة فرعه. لا نداءات إدارة إطلاقاً، ولا بانرات حمراء — كل شيء هادئ.
 */
const MeshLimitedView: React.FC<{
  role: UserRole;
  branchId: string;
  officeName: string;
  onNotify?: (msg: string) => void;
}> = ({ role, branchId, officeName, onNotify }) => {
  const [hub, setHub] = React.useState<string>('');
  const [port, setPort] = React.useState<number>(5050);
  const [reachable, setReachable] = React.useState<boolean | null>(null);
  const [latency, setLatency] = React.useState<number | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [pairing, setPairing] = React.useState<{ code: string; qrDataUrl: string; expiresAt: string } | null>(null);
  const [note, setNote] = React.useState<string>('');

  const canPair = role === 'branch_manager';

  const loadState = React.useCallback(async () => {
    try {
      const res = await fetchMeshConfig();
      const cfg = res?.config;
      if (cfg) {
        setHub(String(cfg.meshIp || ''));
        setPort(Number(cfg.port) || 5050);
      }
    } catch {
      setNote('تعذر قراءة إعدادات المكتب الآن. البرنامج يعمل محلياً، وتقدر تعيد المحاولة.');
    }
  }, []);

  React.useEffect(() => {
    void loadState();
  }, [loadState]);

  const runTest = async () => {
    setBusy(true);
    setNote('');
    try {
      const res = await testMeshConnection({ meshIp: hub || '127.0.0.1', port: port || 5050 });
      setReachable(Boolean(res?.reachable));
      setLatency(Number(res?.latencyMs) || null);
      if (!res?.reachable) setNote('المكتب مش مستجيب الآن. البرنامج يفضل شغال محلياً، ونجرب تاني لما يرجع.');
    } catch {
      setReachable(false);
      setNote('المكتب مش مستجيب الآن. البرنامج يفضل شغال محلياً.');
    } finally {
      setBusy(false);
    }
  };

  const issueCode = async () => {
    setBusy(true);
    setNote('');
    try {
      const out = await hubCreatePairingToken({ role: 'assistant_lawyer', branchId });
      if (!out) {
        setNote('تعذر توليد رمز الربط الآن. تأكد أن المكتب متاح وجرب تاني.');
        return;
      }
      setPairing({ code: out.pairing.code, qrDataUrl: out.qrDataUrl, expiresAt: out.pairing.expiresAt });
    } catch {
      setNote('تعذر توليد رمز الربط الآن.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 p-4" dir="rtl">
      <div className="liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <Radar className="w-4 h-4 text-amber-400" />
            <span>الربط الشبكي والمزامنة</span>
          </h2>
          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-white/5 border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300 font-bold">
            {ROLE_LABELS[role]}
          </span>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-300 leading-relaxed">
          {officeName} — التطبيق يعمل على هذا الجهاز بقاعدة بياناته المحلية. إدارة الشبكة والنسخ الاحتياطية
          والمفاتيح والاعتمادات عند المدير العام، والربط هنا للاتصال فقط.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-950/40 p-3">
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mb-1">عنوان المكتب</p>
            <p className="text-sm font-mono font-bold text-white" dir="ltr">{hub || 'غير معروف بعد'}</p>
          </div>
          <div className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-950/40 p-3">
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mb-1">المنفذ</p>
            <p className="text-sm font-mono font-bold text-white" dir="ltr">{port}</p>
          </div>
          <div className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-950/40 p-3">
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mb-1">حالة الاتصال</p>
            <p className={`text-sm font-bold ${reachable ? 'text-emerald-300' : 'text-slate-100'}`}>
              {reachable === null ? 'لم يُختبر بعد' : reachable ? `مستجيب${latency ? ` (${latency} ms)` : ''}` : 'غير مستجيب الآن'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void runTest()}
            disabled={busy}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-white/15 text-slate-200 text-xs font-bold hover:bg-white/5 disabled:opacity-50 cursor-pointer"
          >
            <Activity className={`w-4 h-4 text-amber-400 ${busy ? 'animate-pulse' : ''}`} />
            <span>اختبار الاتصال</span>
          </button>
          {canPair && (
            <button
              type="button"
              onClick={() => void issueCode()}
              disabled={busy}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 text-xs font-bold hover:from-amber-400 hover:to-amber-500 disabled:opacity-50 cursor-pointer"
            >
              <QrCode className="w-4 h-4" />
              <span>كود ربط لجهاز في فرعي</span>
            </button>
          )}
        </div>

        {note && (
          <p className="text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-500/25 rounded-xl p-3 leading-relaxed">
            {note}
          </p>
        )}

        {pairing && (
          <div className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-950/50 p-4 space-y-3">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">امسح الكود من التطبيق على الجهاز الجديد، أو اكتب الكود:</p>
            <p className="text-lg font-black tracking-[0.3em] text-amber-300 text-center" dir="ltr">{pairing.code}</p>
            {pairing.qrDataUrl && (
              <img src={pairing.qrDataUrl} alt="QR" className="mx-auto w-44 h-44 rounded-xl bg-white p-2" />
            )}
            <p className="text-[10px] text-slate-600 dark:text-slate-400 text-center" dir="ltr">expires {formatTime(pairing.expiresAt)}</p>
            <button
              type="button"
              onClick={() => {
                try {
                  void navigator.clipboard.writeText(pairing.code);
                  onNotify?.('تم نسخ كود الربط');
                } catch {
                  /* clipboard is optional */
                }
              }}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300 text-[11px] font-bold hover:bg-white/5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>نسخ الكود</span>
            </button>
          </div>
        )}

        {!canPair && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            ربط الأجهزة يتم من مدير الفرع أو المدير العام. لو محتاج جهازك يزامن، اطلب منهم كود ربط.
          </p>
        )}
      </div>
    </div>
  );
};

/**
 * شاشة الربط على الهاتف: نسخة فرعية من المكتب. مسح الكود + الحالة + فصل الربط.
 * لا إعدادات شبكة ولا إدارة — العنوان والمنفذ والتوكن بييجوا من الكود نفسه.
 */
const PhonePairingView: React.FC<{
  paired: boolean;
  deviceLabel?: string;
  roleLabel?: string;
  lastSyncLabel?: string;
  recentSync?: Array<{ type: string; title: string; sub?: string; ts: number; source?: string }>;
  onPaired: () => void;
  onUnpair: () => void;
}> = ({ paired, deviceLabel, roleLabel, lastSyncLabel, recentSync, onPaired, onUnpair }) => {
  const [confirmUnpair, setConfirmUnpair] = React.useState(false);
  const sinceLabel = (ts: number) => {
    const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
    if (mins < 1) return 'الآن';
    if (mins < 60) return `قبل ${mins} دقيقة`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `قبل ${hrs} ساعة`;
    const days = Math.round(hrs / 24);
    return days === 1 ? 'أمس' : `قبل ${days} يوم`;
  };

  return (
    <div className="space-y-4 p-4" dir="rtl">
      <div className="liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <QrCode className="w-4 h-4 text-amber-400" />
            <span>ربط هذا الهاتف بالمكتب</span>
          </h2>
          <span
            className={`text-[11px] px-2.5 py-0.5 rounded-full border font-bold ${
              paired
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20'
                : 'bg-white/5 text-slate-500 dark:text-slate-300 border-slate-200/70 dark:border-white/10'
            }`}
          >
            {paired ? 'مربوط' : 'غير مربوط'}
          </span>
        </div>

        {paired ? (
          <>
            <div className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-950/40 p-4 space-y-1">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {isOfficeHostEdition() ? 'السجل محفوظ على الجهاز ده باسم' : 'مربوط بالمكتب باسم'}
              </p>
              <p className="text-sm font-bold text-white">{deviceLabel || 'مستخدم'}</p>
              {roleLabel && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  الدور: {ROLE_LABELS[roleLabel as UserRole] || roleLabel}
                </p>
              )}
              <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                {isOfficeHostEdition()
                  ? 'ده جهاز المكتب الرئيسي: هو مصدر السجل، والأجهزة المربوطة هي اللي بتزامن معاه.'
                  : 'السجلات بتتزامن مع المكتب تلقائياً. لو المكتب مش متاح، الشغل بيكمل على الهاتف ويزامن أول ما يرجع.'}
              </p>
              {lastSyncLabel && (
                <p className="text-[11px] text-emerald-300 pt-1 font-semibold tabular-nums">آخر مزامنة ناجحة: {lastSyncLabel}</p>
              )}
            </div>

            {/* آخر ما تمت مزامنته — بدل الفراغ اللي كان في الشاشة */}
            <div className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-950/30 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[12px] font-bold text-slate-100 flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-amber-400" />
                  <span>آخر ما تمت مزامنته</span>
                </h3>
                <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">{recentSync?.length || 0} من آخر السجلات</span>
              </div>
              {recentSync && recentSync.length > 0 ? (
                <ul className="divide-y divide-white/5">
                  {recentSync.map((row, i) => (
                    <li key={`${row.type}-${i}-${row.ts}`} className="py-1.5 flex items-center gap-2">
                      <span className="shrink-0 text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-white/[0.06] border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300">
                        {row.type}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[11.5px] font-bold text-slate-100 truncate">{row.title}</span>
                        {row.sub ? <span className="block text-[10px] text-slate-500 dark:text-slate-400 truncate">{row.sub}</span> : null}
                      </span>
                      <span className="shrink-0 text-left">
                        <span className="block text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">{sinceLabel(row.ts)}</span>
                        <span className={`block text-[9.5px] font-semibold ${row.source === 'mobile' ? 'text-amber-300' : 'text-emerald-300'}`}>
                          {row.source === 'mobile' ? 'من الهاتف' : 'متزامن'}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 py-3 text-center">لسه مفيش سجلات متزامنة. أول ما تسجل موكل أو قضية هتظهر هنا.</p>
              )}
            </div>

            {confirmUnpair ? (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-3">
                <p className="text-[11px] text-amber-100 leading-relaxed">
                  فصل الربط بيوقف المزامنة على هذا الهاتف. البيانات المسجلة عليه تفضل موجودة.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmUnpair(false);
                      onUnpair();
                    }}
                    className="px-3.5 py-2 rounded-lg bg-amber-500 text-slate-950 text-[11px] font-bold cursor-pointer"
                  >
                    نعم، افصل الربط
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmUnpair(false)}
                    className="px-3.5 py-2 rounded-lg bg-white/10 text-slate-200 text-[11px] font-semibold cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmUnpair(true)}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-white/15 text-slate-200 text-xs font-bold hover:bg-white/5 cursor-pointer"
              >
                <ShieldOff className="w-4 h-4 text-amber-400" />
                <span>فصل الربط</span>
              </button>
            )}
          </>
        ) : null}

        {/* مدخل الربط لازم يكون موجود في كل حالة — مربوط أو غير مربوط أو مستني.
            جهاز مربوط بصف قديم على المكتب كان بيخفي الخانة تماماً، فيبقى
            الهاتف مستحيل يعاد ربطه من غير مسح بياناته. */}
        <div className="pt-1 space-y-2 border-t border-slate-200/70 dark:border-white/10">
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-300 pt-3">
            {paired ? 'ربط بكود جديد (بيستبدل الربط الحالي)' : 'ربط هذا الهاتف بكود من المكتب'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-300 leading-relaxed">
            امسح كود الربط اللي بيطلع من جهاز المكتب (المستخدمون والصلاحيات ← ربط جهاز)، أو اكتب الكود
            وعنوان المكتب تحت. الكود فيه عنوان المكتب والمنفذ والتوكن.
          </p>
          <PairingScanner onPaired={() => onPaired()} />
        </div>
      </div>
    </div>
  );
};

/**
 * رسالة عربية واضحة لفشل الاستعادة: بتقول السبب الحقيقي بدل كود إنجليزي جاف
 * زي DATABASE_WRITE_FAILED، وبتطمّن المستخدم إن بياناته الحالية ما اتغيرتش.
 */
function describeRestoreFailure(res: { error?: string; details?: string; rollbackPersisted?: boolean }): string {
  const details = res?.details ? ` (${res.details})` : '';
  const safeNote = res?.rollbackPersisted === false
    ? ' تنبيه: تعذر إرجاع قاعدة البيانات لحالتها السابقة؛ راجع مجلد البيانات.'
    : ' بياناتك الحالية لم تتغير.';
  switch (res?.error) {
    case 'INVALID_BACKUP_INTEGRITY':
      return 'فشل التحقق من سلامة النسخة؛ لم يتم تغيير البيانات.';
    case 'INVALID_BACKUP_FORMAT':
      return 'صيغة الملف لا تطابق نسخة LegalAI Pro الاحتياطية.';
    case 'INVALID_BACKUP_JSON':
      return 'تعذر قراءة ملف النسخة الاحتياطية.';
    case 'BACKUP_FILE_NOT_FOUND':
      return 'تعذر العثور على ملف النسخة المحدد.';
    case 'SAFETY_BACKUP_FAILED':
      return `تعذر إنشاء نسخة الأمان قبل الاستعادة، فتم إلغاء العملية.${details}`;
    case 'DATABASE_LOCKED':
      return `قاعدة البيانات الحالية مشفّرة بمفتاح ويندوز وتعذر فتحها على هذا الجهاز، فلم تُستبدل.${details}${safeNote}`;
    case 'DATABASE_WRITE_FAILED':
      return `تعذر حفظ قاعدة البيانات على القرص بعد الاستعادة.${details}${safeNote}`;
    default:
      return res?.error ? `فشلت الاستعادة: ${res.error}${details}` : 'فشلت استعادة النسخة الاحتياطية.';
  }
}

export const P2pSettingsPanel: React.FC<Props> = ({
  onNotify,
  officeName = 'المكتب القانوني الرئيسي - LegalAI Pro',
  onIngestMeshRecords,
  onApprovalsCountChange,
  onApprovalsListChange,
  onBeforeCreateBackup,
  onTriggerSync,
  syncStatus = 'idle',
  lastSyncTime,
  onExportJsonBackup,
  onImportJsonBackup,
  onOpenUsersPermissions,
  viewerRole = 'general_manager',
  viewerBranchId = 'main',
  isPhone = false,
  phonePairing,
}) => {
  const [config, setConfig] = useState<MeshConfig>({
    meshIp: '100.64.0.1',
    port: 5050,
    bindMode: 'all',
    requireApproval: true,
    allowNewPairing: true,
    autoBackupHours: 24,
    officeName,
  });
  const [interfaces, setInterfaces] = useState<MeshInterfaceInfo>({
    localIp: '127.0.0.1',
    meshIp: '100.64.0.1',
    hasDedicatedMesh: false,
    allMeshInterfaces: [],
    allLanInterfaces: [],
  });
  const [serverStatus, setServerStatus] = useState<MeshServerStatus>({
    isRunning: true,
    host: '0.0.0.0',
    port: 5050,
  });
  const [p2pStatus, setP2pStatus] = useState<P2pNodeStatus | null>(null);

  const [devices, setDevices] = useState<LawyerDeviceCredential[]>([]);
  const [approvals, setApprovals] = useState<PendingApprovalItem[]>([]);
  const [pendingReviewCount, setPendingReviewCount] = useState<number>(0);
  const [approvalFilter, setApprovalFilter] = useState<'pending_review' | 'approved' | 'rejected' | 'all'>('pending_review');
  const [expandedApprovalId, setExpandedApprovalId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmRejectAll, setConfirmRejectAll] = useState(false);

  const [backups, setBackups] = useState<LocalBackupInfo[]>([]);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);

  const [loading, setLoading] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [listenerBusy, setListenerBusy] = useState(false);
  const [scanningInterfaces, setScanningInterfaces] = useState(false);
  const [togglingPairing, setTogglingPairing] = useState(false);
  const [confirmRegenKeys, setConfirmRegenKeys] = useState(false);
  const [regeneratingKeys, setRegeneratingKeys] = useState(false);
  const [qrBusyDeviceId, setQrBusyDeviceId] = useState<string | null>(null);
  const [refreshingAudit, setRefreshingAudit] = useState(false);

  const [testResult, setTestResult] = useState<MeshTestResult | null>(null);
  const [showFirewallCmd, setShowFirewallCmd] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Issue New Lawyer Credential Form
  const [lawyerNameInput, setLawyerNameInput] = useState('');
  const [lawyerIdInput, setLawyerIdInput] = useState('');
  const [deviceNameInput, setDeviceNameInput] = useState('');
  const [spokeMeshIpInput, setSpokeMeshIpInput] = useState('');
  const [issuingDevice, setIssuingDevice] = useState(false);
  const [deviceOwners, setDeviceOwners] = useState<
    Record<string, { uid: string; displayName: string; email: string; roleLabel: string; branchLabel: string }>
  >({});

  const [issuedProvision, setIssuedProvision] = useState<{
    device: LawyerDeviceCredential;
    qrDataUrl?: string;
    payload?: any;
  } | null>(null);

  const [creatingBackup, setCreatingBackup] = useState(false);
  const [choosingBackupDir, setChoosingBackupDir] = useState(false);
  const [inspectingBackup, setInspectingBackup] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [confirmRestoreBackupName, setConfirmRestoreBackupName] = useState<string | null>(null);
  const [isBackupsExpanded, setIsBackupsExpanded] = useState(true);
  const [isAuditLogExpanded, setIsAuditLogExpanded] = useState(false);
  const [deletingBackupId, setDeletingBackupId] = useState<string | null>(null);
  const [confirmDeleteBackupId, setConfirmDeleteBackupId] = useState<string | null>(null);
  const [confirmDeleteAllBackups, setConfirmDeleteAllBackups] = useState(false);
  const [deletingAllBackups, setDeletingAllBackups] = useState(false);

  // Temporary Block Inline State
  const [blockingDeviceId, setBlockingDeviceId] = useState<string | null>(null);
  const [blockMinutes, setBlockMinutes] = useState<number>(60);
  const [blockReasonInput, setBlockReasonInput] = useState<string>('');
  const [deviceActionBusyId, setDeviceActionBusyId] = useState<string | null>(null);
  const [confirmDeleteDeviceId, setConfirmDeleteDeviceId] = useState<string | null>(null);

  const importJsonInputRef = React.useRef<HTMLInputElement>(null);

  const loadApprovalsByFilter = useCallback(
    async (filter: 'pending_review' | 'approved' | 'rejected' | 'all' = approvalFilter) => {
      const [shownItemsRaw, pendingItemsRaw] = await Promise.all([
        listPendingApprovals(filter),
        filter === 'pending_review' ? Promise.resolve(null) : listPendingApprovals('pending_review'),
      ]);
      const shownItems = (shownItemsRaw || []).filter(Boolean);
      const actualPending = (pendingItemsRaw ?? shownItems).filter(Boolean);
      setApprovals(shownItems);
      setPendingReviewCount(actualPending.length);
      onApprovalsCountChange?.(actualPending.length);
      onApprovalsListChange?.(actualPending);
    },
    [approvalFilter, onApprovalsCountChange, onApprovalsListChange]
  );

  const loadAll = useCallback(async () => {
    // الهاتف لا يقرأ إعدادات الشبكة ولا إدارتها: شاشته مسح كود وحالة فقط.
    if (isPhone) return;
    setLoading(true);
    try {
      const [cfgRes, devList, pendingListRaw, shownListRaw, bkpList, auditList, statusRes] = await Promise.all([
        fetchMeshConfig(),
        listLawyerDevices(),
        listPendingApprovals('pending_review'),
        approvalFilter === 'pending_review' ? Promise.resolve(null) : listPendingApprovals(approvalFilter),
        listLocalBackups(),
        fetchMeshAuditLog(60).catch(() => []),
        getP2pStatus().catch(() => null),
      ]);
      const pendingList = (pendingListRaw || []).filter(Boolean);
      const shownList = shownListRaw ? shownListRaw.filter(Boolean) : null;
      if (cfgRes.config) setConfig(cfgRes.config);
      if (cfgRes.interfaces) setInterfaces(cfgRes.interfaces);
      if (cfgRes.serverStatus) setServerStatus(cfgRes.serverStatus);
      if (statusRes) setP2pStatus(statusRes);
      setDevices(devList);
      setApprovals(shownList ?? pendingList);
      setPendingReviewCount(pendingList.length);
      onApprovalsCountChange?.(pendingList.length);
      onApprovalsListChange?.(pendingList);
      setBackups(bkpList);
      setAuditEntries(auditList);
    } catch (err: any) {
      onNotify?.(`تعذر تحميل إعدادات شبكة Mesh: ${err?.message || ''}`);
    } finally {
      setLoading(false);
    }
  }, [approvalFilter, onNotify, onApprovalsCountChange, onApprovalsListChange]);

  useEffect(() => {
    loadAll();
    const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
    const unsubs: Array<() => void> = [];
    const syncApprovalsOnly = () => {
      loadApprovalsByFilter(approvalFilter).catch(() => {});
    };

    if (api?.mesh?.onPendingReceived) {
      unsubs.push(api.mesh.onPendingReceived(syncApprovalsOnly));
    }

    if (api?.p2p?.onStatusChanged) {
      unsubs.push(
        api.p2p.onStatusChanged((status: P2pNodeStatus) => {
          if (status) {
            setP2pStatus(status);
            setServerStatus((prev) => ({
              ...prev,
              isRunning: Boolean(status.isActive ?? prev.isRunning),
              port: Number(status.port || prev.port),
            }));
          }
        })
      );
    }

    const pollApprovalsTimer = setInterval(syncApprovalsOnly, 10000);

    return () => {
      clearInterval(pollApprovalsTimer);
      unsubs.forEach((u) => {
        try { u(); } catch {}
      });
    };
  }, [loadAll, loadApprovalsByFilter, approvalFilter]);

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      const res = await saveMeshConfig(config);
      if (res.success && res.config) {
        setConfig(res.config);
        if (res.interfaces) setInterfaces(res.interfaces);
        if (res.serverStatus) setServerStatus(res.serverStatus);
        onNotify?.(`تم حفظ إعدادات عقدة المكتب وتفعيل الاستماع على المنفذ ${res.config.port}`);
      } else {
        onNotify?.(res.error || 'تعذر حفظ الإعدادات');
      }
    } finally {
      setSavingConfig(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    try {
      const res = await testMeshConnection({ meshIp: config.meshIp, port: config.port });
      setTestResult(res);
      if (res.reachable) {
        onNotify?.(`الاتصال ناجح مع عقدة المكتب (${res.latencyMs}ms)`);
      } else {
        onNotify?.(`تعذر الوصول إلى ${config.meshIp}:${config.port}`);
      }
    } finally {
      setTestingConn(false);
    }
  };

  const handleListenerControl = async () => {
    setListenerBusy(true);
    try {
      const wasRunning = serverStatus.isRunning;
      const res = wasRunning ? await restartMeshListener() : await startMeshListener();
      if (res.success) {
        if (res.status) setP2pStatus(res.status);
        const portVal = res.serverStatus?.port || res.status?.port || config.port;
        setServerStatus((prev) => ({
          ...prev,
          ...(res.serverStatus || {}),
          isRunning: true,
          port: portVal,
        }));
        onNotify?.(
          wasRunning
            ? `تمت إعادة تشغيل مستمع الشبكة على المنفذ ${portVal}`
            : `تم تشغيل مستمع الشبكة على المنفذ ${portVal}`
        );
      } else {
        onNotify?.(res.error || 'تعذر تشغيل مستمع الشبكة');
      }
    } catch (err: any) {
      onNotify?.(err?.message || 'تعذر التحكم في مستمع الشبكة');
    } finally {
      setListenerBusy(false);
    }
  };

  const handleScanInterfaces = async () => {
    setScanningInterfaces(true);
    try {
      const res = await detectMeshInterfaces();
      if (res.interfaces) {
        setInterfaces(res.interfaces);
        const foundMesh = res.interfaces.allMeshInterfaces?.length || 0;
        const foundLan = res.interfaces.allLanInterfaces?.length || 0;
        onNotify?.(`تم تحديث واجهات الشبكة (${foundMesh} Mesh، ${foundLan} شبكة محلية)`);
      }
    } catch (err: any) {
      onNotify?.(err?.message || 'تعذر فحص واجهات الشبكة');
    } finally {
      setScanningInterfaces(false);
    }
  };

  const handleToggleAllowPairing = async () => {
    const currentAllowed = p2pStatus?.allowNewPairing ?? config.allowNewPairing ?? true;
    const nextAllowed = !currentAllowed;
    setTogglingPairing(true);
    try {
      const res = await setAllowNewPairing(nextAllowed);
      if (res.success) {
        if (res.status) setP2pStatus(res.status);
        else setP2pStatus((prev) => (prev ? { ...prev, allowNewPairing: res.allowNewPairing } : prev));
        setConfig((prev) => ({ ...prev, allowNewPairing: res.allowNewPairing }));
        onNotify?.(
          res.allowNewPairing
            ? 'تم تفعيل استقبال إقران الأجهزة الجديدة'
            : 'تم إيقاف استقبال إقران الأجهزة الجديدة مؤقتاً'
        );
      } else {
        onNotify?.(res.error || 'تعذر تحديث سياسة الإقران');
      }
    } catch (err: any) {
      onNotify?.(err?.message || 'تعذر تحديث سياسة الإقران');
    } finally {
      setTogglingPairing(false);
    }
  };

  const handleRegenerateKeys = async () => {
    setRegeneratingKeys(true);
    try {
      const res = await regenerateP2pKeys();
      if (res.success) {
        setConfirmRegenKeys(false);
        const [freshDevices, freshStatus] = await Promise.all([
          listLawyerDevices(),
          getP2pStatus().catch(() => null),
        ]);
        setDevices(freshDevices);
        if (freshStatus) setP2pStatus(freshStatus);
        onNotify?.('تم تجديد مفاتيح تشفير عقدة المكتب بنجاح — يجب إعادة مسح QR للهواتف المربوطة');
      } else {
        onNotify?.(res.error || 'تعذر تجديد مفاتيح التشفير');
      }
    } catch (err: any) {
      onNotify?.(err?.message || 'تعذر تجديد مفاتيح التشفير');
    } finally {
      setRegeneratingKeys(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [users, branches] = await Promise.all([hubListUsers(), hubListBranches().catch(() => null)]);
      if (cancelled || !users) return;
      const branchNames: Record<string, string> = {};
      (branches || []).forEach((b) => {
        branchNames[b.id] = b.name;
      });
      const map: Record<string, { uid: string; displayName: string; email: string; roleLabel: string; branchLabel: string }> = {};
      users.forEach((user) => {
        const ids = Array.isArray((user as any).deviceIds) ? (user as any).deviceIds : [];
        ids.forEach((deviceId: string) => {
          map[String(deviceId)] = {
            uid: String(user.uid || ''),
            displayName: String(user.displayName || ''),
            email: String(user.email || ''),
            roleLabel: ROLE_LABELS[(user.role as UserRole) || 'assistant_lawyer'] || String(user.role || ''),
            branchLabel: branchNames[String(user.branchId || 'main')] || String(user.branchId || 'main'),
          };
        });
      });
      setDeviceOwners(map);
    })();
    return () => {
      cancelled = true;
    };
  }, [devices.length]);

  const handleUnbindDevice = async (deviceId: string) => {
    setDeviceActionBusyId(deviceId);
    try {
      const res = await hubUnbindDeviceResult(deviceId);
      onNotify?.(res.ok ? 'تم إلغاء ربط الجهاز وإيقاف توكنه.' : `تعذر إلغاء ربط الجهاز: ${res.message}`);
      if (res.ok) setDevices(await listLawyerDevices());
    } finally {
      setDeviceActionBusyId(null);
    }
  };

  const handleShowDeviceQr = async (dev: LawyerDeviceCredential) => {
    setQrBusyDeviceId(dev.deviceId);
    try {
      const res = await generateDeviceProvisionQr({
        deviceId: dev.deviceId,
        lawyerId: dev.lawyerId,
        lawyerName: dev.lawyerName,
        meshIp: config.meshIp,
        port: config.port,
        authToken: dev.authToken || undefined,
      });
      if (res.success) {
        setIssuedProvision({
          device: res.device || dev,
          qrDataUrl: res.qrDataUrl,
          payload: res.payload,
        });
        onNotify?.(`تم توليد رمز QR الخاص بالمحامي: ${dev.lawyerName}`);
      } else {
        onNotify?.(res.error || 'تعذر توليد رمز QR للجهاز');
      }
    } catch (err: any) {
      onNotify?.(err?.message || 'تعذر توليد رمز QR للجهاز');
    } finally {
      setQrBusyDeviceId(null);
    }
  };

  const handleIssueDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lawyerNameInput.trim()) {
      onNotify?.('يرجى إدخال اسم المحامي أولاً');
      return;
    }
    setIssuingDevice(true);
    try {
      const res = await issueLawyerDevice({
        lawyerName: lawyerNameInput.trim(),
        lawyerId: lawyerIdInput.trim() || undefined,
        deviceName: deviceNameInput.trim() || `هاتف ${lawyerNameInput.trim()}`,
        meshIp: spokeMeshIpInput.trim() || undefined,
        serverMeshIp: config.meshIp,
      });
      if (res.success && res.device) {
        setIssuedProvision({
          device: res.device,
          qrDataUrl: res.qrDataUrl,
          payload: res.payload,
        });
        setLawyerNameInput('');
        setLawyerIdInput('');
        setDeviceNameInput('');
        setSpokeMeshIpInput('');
        const updated = await listLawyerDevices();
        setDevices(updated);
        onNotify?.(`تم إصدار هوية ورمز تحقق للمحامي ${res.device.lawyerName}`);
      } else {
        onNotify?.(res.error || 'فشل إصدار هوية المحامي');
      }
    } finally {
      setIssuingDevice(false);
    }
  };

  const handleRevoke = async (deviceId: string) => {
    setDeviceActionBusyId(deviceId);
    try {
      const res = await revokeLawyerDevice(deviceId);
      if (res.success) {
        if (blockingDeviceId === deviceId) setBlockingDeviceId(null);
        setDevices(await listLawyerDevices());
        onNotify?.('تم إيقاف صلاحية الجهاز وإبقاء سجله بالحالة "موقوف" مع قطع الاتصال عنه فوراً');
      } else {
        onNotify?.(res.error || 'تعذر إيقاف صلاحية الجهاز');
      }
    } finally {
      setDeviceActionBusyId(null);
    }
  };

  const handleActivate = async (deviceId: string) => {
    setDeviceActionBusyId(deviceId);
    try {
      const res = await activateLawyerDevice(deviceId);
      if (res.success) {
        if (confirmDeleteDeviceId === deviceId) setConfirmDeleteDeviceId(null);
        setDevices(await listLawyerDevices());
        onNotify?.('تمت إعادة تفعيل الجهاز واستعادة صلاحية المزامنة');
      } else {
        onNotify?.(res.error || 'تعذر إعادة تفعيل الجهاز');
      }
    } finally {
      setDeviceActionBusyId(null);
    }
  };

  const handleDeleteDevice = async (deviceId: string) => {
    setDeviceActionBusyId(deviceId);
    try {
      const res = await deleteLawyerDevice(deviceId);
      if (res.success) {
        setConfirmDeleteDeviceId(null);
        if (issuedProvision?.device?.deviceId === deviceId) {
          setIssuedProvision(null);
        }
        setDevices(await listLawyerDevices());
        onNotify?.('تم حذف الجهاز الموقوف من لائحة المحامين نهائياً');
      } else {
        onNotify?.(res.message || res.error || 'تعذر حذف الجهاز من اللائحة');
      }
    } finally {
      setDeviceActionBusyId(null);
    }
  };

  const handleConfirmBlock = async (deviceId: string) => {
    setDeviceActionBusyId(deviceId);
    try {
      const mins = Number.isFinite(blockMinutes) && blockMinutes > 0 ? blockMinutes : 60;
      const res = await blockLawyerDevice(deviceId, mins, blockReasonInput.trim());
      if (res.success) {
        setBlockingDeviceId(null);
        setBlockReasonInput('');
        setDevices(await listLawyerDevices());
        onNotify?.(`تم حظر الجهاز مؤقتاً لمدة ${mins} دقيقة وقطع المزامنة عنه`);
      } else {
        onNotify?.(res.error || 'تعذر حظر الجهاز مؤقتاً');
      }
    } finally {
      setDeviceActionBusyId(null);
    }
  };

  const handleUnblock = async (deviceId: string) => {
    setDeviceActionBusyId(deviceId);
    try {
      const res = await unblockLawyerDevice(deviceId);
      if (res.success) {
        setDevices(await listLawyerDevices());
        onNotify?.('تم فك الحظر المؤقت عن الجهاز واستعادة اتصاله');
      } else {
        onNotify?.(res.error || 'تعذر فك الحظر عن الجهاز');
      }
    } finally {
      setDeviceActionBusyId(null);
    }
  };

  const handleApprove = async (item: PendingApprovalItem) => {
    const res = await approvePendingSubmission(item.id);
    if (res.success) {
      await loadApprovalsByFilter(approvalFilter);
      if (res.deletedId || item.operation === 'delete') {
        const delId = res.deletedId || item.recordId;
        const delAt = res.deletedAt || new Date().toISOString();
        if (delId && onIngestMeshRecords) {
          onIngestMeshRecords({
            deletedIds: { [delId]: delAt },
          });
        }
      } else {
        const rec = res.savedRecord || item.record;
        if (rec && onIngestMeshRecords) {
          onIngestMeshRecords({
            cases: item.entityType === 'case' ? [rec] : [],
            clients: item.entityType === 'client' ? [rec] : [],
            sessions: item.entityType === 'session' ? [rec] : [],
            documents: item.entityType === 'document' ? [rec] : [],
            archive: item.entityType === 'archive' ? [rec] : [],
            executions: item.entityType === 'execution' ? [rec] : [],
            borrowings: item.entityType === 'borrow' ? [rec] : [],
            notes: item.entityType === 'note' ? [rec] : [],
            audioNotes: item.entityType === 'audio_note' ? [rec] : [],
            fieldExpenses: item.entityType === 'field_expense' ? [rec] : [],
          });
        }
      }
      onNotify?.(
        item.operation === 'delete'
          ? `تم اعتماد حذف (${ENTITY_LABELS[item.entityType] || item.entityType}): ${item.summary}`
          : `تم اعتماد وإدراج (${ENTITY_LABELS[item.entityType] || item.entityType}): ${item.summary}`
      );
    } else {
      onNotify?.(res.error || 'تعذر اعتماد السجل');
    }
  };

  const handleReject = async (item: PendingApprovalItem) => {
    const res = await rejectPendingSubmission(item.id, 'رفض من مدير المكتب');
    if (res.success) {
      await loadApprovalsByFilter(approvalFilter);
      onNotify?.(`تم رفض التعديل الميداني: ${item.summary}`);
    }
  };

  const handleApproveAll = async () => {
    const pendingList = approvals.filter((item) => item.status === 'pending_review');
    if (pendingList.length === 0) return;
    setBulkBusy(true);
    let approvedCount = 0;
    try {
      for (const item of pendingList) {
        const res = await approvePendingSubmission(item.id);
        if (res.success) {
          approvedCount++;
          if (res.deletedId || item.operation === 'delete') {
            const delId = res.deletedId || item.recordId;
            const delAt = res.deletedAt || new Date().toISOString();
            if (delId && onIngestMeshRecords) {
              onIngestMeshRecords({ deletedIds: { [delId]: delAt } });
            }
          } else {
            const rec = res.savedRecord || item.record;
            if (rec && onIngestMeshRecords) {
              onIngestMeshRecords({
                cases: item.entityType === 'case' ? [rec] : [],
                clients: item.entityType === 'client' ? [rec] : [],
                sessions: item.entityType === 'session' ? [rec] : [],
                documents: item.entityType === 'document' ? [rec] : [],
                archive: item.entityType === 'archive' ? [rec] : [],
                executions: item.entityType === 'execution' ? [rec] : [],
                borrowings: item.entityType === 'borrow' ? [rec] : [],
                notes: item.entityType === 'note' ? [rec] : [],
                audioNotes: item.entityType === 'audio_note' ? [rec] : [],
                fieldExpenses: item.entityType === 'field_expense' ? [rec] : [],
              });
            }
          }
        }
      }
      await loadApprovalsByFilter(approvalFilter);
      onNotify?.(`تم اعتماد وإدراج ${approvedCount} سجل ميداني دفعة واحدة`);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleRejectAll = async () => {
    const pendingList = approvals.filter((item) => item.status === 'pending_review');
    if (pendingList.length === 0) return;
    setBulkBusy(true);
    let rejectedCount = 0;
    try {
      for (const item of pendingList) {
        const res = await rejectPendingSubmission(item.id, 'رفض جماعي من مدير المكتب');
        if (res.success) rejectedCount++;
      }
      setConfirmRejectAll(false);
      await loadApprovalsByFilter(approvalFilter);
      onNotify?.(`تم رفض ${rejectedCount} تعديل معلق دفعة واحدة`);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleRefreshAuditLog = async () => {
    setRefreshingAudit(true);
    try {
      const entries = await fetchMeshAuditLog(60);
      setAuditEntries(entries);
      onNotify?.(`تم تحديث سجل تغييرات البيانات (${entries.length} عملية)`);
    } catch {
      onNotify?.('تعذر تحديث سجل التغييرات');
    } finally {
      setRefreshingAudit(false);
    }
  };

  const handleExportAuditLog = () => {
    if (auditEntries.length === 0) return;
    const blob = new Blob([JSON.stringify(auditEntries, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `legalai_audit_log_${new Date().toISOString().split('T')[0]}.json`;
    link.click();
    URL.revokeObjectURL(url);
    onNotify?.('تم تصدير سجل تغييرات البيانات بصيغة JSON');
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    try {
      await onBeforeCreateBackup?.();
      const res = await createLocalBackup('manual');
      if (res.success) {
        setBackups(await listLocalBackups());
        const latestConfig = await fetchMeshConfig();
        if (latestConfig.config) setConfig(latestConfig.config);
        const prunedText = res.prunedCount ? ` (تم حذف ${res.prunedCount} نسخة أقدم تلقائياً)` : '';
        onNotify?.(`تم إنشاء نسخة احتياطية كاملة: ${res.fileName}${prunedText}`);
      } else {
        onNotify?.(res.error || 'تعذر إنشاء النسخة الاحتياطية');
      }
    } catch (err: any) {
      onNotify?.(err?.message === 'BACKUP_DIRECTORY_MUST_BE_SEPARATE' ? 'اختر مجلداً منفصلاً عن مجلد بيانات التطبيق' : (err?.message || 'تعذر إنشاء النسخة الاحتياطية'));
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleChooseBackupDirectory = async () => {
    const directory = await chooseBackupDirectory();
    if (!directory) return;
    setChoosingBackupDir(true);
    const previousExternalAt = config.lastExternalBackupAt;
    try {
      await onBeforeCreateBackup?.();
      const res = await saveMeshConfig({ backupDirectory: directory });
      if (!res.success) throw new Error(res.error || 'تعذر حفظ المجلد');
      setConfig(res.config);
      let prunedCount = 0;
      if (res.config.lastExternalBackupAt === previousExternalAt) {
        const initialExternalBackup = await createLocalBackup('auto');
        if (!initialExternalBackup.success) throw new Error(initialExternalBackup.error || 'تعذر إنشاء النسخة الأولى في المجلد المحدد');
        prunedCount = initialExternalBackup.prunedCount || 0;
        const latestConfig = await fetchMeshConfig();
        if (latestConfig.config) setConfig(latestConfig.config);
      }
      setBackups(await listLocalBackups());
      const prunedSuffix = prunedCount > 0 ? ` مع حذف ${prunedCount} نسخة أقدم` : '';
      onNotify?.(`تم اعتماد مسار الحفظ وإنشاء نسخة احتياطية كاملة بنجاح${prunedSuffix}`);
    } catch (err: any) {
      onNotify?.(err?.message === 'BACKUP_DIRECTORY_MUST_BE_SEPARATE' ? 'يجب اختيار مجلد منفصل عن مجلد بيانات التطبيق' : (err?.message || 'تعذر حفظ المجلد'));
    } finally {
      setChoosingBackupDir(false);
    }
  };

  const handleRestoreExternalBackup = async () => {
    const backupPath = await chooseBackupFile(config.backupDirectory || undefined);
    if (!backupPath) return;
    setInspectingBackup(true);
    let inspection;
    try {
      inspection = await inspectBackupFile(backupPath);
      if (!inspection.success) {
        const errors: Record<string, string> = {
          BACKUP_FILE_NOT_FOUND: 'تعذر العثور على ملف النسخة المحدد.',
          INVALID_BACKUP_JSON: 'الملف ليس نسخة احتياطية سليمة أو تعذر قراءته.',
          INVALID_BACKUP_FORMAT: 'صيغة الملف لا تطابق نسخة LegalAI Pro الاحتياطية.',
          INVALID_BACKUP_INTEGRITY: 'فشل فحص بصمة النسخة؛ قد يكون الملف تالفاً أو عُدّل بعد إنشائه.',
          INVALID_BACKUP_COLLECTION: `تحتوي النسخة على بيانات غير سليمة (${inspection.collection || 'غير محدد'}).`,
        };
        throw new Error(errors[inspection.error || ''] || inspection.error || 'تعذر فحص النسخة');
      }
    } catch (err: any) {
      onNotify?.(err?.message || 'تعذر فحص النسخة الاحتياطية');
      return;
    } finally {
      setInspectingBackup(false);
    }
    const counts = inspection.counts || { cases: 0, clients: 0, sessions: 0, documents: 0, financeTransactions: 0 };
    const integrityText = inspection.integrityStatus === 'verified' ? 'تم التحقق من بصمة SHA-256' : 'نسخة قديمة بلا بصمة تحقق';
    const summary = [
      `الملف: ${inspection.fileName}`,
      `النوع: نسخة احتياطية كاملة${inspection.hasUiSettings ? ' (شاملة لإعدادات المكتب والواجهة)' : ''}`,
      `التاريخ: ${inspection.createdAt ? formatNumber(new Date(inspection.createdAt)) : 'غير متاح'}`,
      `الحجم: ${formatBytes(inspection.sizeBytes || 0)}`,
      `الحالة: ${integrityText}`,
      `المحتوى: ${counts.clients} موكل • ${counts.cases} قضية • ${counts.sessions} جلسة • ${counts.documents} مستند • ${counts.financeTransactions} حركة مالية`,
      'سيتم استبدال بيانات التطبيق وإعدادات الواجهة بهذه النسخة كاملةً مع حفظ نسخة أمان تلقائية قبل الاستعادة. هل تريد الاستمرار؟',
    ].join('\n');
    if (!window.confirm(summary)) return;
    setRestoringId('external');
    try {
      const res = await restoreLocalBackupFromPath(backupPath);
      if (!res.success) {
        throw new Error(describeRestoreFailure(res));
      }
      await loadAll();
      const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
      const all = api?.getAllData ? await api.getAllData() : null;
      if (all?.success && all.data && onIngestMeshRecords) {
        onIngestMeshRecords({ ...all.data, restored: true });
      }
      onNotify?.(
        res.recoveredFromLocked
          ? `تمت استعادة النسخة (${inspection.fileName || res.restoredFrom || ''}). قاعدة البيانات القديمة التي تعذر فتحها محفوظة بجانبها باسم ${res.lockedFilePreservedAs || '‎.locked'} ولم تُمسح.`
          : `تمت استعادة النسخة (${inspection.fileName || res.restoredFrom || ''})`
      );
    } catch (err: any) {
      onNotify?.(err?.message || 'تعذرت استعادة الملف');
    } finally {
      setRestoringId(null);
    }
  };

  const handleRestoreBackup = async (fileName: string) => {
    setRestoringId(fileName);
    try {
      const res = await restoreLocalBackup(fileName);
      if (res.success) {
        setConfirmRestoreBackupName(null);
        await loadAll();
        const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
        if (api?.getAllData && onIngestMeshRecords) {
          const all = await api.getAllData();
          if (all?.success && all.data) {
            onIngestMeshRecords({ ...all.data, restored: true });
          }
        }
        onNotify?.(
          res.recoveredFromLocked
            ? `تمت استعادة البيانات من النسخة (${fileName}). قاعدة البيانات القديمة التي تعذر فتحها محفوظة بجانبها باسم ${res.lockedFilePreservedAs || '‎.locked'} ولم تُمسح.`
            : `تمت استعادة البيانات من النسخة (${fileName})`
        );
      } else {
        onNotify?.(describeRestoreFailure(res));
      }
    } finally {
      setRestoringId(null);
    }
  };

  const handleDeleteBackup = async (fileName: string) => {
    setDeletingBackupId(fileName);
    try {
      const res = await deleteLocalBackup(fileName);
      if (res.success) {
        setConfirmDeleteBackupId(null);
        setBackups(await listLocalBackups());
        onNotify?.(`تم حذف النسخة الاحتياطية المحلية: ${fileName}`);
      } else {
        onNotify?.(res.error || 'تعذر حذف النسخة الاحتياطية');
      }
    } finally {
      setDeletingBackupId(null);
    }
  };

  const handleDeleteAllBackups = async () => {
    setDeletingAllBackups(true);
    try {
      const res = await deleteAllLocalBackups();
      if (res.success) {
        setConfirmDeleteAllBackups(false);
        setConfirmDeleteBackupId(null);
        setBackups(await listLocalBackups());
        onNotify?.(`تم حذف جميع النسخ الاحتياطية المحلية (${res.deletedCount ?? 0})`);
      } else {
        onNotify?.(res.error || 'تعذر حذف النسخ الاحتياطية');
      }
    } finally {
      setDeletingAllBackups(false);
    }
  };

  const firewallCommand = `netsh advfirewall firewall add rule name="LegalAI Pro Mesh Hub (${config.port})" dir=in action=allow protocol=TCP localport=${config.port}`;

  const isPairingAllowed = p2pStatus?.allowNewPairing ?? config.allowNewPairing ?? true;

  if (isPhone) {
    return (
      <div className="flex flex-col gap-3 text-right" dir="rtl">
        <PhonePairingView
          paired={Boolean(phonePairing?.paired)}
          deviceLabel={phonePairing?.deviceLabel}
          roleLabel={phonePairing?.roleLabel}
          lastSyncLabel={phonePairing?.lastSyncLabel}
          recentSync={phonePairing?.recentSync}
          onPaired={() => phonePairing?.onPaired?.()}
          onUnpair={() => phonePairing?.onUnpair?.()}
        />
        <HubConnectionCard onNotify={onNotify} />
        <LegacyDataNotice />
        <SyncDiagnosticCard refreshToken={phonePairing?.lastSyncLabel} />
      </div>
    );
  }

  if (viewerRole !== 'general_manager') {
    return (
      <MeshLimitedView
        role={viewerRole}
        branchId={viewerBranchId}
        officeName={officeName}
        onNotify={onNotify}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3 text-right" dir="rtl">
      {/* Top Status Strip */}
      <div className="shrink-0 liquid-glass liquid-glass-card rounded-xl border border-slate-200/70 dark:border-white/10 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
            <h2 className="text-sm font-bold text-slate-100">
              محطة ربط المكتب عبر الشبكة الافتراضية الخاصة (Mesh VPN Hub-and-Spoke)
            </h2>
            {lastSyncTime && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/[0.06] border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300 tabular-nums">
                آخر مزامنة: {lastSyncTime}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            تواصل مباشر ومشفر عبر WireGuard / Tailscale / NetBird بدون خوادم سحابية وسيطة — تخزين محلي أولاً (Offline-First) مع مراجعة واعتماد مدير المكتب.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs tabular-nums">
          <div className="px-3 py-1.5 rounded-lg bg-white/[0.04] border border-slate-200/70 dark:border-white/10">
            <span className="text-slate-500 dark:text-slate-400 block text-[10px]">حالة المستمع</span>
            <span className={serverStatus.isRunning ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
              {serverStatus.isRunning ? `نشط :${serverStatus.port}` : 'متوقف'}
            </span>
          </div>
          <button
            type="button"
            onClick={handleToggleAllowPairing}
            disabled={togglingPairing}
            title="تشغيل/إيقاف استقبال أجهزة جديدة على مستوى الشبكة (الربط نفسه من شاشة المستخدمين)"
            className="px-3 py-1.5 rounded-lg bg-white/[0.04] border border-slate-200/70 dark:border-white/10 hover:bg-white/[0.08] cursor-pointer disabled:opacity-50"
          >
            <span className="text-slate-500 dark:text-slate-400 block text-[10px]">حالة الإقران</span>
            <span className={isPairingAllowed ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
              {togglingPairing ? '...' : isPairingAllowed ? 'مفعل' : 'متوقف'}
            </span>
          </button>
          <div className="px-3 py-1.5 rounded-lg bg-white/[0.04] border border-slate-200/70 dark:border-white/10">
            <span className="text-slate-500 dark:text-slate-400 block text-[10px]">بانتظار الاعتماد</span>
            <span className={pendingReviewCount > 0 ? 'text-amber-400 font-bold' : 'text-slate-200 font-bold'}>
              {pendingReviewCount}
            </span>
          </div>

          {onTriggerSync && (
            <button
              type="button"
              onClick={() => onTriggerSync()}
              disabled={syncStatus === 'syncing'}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer transition whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`} />
              <span>{syncStatus === 'syncing' ? 'جارِ المزامنة...' : 'مزامنة المكتب الآن'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleListenerControl}
            disabled={listenerBusy}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer transition whitespace-nowrap shrink-0 disabled:opacity-60 ${
              serverStatus.isRunning
                ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/30 text-rose-300'
            }`}
          >
            {listenerBusy ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : serverStatus.isRunning ? (
              <RotateCcw className="w-3.5 h-3.5" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>{serverStatus.isRunning ? 'إعادة تشغيل المستمع' : 'تشغيل المستمع'}</span>
          </button>

          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-slate-200/70 dark:border-white/10 text-slate-200 text-xs font-semibold cursor-pointer transition whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      <div className="liquid-glass rounded-2xl border border-slate-200/70 dark:border-white/10 p-3 sm:p-4 space-y-4">
      {/* Section 1: Mesh VPN Endpoint & Port Configuration */}
      <form onSubmit={handleSaveConfig} className="liquid-glass liquid-glass-card rounded-xl border border-slate-200/70 dark:border-white/10 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-white/10">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-bold text-slate-100">
              1. إعدادات عنوان الشبكة الافتراضية ومنفذ الاستقبال (Hub Endpoint)
            </h3>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {interfaces.hasDedicatedMesh
                ? `واجهة VPN مكتشفة: ${interfaces.dedicatedMeshIp}`
                : `شبكة محلية: ${interfaces.localIp}`}
            </span>
            <button
              type="button"
              onClick={handleScanInterfaces}
              disabled={scanningInterfaces}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-slate-200/70 dark:border-white/10 text-slate-200 text-[11px] font-semibold cursor-pointer transition whitespace-nowrap shrink-0 disabled:opacity-50"
              title="إعادة فحص واجهات الشبكة وVPN المتاحة على الجهاز"
            >
              <Radar className={`w-3.5 h-3.5 text-amber-400 ${scanningInterfaces ? 'animate-spin' : ''}`} />
              <span>{scanningInterfaces ? 'جارِ الفحص...' : 'فحص واجهات الشبكة'}</span>
            </button>
          </div>
        </div>

        {/* Detected Network Interfaces Quick-Fill */}
        {((interfaces.allMeshInterfaces && interfaces.allMeshInterfaces.length > 0) ||
          (interfaces.allLanInterfaces && interfaces.allLanInterfaces.length > 0)) && (
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="text-slate-500 dark:text-slate-400">واجهات الشبكة المكتشفة على الجهاز:</span>
            {interfaces.allMeshInterfaces?.map((iface) => (
              <button
                key={`${iface.name}-${iface.ip}`}
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, meshIp: iface.ip }))}
                className="px-2 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-mono tabular-nums cursor-pointer transition"
              >
                {iface.name}: {iface.ip}
              </button>
            ))}
            {interfaces.allLanInterfaces?.slice(0, 3).map((iface) => (
              <button
                key={`${iface.name}-${iface.ip}`}
                type="button"
                onClick={() => setConfig((prev) => ({ ...prev, meshIp: iface.ip }))}
                className="px-2 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300 font-mono tabular-nums cursor-pointer transition"
              >
                {iface.name}: {iface.ip}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div className="md:col-span-2">
            <label className="block text-slate-500 dark:text-slate-300 font-semibold mb-1.5">
              عنوان المكتب في الشبكة الافتراضية (Mesh IP / Hostname):
            </label>
            <input
              type="text"
              dir="ltr"
              value={config.meshIp}
              onChange={(e) => setConfig({ ...config, meshIp: e.target.value })}
              placeholder="100.64.0.1"
              className="w-full liquid-glass-input rounded-lg px-3 py-2 text-slate-100 font-mono tabular-nums focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-semibold mb-1.5">
              منفذ خدمة Mesh (مش منفذ الربط):
            </label>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              dir="ltr"
              value={String(config.port ?? '')}
              onChange={(e) => setConfig({ ...config, port: Number(e.target.value) || 5050 })}
              className="w-full liquid-glass-input rounded-lg px-3 py-2 text-slate-100 font-mono tabular-nums focus:outline-none"
            />
            <p className="mt-1 text-[10px] leading-4 text-slate-500 dark:text-slate-400">
              خدمة Mesh القديمة. الربط والمزامنة مش بيمشوا على المنفذ ده.
            </p>
          </div>

          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-semibold mb-1.5">نطاق الاستماع (Bind Mode):</label>
            <select
              value={config.bindMode}
              onChange={(e) =>
                setConfig({ ...config, bindMode: e.target.value === 'mesh_only' ? 'mesh_only' : 'all' })
              }
              className="w-full liquid-glass-input rounded-lg px-3 py-2 text-slate-100 focus:outline-none cursor-pointer"
            >
              <option value="all" className="bg-slate-900">كل الواجهات (0.0.0.0)</option>
              <option value="mesh_only" className="bg-slate-900">عنوان Mesh VPN فقط</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          {/* التعديل الوارد من أي جهاز بيتعرض على مدير المكتب دايمًا — مفيش مفتاح
              يطفّي القاعدة، فمفيش مفتاح في الشاشة. */}
          <p className="text-[11px] leading-5 text-slate-300">
            كل تعديل جاي من هاتف محامي بيوصل كطلب اعتماد لمدير المكتب. لما جهازين يعدّلوا نفس
            السجل، بيتحوّلوا لمراجعة واحدة فيها النسختين، والمدير يعتمد واحدة أو يرفض الاتنين.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testingConn}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-xs font-bold cursor-pointer transition"
            >
              <Activity className={`w-3.5 h-3.5 ${testingConn ? 'animate-spin' : ''}`} />
              <span>{testingConn ? 'جارِ الاختبار...' : 'اختبار الاتصال'}</span>
            </button>

            <button
              type="submit"
              disabled={savingConfig}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer transition"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{savingConfig ? 'جارِ الحفظ...' : 'حفظ وإعادة ربط المنفذ'}</span>
            </button>
          </div>
        </div>

        {testResult && (
          <div
            className={`p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
              testResult.reachable
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {testResult.reachable ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0" />
              )}
              <span>
                {testResult.reachable
                  ? `الخدمة متاحة وتستجيب على ${testResult.url}`
                  : `الخدمة لم تستجب الآن على ${testResult.url || 'العنوان الحالي'}${testResult.error ? ` (${testResult.error})` : ''}`}
              </span>
            </div>
            <span className="font-mono tabular-nums font-bold">{testResult.latencyMs} ms</span>
          </div>
        )}

        {/* Windows Firewall Helper */}
        <div className="pt-2 border-t border-slate-200/70 dark:border-white/10">
          <button
            type="button"
            onClick={() => setShowFirewallCmd((v) => !v)}
            className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 hover:text-amber-300 cursor-pointer transition"
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>{showFirewallCmd ? 'إخفاء أمر جدار حماية ويندوز' : 'عرض أمر فتح المنفذ في جدار حماية ويندوز (Windows Firewall)'}</span>
          </button>

          {showFirewallCmd && (
            <div className="mt-2 p-2.5 rounded-lg bg-slate-950/70 border border-slate-200/70 dark:border-white/10 flex items-center justify-between gap-2">
              <code className="text-[11px] font-mono text-amber-300 overflow-x-auto" dir="ltr">
                {firewallCommand}
              </code>
              <button
                type="button"
                onClick={() => handleCopy(firewallCommand, 'fw')}
                className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-slate-200 text-[11px] shrink-0 cursor-pointer flex items-center gap-1"
              >
                {copiedId === 'fw' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>نسخ</span>
              </button>
            </div>
          )}
        </div>
      </form>

      {/* Section 2: bound devices (pairing itself happens in the users screen) */}
      <div className="liquid-glass liquid-glass-card rounded-xl border border-slate-200/70 dark:border-white/10 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-white/10">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-bold text-slate-100">2. الأجهزة المربوطة بالمكتب</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 text-xs tabular-nums">
            <span className="text-emerald-300 font-semibold">
              المفعّلة: {devices.filter((d) => d.status !== 'revoked' && d.status !== 'blocked' && d.isActive !== false).length}
            </span>
            <span className="text-rose-300 font-semibold">
              ملغاة: {devices.filter((d) => d.status === 'revoked' || d.isActive === false).length}
            </span>
            <button
              type="button"
              onClick={() => onOpenUsersPermissions?.()}
              className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-[11px] font-bold cursor-pointer flex items-center gap-1.5 transition"
            >
              <Users className="w-3.5 h-3.5" />
              <span>صلاحيات المستخدمين</span>
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-800 dark:text-sky-200 leading-relaxed">
          الربط يتم من «المستخدمون والصلاحيات ← ربط جهاز جديد بمسح رمز QR». هذه القائمة للعرض وإلغاء الربط فقط،
          والقائمة تعرض الحساب والفرع المرتبطين بكل جهاز.
        </div>

        {devices.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            لا توجد أجهزة مربوطة بعد. اربط جهازاً من شاشة «المستخدمون والصلاحيات».
          </div>
        ) : (
          <div className="divide-y divide-white/10 border-t border-slate-200/70 dark:border-white/10">
            {devices.map((dev) => {
              const isRevoked = dev.status === 'revoked' || dev.isActive === false || (!dev.authToken && !dev.sessionToken);
              const isBlocked =
                !isRevoked &&
                dev.status === 'blocked' &&
                (Boolean(dev.wipePending) || Boolean(dev.blockedUntil && new Date(dev.blockedUntil).getTime() > Date.now()));
              const owner = deviceOwners[dev.deviceId];
              const isBusy = deviceActionBusyId === dev.deviceId;

              return (
                <div key={dev.deviceId} className="py-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 font-bold text-slate-100">
                        <span>{owner?.displayName || dev.lawyerName || dev.deviceName}</span>
                        {isRevoked && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30">
                            ملغى
                          </span>
                        )}
                        {isBlocked && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            محظور مؤقتاً
                          </span>
                        )}
                        {!isRevoked && !isBlocked && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            مفعّل
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] text-slate-500 dark:text-slate-300 flex flex-wrap gap-3">
                        <span>
                          الحساب:{' '}
                          <strong className="text-slate-100">
                            {owner ? `${owner.displayName || owner.email || owner.uid}` : 'غير مرتبط بحساب'}
                          </strong>
                        </span>
                        {owner && (
                          <span>
                            الدور: <strong className="text-amber-300">{owner.roleLabel}</strong>
                          </span>
                        )}
                        {owner && (
                          <span>
                            الفرع: <strong className="text-sky-300">{owner.branchLabel}</strong>
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums flex flex-wrap gap-3" dir="ltr">
                        <span>device: {dev.deviceId}</span>
                        {dev.meshIp && <span>ip: {dev.meshIp}</span>}
                        {dev.lastSyncAt && <span>lastSync: {formatNumber(new Date(dev.lastSyncAt))}</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {!isRevoked && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleUnbindDevice(dev.deviceId)}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                          <span>إلغاء الربط</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Section 3: Pending Approval Queue */}
      <div id="pending-approvals-section" className="liquid-glass liquid-glass-card rounded-xl border border-slate-200/70 dark:border-white/10 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200/70 dark:border-white/10">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-bold text-slate-100">
              3. طابور المراجعة والاعتماد الميداني (Pending Approvals)
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-lg bg-white/[0.04] border border-slate-200/70 dark:border-white/10 p-0.5 text-[11px]">
              {(
                [
                  { id: 'pending_review', label: `بانتظار الاعتماد (${pendingReviewCount})` },
                  { id: 'approved', label: 'المعتمدة' },
                  { id: 'rejected', label: 'المرفوضة' },
                  { id: 'all', label: 'الكل' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setApprovalFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition whitespace-nowrap ${
                    approvalFilter === tab.id
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-500 dark:text-slate-300 hover:text-amber-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {approvalFilter === 'pending_review' && approvals.length > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={handleApproveAll}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-[11px] cursor-pointer transition whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>اعتماد الكل ({approvals.length})</span>
                </button>

                {confirmRejectAll ? (
                  <div className="flex items-center gap-1 bg-rose-500/15 border border-rose-500/30 rounded-lg px-2 py-1 text-[11px]">
                    <button
                      type="button"
                      disabled={bulkBusy}
                      onClick={handleRejectAll}
                      className="text-rose-300 font-bold hover:underline cursor-pointer whitespace-nowrap"
                    >
                      تأكيد رفض الكل
                    </button>
                    <span className="text-slate-500 dark:text-slate-400">·</span>
                    <button
                      type="button"
                      onClick={() => setConfirmRejectAll(false)}
                      className="text-slate-500 dark:text-slate-300 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => setConfirmRejectAll(true)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 font-semibold text-[11px] cursor-pointer transition whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    <span>رفض الكل</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {approvals.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {approvalFilter === 'pending_review'
              ? 'لا توجد تعديلات معلقة من المحامين في المحاكم حالياً.'
              : 'لا توجد سجلات في هذا التصنيف حالياً.'}
          </div>
        ) : (
          <div className="divide-y divide-white/10 pr-1">
            {approvals.map((item) => {
              const isExpanded = expandedApprovalId === item.id;
              return (
                <div key={item.id} className="py-3 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                          {ENTITY_LABELS[item.entityType] || item.entityType}
                        </span>
                        {item.operation === 'delete' && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px] font-bold">
                            طلب حذف
                          </span>
                        )}
                        {item.status === 'approved' && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                            معتمد
                          </span>
                        )}
                        {item.status === 'rejected' && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px] font-bold">
                            مرفوض
                          </span>
                        )}
                        <span className="font-bold text-slate-100">{item.summary}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-3 tabular-nums">
                        <span>المرسل: {item.lawyerName} ({item.lawyerId})</span>
                        <span>الوقت: {formatNumber(new Date(item.submittedAt))}</span>
                        <span className="font-mono text-[10px]">UUID: {item.recordId}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setExpandedApprovalId(isExpanded ? null : item.id)}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-slate-200/70 dark:border-white/10 text-slate-200 font-semibold text-xs cursor-pointer transition whitespace-nowrap shrink-0"
                        title="معاينة كافة حقول السجل المرسل"
                      >
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        <span>{isExpanded ? 'إخفاء التفاصيل' : 'معاينة التفاصيل'}</span>
                      </button>

                      {item.status === 'pending_review' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleApprove(item)}
                            className={`flex items-center gap-1 px-3 py-1.5 rounded-lg font-bold text-xs cursor-pointer transition whitespace-nowrap shrink-0 ${
                              item.operation === 'delete'
                                ? 'bg-rose-500 hover:bg-rose-400 text-slate-950'
                                : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{item.operation === 'delete' ? 'اعتماد الحذف' : 'اعتماد وإدراج'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReject(item)}
                            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 font-semibold text-xs cursor-pointer transition whitespace-nowrap shrink-0"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>رفض</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="p-3 rounded-lg bg-slate-950/60 border border-slate-200/70 dark:border-white/10 text-[11px] font-mono text-slate-300 overflow-x-auto" dir="ltr">
                      <pre className="whitespace-pre-wrap break-words leading-relaxed">
                        {safeJsonStringify(item.recordPreview || item.record || {}, { maxDepth: 3, maxLength: 2000 })}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Section 4: Local Backups & Recovery (Collapsible - collapsed by default) */}
      <div className={`liquid-glass liquid-glass-card rounded-xl border border-slate-200/70 dark:border-white/10 p-5 ${isBackupsExpanded ? 'space-y-4' : ''}`}>
        <div
          className={`flex flex-wrap items-center justify-between gap-3 ${
            isBackupsExpanded ? 'pb-3 border-b border-slate-200/70 dark:border-white/10' : ''
          }`}
        >
          <div className="flex items-center gap-2.5">
            <DatabaseBackup className="w-4 h-4 text-amber-400 shrink-0" />
            <h3 className="text-sm font-bold text-slate-100">
              4. النسخ الاحتياطي المحلي واستعادة قاعدة البيانات (Local Backups)
            </h3>
            <span className="text-[11px] px-2 py-0.5 rounded-md bg-white/[0.05] border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300 font-mono tabular-nums">
              {backups.length} نسخة
            </span>
          </div>

          <button
            type="button"
            onClick={() => setIsBackupsExpanded((prev) => !prev)}
            aria-expanded={isBackupsExpanded}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-slate-200/70 dark:border-white/10 text-slate-200 font-semibold text-xs cursor-pointer transition"
            title={isBackupsExpanded ? 'ضم البطاقة وإخفاء المحتوى' : 'تكبير وعرض النسخ الاحتياطي المحلي'}
          >
            {isBackupsExpanded ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-amber-400" />
                <span>ضم البطاقة</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-amber-400" />
                <span>تكبير</span>
              </>
            )}
          </button>
        </div>

        {isBackupsExpanded && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/70 dark:border-white/10 bg-white/[0.03] p-4">
              <div className="min-w-0 flex-1 text-xs text-slate-500 dark:text-slate-300">
                <div className="font-semibold">مسار حفظ النسخ الاحتياطية الكاملة</div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  ملف ذاكرة واحد شامل (الموكلون، الجلسات، القضايا، الحسابات، وإعدادات المكتب والواجهة) • الإبقاء على أحدث نسختين فقط وحذف الأقدم تلقائياً
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400" dir="ltr">
                  {config.backupDirectory || 'المسار الداخلي الافتراضي للتطبيق (يمكنك اختيار مجلد دائم خارج التثبيت)'}
                </div>
                {config.lastExternalBackupAt && <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400">آخر نسخة في المسار المحدد: {formatNumber(new Date(config.lastExternalBackupAt))}</div>}
                {config.lastBackupError && <div className="mt-1 text-[11px] text-rose-300">فشل آخر نسخ تلقائي: {config.lastBackupError}</div>}
              </div>
              <button type="button" onClick={handleChooseBackupDirectory} disabled={choosingBackupDir} className="rounded-lg border border-slate-200/70 dark:border-white/10 bg-white/[0.06] hover:bg-white/[0.12] px-3.5 py-2 text-xs font-semibold text-slate-200 cursor-pointer disabled:opacity-50">{choosingBackupDir ? 'جارِ حفظ المسار...' : 'اختيار مجلد الحفظ'}</button>
              <button type="button" onClick={async () => { try { const result = await openBackupDirectory(); if (!result.success) onNotify?.(result.error || 'تعذر فتح مجلد النسخ'); } catch (error: any) { onNotify?.(error?.message || 'تعذر فتح مجلد النسخ'); } }} className="rounded-lg border border-slate-200/70 dark:border-white/10 bg-white/[0.06] hover:bg-white/[0.12] px-3.5 py-2 text-xs font-semibold text-slate-200 cursor-pointer">فتح مجلد النسخ</button>
              <button type="button" onClick={handleRestoreExternalBackup} disabled={restoringId === 'external' || inspectingBackup} className="rounded-lg border border-sky-400/30 bg-sky-500/20 hover:bg-sky-500/30 px-3.5 py-2 text-xs font-semibold text-sky-200 cursor-pointer disabled:opacity-50">{restoringId === 'external' ? 'جارِ الاستعادة...' : inspectingBackup ? 'جارِ فحص النسخة...' : 'استعراض نسخة واستعادتها'}</button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={config.autoBackupHours}
                  onChange={(e) => {
                    const hours = Number(e.target.value);
                    setConfig((prev) => ({ ...prev, autoBackupHours: hours }));
                    saveMeshConfig({ autoBackupHours: hours }).catch(() => {});
                  }}
                  className="liquid-glass-input rounded-lg px-2.5 py-1.5 text-xs text-slate-200 cursor-pointer"
                >
                  <option value={0} className="bg-slate-900">يدوي فقط</option>
                  <option value={1} className="bg-slate-900">تلقائي كل ساعة</option>
                  <option value={24} className="bg-slate-900">تلقائي يومياً</option>
                </select>

                <button
                  type="button"
                  onClick={handleCreateBackup}
                  disabled={creatingBackup}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer transition disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <HardDriveDownload className="w-3.5 h-3.5" />
                  <span>{creatingBackup ? 'جارِ الحفظ...' : 'إنشاء نسخة احتياطية الآن'}</span>
                </button>

                <input
                  type="file"
                  ref={importJsonInputRef}
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    onImportJsonBackup?.(e);
                    e.target.value = '';
                  }}
                />

                {onExportJsonBackup && (
                  <button
                    type="button"
                    onClick={onExportJsonBackup}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-bold text-xs cursor-pointer transition whitespace-nowrap shrink-0"
                    title="تحميل نسخة JSON فورية للبيانات كاملة"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تصدير JSON فوري</span>
                  </button>
                )}

                {onImportJsonBackup && (
                  <button
                    type="button"
                    onClick={() => importJsonInputRef.current?.click()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 font-bold text-xs cursor-pointer transition whitespace-nowrap shrink-0"
                    title="استيراد واسترجاع نسخة JSON"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>استيراد JSON</span>
                  </button>
                )}
              </div>

              {backups.length > 0 && (
                <div>
                  {confirmDeleteAllBackups ? (
                    <div className="flex items-center gap-1.5 bg-rose-500/10 border border-rose-500/30 rounded-lg px-2.5 py-1 text-xs">
                      <span className="text-rose-200 font-semibold">حذف جميع النسخ ({backups.length})؟</span>
                      <button
                        type="button"
                        disabled={deletingAllBackups}
                        onClick={handleDeleteAllBackups}
                        className="px-2.5 py-0.5 rounded bg-rose-500 hover:bg-rose-400 text-slate-950 font-bold cursor-pointer disabled:opacity-50"
                      >
                        {deletingAllBackups ? 'جارِ الحذف...' : 'نعم، احذف الكل'}
                      </button>
                      <button
                        type="button"
                        disabled={deletingAllBackups}
                        onClick={() => setConfirmDeleteAllBackups(false)}
                        className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer disabled:opacity-50"
                      >
                        إلغاء
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteAllBackups(true)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 font-semibold text-xs cursor-pointer transition whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>حذف كل النسخ الاحتياطية</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {backups.length === 0 ? (
              <div className="py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                لا توجد نسخ احتياطية محفوظة بعد. اضغط على «إنشاء نسخة احتياطية الآن» لحفظ لقطة محلية كاملة.
              </div>
            ) : (
              <div className="divide-y divide-white/10 pr-1">
                {backups.map((b) => {
                  const isRestoring = restoringId === b.fileName;
                  const isDeleting = deletingBackupId === b.fileName;
                  const isConfirmingDelete = confirmDeleteBackupId === b.fileName;

                  return (
                    <div key={b.fileName} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="space-y-0.5">
                        <div className="font-mono font-semibold text-slate-200" dir="ltr">
                          {b.fileName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums flex flex-wrap gap-3">
                          <span>التاريخ: {formatNumber(new Date(b.createdAt))}</span>
                          <span>الحجم: {formatBytes(b.sizeBytes)}</span>
                          <span className="text-sky-300">{b.hasUiSettings ? 'ذاكرة كاملة (مع إعدادات الواجهة)' : 'نسخة كاملة'}</span>
                          <span className={b.integrityStatus === 'invalid' ? 'text-rose-300' : b.integrityStatus === 'verified' ? 'text-emerald-300' : 'text-amber-300'}>
                            {b.integrityStatus === 'verified' ? 'سلامة النسخة: متحقق منها' : b.integrityStatus === 'invalid' ? 'سلامة النسخة: فشل التحقق' : 'نسخة قديمة بلا بصمة'}
                          </span>
                          {b.counts && (
                            <span>
                              ({b.counts.clients} موكل • {b.counts.cases} قضية • {b.counts.sessions} جلسة
                              {typeof b.counts.documents === 'number' ? ` • ${b.counts.documents} مستند` : ''}
                              {typeof b.counts.financeTransactions === 'number' ? ` • ${b.counts.financeTransactions} حركة مالية` : ''})
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {confirmRestoreBackupName === b.fileName ? (
                          <div className="flex items-center gap-1.5 bg-amber-500/15 border border-amber-500/30 rounded-lg px-2 py-1">
                            <span className="text-[11px] text-amber-200 font-semibold">استعادة هذه النسخة؟</span>
                            <button
                              type="button"
                              disabled={isRestoring}
                              onClick={() => handleRestoreBackup(b.fileName)}
                              className="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              {isRestoring ? 'جارِ...' : 'تأكيد'}
                            </button>
                            <button
                              type="button"
                              disabled={isRestoring}
                              onClick={() => setConfirmRestoreBackupName(null)}
                              className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-slate-200 text-[11px] cursor-pointer disabled:opacity-50"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRestoreBackupName(b.fileName)}
                            disabled={isRestoring || isDeleting || b.integrityStatus === 'invalid'}
                            title={b.integrityStatus === 'invalid' ? 'فشل التحقق من سلامة هذه النسخة، لذلك تم إيقاف الاستعادة.' : 'استعادة النسخة'}
                            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-slate-200/70 dark:border-white/10 text-slate-200 font-semibold text-xs cursor-pointer transition disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
                            <span>{isRestoring ? 'جارِ الاستعادة...' : 'استعادة'}</span>
                          </button>
                        )}

                        {isConfirmingDelete ? (
                          <div className="flex items-center gap-1.5 bg-rose-500/10 border border-rose-500/30 rounded-lg px-2 py-1">
                            <span className="text-[11px] text-rose-200 font-semibold">تأكيد الحذف؟</span>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => handleDeleteBackup(b.fileName)}
                              className="px-2 py-0.5 rounded bg-rose-500 hover:bg-rose-400 text-slate-950 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              {isDeleting ? 'جارِ الحذف...' : 'حذف نهائي'}
                            </button>
                            <button
                              type="button"
                              disabled={isDeleting}
                              onClick={() => setConfirmDeleteBackupId(null)}
                              className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-slate-200 text-[11px] cursor-pointer disabled:opacity-50"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteBackupId(b.fileName)}
                            disabled={isRestoring || isDeleting}
                            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 font-semibold text-xs cursor-pointer transition disabled:opacity-50 whitespace-nowrap shrink-0"
                            title="حذف هذه النسخة الاحتياطية"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>حذف</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Section 5: Data Changes Audit Log (Collapsed by default, expands only on click) */}
      <section className={`liquid-glass liquid-glass-card rounded-xl border border-slate-200/70 dark:border-white/10 p-5 ${isAuditLogExpanded ? 'space-y-3' : ''}`}>
        <div
          role="button"
          tabIndex={0}
          aria-expanded={isAuditLogExpanded}
          onClick={() => setIsAuditLogExpanded((prev) => !prev)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setIsAuditLogExpanded((prev) => !prev);
            }
          }}
          className={`flex flex-wrap items-center justify-between gap-3 cursor-pointer select-none ${
            isAuditLogExpanded ? 'pb-2 border-b border-slate-200/70 dark:border-white/10' : ''
          }`}
          title={isAuditLogExpanded ? 'اضغط لضم السجل' : 'اضغط لعرض سجل تغييرات البيانات'}
        >
          <div>
            <h3 className="text-sm font-bold text-slate-100">5. سجل تغييرات البيانات (Audit Log)</h3>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">يسجل نوع العملية ووقتها ومعرّف السجل فقط، دون حفظ محتوى ملفات الموكلين.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border border-slate-200/70 dark:border-white/10 bg-white/[0.05] px-2.5 py-1 text-[11px] text-slate-500 dark:text-slate-300 tabular-nums">
              {auditEntries.length} عملية
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleRefreshAuditLog();
              }}
              disabled={refreshingAudit}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-slate-200/70 dark:border-white/10 text-slate-200 text-[11px] font-semibold cursor-pointer transition whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingAudit ? 'animate-spin' : ''}`} />
              <span>تحديث السجل</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleExportAuditLog();
              }}
              disabled={auditEntries.length === 0}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-[11px] font-semibold cursor-pointer transition whitespace-nowrap shrink-0 disabled:opacity-40"
            >
              <FileJson className="w-3.5 h-3.5" />
              <span>تصدير السجل (JSON)</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsAuditLogExpanded((prev) => !prev);
              }}
              aria-expanded={isAuditLogExpanded}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-slate-200/70 dark:border-white/10 text-slate-200 font-semibold text-xs cursor-pointer transition whitespace-nowrap shrink-0"
              title={isAuditLogExpanded ? 'ضم السجل وإخفاء المحتوى' : 'فرد وعرض سجل تغييرات البيانات'}
            >
              {isAuditLogExpanded ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5 text-amber-400" />
                  <span>ضم السجل</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5 text-amber-400" />
                  <span>عرض السجل</span>
                </>
              )}
            </button>
          </div>
        </div>
        {isAuditLogExpanded && (
          auditEntries.length ? (
            <div className="divide-y divide-white/10 pr-1">
              {auditEntries.map((entry, index) => (
                <div key={`${entry.at}-${entry.recordId}-${index}`} className="flex flex-wrap justify-between gap-2 py-2 text-xs">
                  <span className="text-slate-200">
                    {entry.action === 'create'
                      ? 'إنشاء'
                      : entry.action === 'delete'
                      ? 'حذف'
                      : entry.action === 'restore'
                      ? 'استعادة'
                      : entry.action === 'approve'
                      ? 'اعتماد'
                      : entry.action === 'reject'
                      ? 'رفض'
                      : entry.action === 'pair'
                      ? 'إقران'
                      : 'تعديل'}{' '}
                    {entry.entityType === 'client'
                      ? 'موكل'
                      : entry.entityType === 'case'
                      ? 'قضية'
                      : entry.entityType === 'session'
                      ? 'جلسة'
                      : entry.entityType === 'backup'
                      ? 'نسخة احتياطية'
                      : entry.entityType === 'document'
                      ? 'مستند'
                      : entry.entityType === 'execution'
                      ? 'إجراء تنفيذ'
                      : entry.entityType === 'borrow'
                      ? 'إعارة'
                      : entry.entityType === 'note'
                      ? 'ملاحظة'
                      : entry.entityType === 'device'
                      ? 'جهاز'
                      : entry.entityType === 'security'
                      ? 'سياسة الأمان'
                      : 'سجل'}
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400" dir="ltr">{entry.recordId}</span>
                  <time className="text-slate-600 dark:text-slate-400 tabular-nums">{formatNumber(new Date(entry.at))}</time>
                </div>
              ))}
            </div>
          ) : <p className="text-xs text-slate-600 dark:text-slate-400">لا توجد تغييرات مسجلة بعد.</p>
        )}
      </section>
      </div>
    </div>
  );
};
