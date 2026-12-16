import React, { useState, useRef, useEffect } from 'react';
import { isOfficeHostEdition } from '../lib/hubEndpoint';
import { readReminderSettings, writeReminderSettings, DEFAULT_REMINDER_SETTINGS } from '../lib/sessionReminders';
import { OfficeNotices, type LocalAgendaStatus } from '../lib/nativeOfficeNotices';
import { isNativeShell } from '../lib/hubEndpoint';
import {
  Palette as PaletteIcon,
  Sun,
  Moon,
  UserCheck,
  FolderGit2,
  Save,
  Sparkles,
  FolderOpen,
  Copy,
  Check,
  FolderSearch,
  RefreshCw,
  Info,
  Trash2,
  ShieldAlert,
  Monitor,
  RotateCcw,
  Bell,
} from 'lucide-react';
import {
  LawyerProfile,
  Palette,
  ThemeMode,
  DEFAULT_APP_BASE_PATH,
  DEFAULT_CLIENTS_BASE_PATH,
  DEFAULT_UI_ZOOM,
  MIN_UI_ZOOM,
  MAX_UI_ZOOM,
  Client,
  CaseItem,
  Session,
  ExecutionItem,
  BorrowItem,
  NoteItem,
} from '../types';
import { PALETTE_CONFIGS, THEME_ORDER } from '../config/themePalettes';
import { WorkspaceCardShell } from './ui/WorkspaceCardShell';
import { PairingScanner } from './PairingScanner';
import { SectionHeaderBar } from './ui/SectionHeaderBar';
import { FullBackupPanel } from './FullBackupPanel';
import { JsonBackupCard } from './JsonBackupCard';

interface Props {
  themeMode: ThemeMode;
  palette: Palette;
  opacity: number;
  uiZoom?: number;
  welcomeUser: string;
  welcomeRole: string;
  basePath: string;
  clientsBasePath?: string;
  profile: LawyerProfile;
  onUpdateThemeMode: (mode: ThemeMode) => void;
  onUpdatePalette: (palette: Palette) => void;
  onUpdateOpacity: (val: number) => void;
  onUpdateUiZoom?: (val: number, options?: { silent?: boolean }) => void;
  onResetUiZoom?: () => void;
  onSaveWelcome: (user: string, role: string) => void;
  onSaveBasePath: (path: string) => void;
  onSaveClientsBasePath?: (path: string) => void;
  onSaveProfile: (profile: LawyerProfile) => void;
  onOpenFolder?: (path: string, label: string) => void;
  pairing?: {
    paired: boolean;
    hubUrl?: string;
    canManageMesh?: boolean;
    onPaired: () => void;
    onOpenMeshPanel?: () => void;
  };
  onResetAllData?: () => void;
  onNotify?: (msg: string) => void;
  jsonBackup?: {
    onBeforeCreateBackup?: () => Promise<unknown> | unknown;
    onExport?: () => void;
    onImport?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  };
  clients?: Client[];
  cases?: CaseItem[];
  sessions?: Session[];
  executions?: ExecutionItem[];
  borrowings?: BorrowItem[];
  notes?: NoteItem[];
}

export const SettingsTab: React.FC<Props> = ({
  themeMode,
  palette,
  opacity,
  uiZoom = DEFAULT_UI_ZOOM,
  welcomeUser,
  welcomeRole,
  basePath,
  clientsBasePath = DEFAULT_CLIENTS_BASE_PATH,
  profile,
  onUpdateThemeMode,
  onUpdatePalette,
  onUpdateOpacity,
  onUpdateUiZoom,
  onResetUiZoom,
  onSaveWelcome,
  onSaveBasePath,
  onSaveClientsBasePath,
  onSaveProfile,
  onOpenFolder,
  pairing,
  onResetAllData,
  onNotify,
  jsonBackup,
}) => {
  const phoneNoPaths = isNativeShell();
  const backupApi = window.electronAPI?.platform === 'win32' ? window.electronAPI.backup : undefined;
  const [reminderSettings, setReminderSettings] = useState(() => readReminderSettings());
  const applyReminderSettings = (patch: { enabled?: boolean; nightBefore?: string; sameDay?: string }) => {
    const next = writeReminderSettings(patch);
    setReminderSettings(next);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('legalai-reminders-updated'));
  };
  const [agendaStatus, setAgendaStatus] = useState<(LocalAgendaStatus & { notify: boolean }) | null>(null);
  const [agendaStatusTick, setAgendaStatusTick] = useState(0);
  useEffect(() => {
    if (!isNativeShell()) return;
    let cancelled = false;
    const read = async () => {
      try {
        const [status, permission] = await Promise.all([
          OfficeNotices.localAgendaStatus(),
          OfficeNotices.permissionStatus().catch(() => ({ allowed: false })),
        ]);
        if (!cancelled) setAgendaStatus({ ...status, notify: Boolean(permission?.allowed) });
      } catch {
        if (!cancelled) setAgendaStatus(null);
      }
    };
    const timer = setTimeout(read, 400);
    const bump = () => setAgendaStatusTick((v) => v + 1);
    const onVisible = () => { if (!document.hidden) void read(); };
    window.addEventListener('legalai-reminders-updated', bump);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener('legalai-reminders-updated', bump);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [agendaStatusTick, reminderSettings.enabled, reminderSettings.nightBefore, reminderSettings.sameDay]);
  const [wUser, setWUser] = useState(welcomeUser);
  const [wRole, setWRole] = useState(welcomeRole);
  const [bPath, setBPath] = useState(basePath);
  const [cPath, setCPath] = useState(clientsBasePath);
  const [prof, setProf] = useState<LawyerProfile>(profile);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showPairing, setShowPairing] = useState(false);

  useEffect(() => {
    setProf(profile);
  }, [profile]);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const basePathPickerRef = useRef<HTMLInputElement>(null);
  const clientsPathPickerRef = useRef<HTMLInputElement>(null);

  const handleCopy = (text: string, keyName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(keyName);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleSaveAllPaths = () => {
    onSaveBasePath(bPath.trim() || DEFAULT_APP_BASE_PATH);
    if (onSaveClientsBasePath) {
      onSaveClientsBasePath(cPath.trim() || DEFAULT_CLIENTS_BASE_PATH);
    }
  };

  return (
    <WorkspaceCardShell
      isFullscreen={isFullscreen}
      onCloseFullscreen={() => setIsFullscreen(false)}
    >
      <SectionHeaderBar
        icon={<PaletteIcon className="w-5 h-5 text-amber-500 dark:text-amber-400 shrink-0" />}
        title="إعدادات النظام والمظهر وهوية المحامي ومسارات الملفات"
        subtitle="تخصيص الواجهة الزجاجية، لوحة الترحيب، مسارات الحفظ المحلية، وبطاقة هوية المحامي"
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
      />
      <div className={isFullscreen ? 'flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 space-y-4' : 'p-3 sm:p-5 space-y-4'}>
      {/* Hidden file pickers for browsing local folders */}
      <input
        type="file"
        ref={basePathPickerRef}
        onChange={(e) => {
          const files = e.target.files;
          if (files && files.length > 0) {
            const folderName = files[0].webkitRelativePath?.split('/')[0] || files[0].name;
            setBPath(`${DEFAULT_APP_BASE_PATH}\\${folderName}`);
          }
        }}
        className="hidden"
        {...{ webkitdirectory: '', directory: '' }}
        multiple
      />
      <input
        type="file"
        ref={clientsPathPickerRef}
        onChange={(e) => {
          const files = e.target.files;
          if (files && files.length > 0) {
            const folderName = files[0].webkitRelativePath?.split('/')[0] || files[0].name;
            setCPath(`${bPath}\\${folderName}`);
          }
        }}
        className="hidden"
        {...{ webkitdirectory: '', directory: '' }}
        multiple
      />

      {(backupApi || jsonBackup) && <section id="backup-screen" className="p-4 liquid-glass liquid-glass-card rounded-2xl space-y-3 border border-slate-200/70 dark:border-white/10 shadow-xl">
        <h3 className="text-sm font-bold text-slate-100">النسخ الاحتياطي: نسخة سريعة ونسخة كاملة مشفرة</h3>
        <p className="text-xs text-slate-500 dark:text-slate-300">مكان واحد للاتنين: تعمل نسخة، تشوف آخر نسخة راحت فين وامتى وحجمها، وتستعيد من أي واحدة فيهم.</p>
        <JsonBackupCard {...(jsonBackup || {})} onNotify={onNotify} />
        {backupApi && <FullBackupPanel api={backupApi} />}
      </section>}
      {/* 1. Appearance & Customization */}
      <div className="p-6 liquid-glass liquid-glass-card rounded-2xl space-y-4 fast-gpu border border-slate-200/70 dark:border-white/10 shadow-xl">
        <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
          <PaletteIcon className="w-4 h-4 text-amber-400" />
          <span>تخصيص نمط الواجهة الزجاجية السائلة (Liquid Glass) والألوان ودرجة الشفافية</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Opacity slider */}
          <div className="p-4 liquid-glass rounded-xl border border-[#f1fcfc]/80 space-y-2.5">
            <div className="flex justify-between text-xs font-semibold">
              <span className="text-slate-500 dark:text-slate-300">درجة شفافية الزجاج السائل:</span>
              <span className="text-amber-400 font-bold">{Math.round(opacity * 100)}%</span>
            </div>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={opacity}
              onChange={(e) => onUpdateOpacity(parseFloat(e.target.value))}
              className="w-full accent-amber-400 cursor-pointer"
            />
            <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 font-medium pt-0.5">
              <span>0% لوح زجاجي مصقول</span>
              <span>100% شفافية متوسطة</span>
            </div>
          </div>

          {/* Palette selector */}
          <div className="p-4 liquid-glass rounded-xl border border-slate-200/70 dark:border-white/10 space-y-2.5">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-300 block">
              ثيمات المكتب (الزجاج السائل):
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2 pt-0.5">
              {THEME_ORDER.map((id) => {
                const cfg = PALETTE_CONFIGS[id];
                const active = palette === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onUpdatePalette(id)}
                    title={cfg.label}
                    className={`text-right rounded-xl border px-2.5 py-2 transition-all cursor-pointer ${
                      active
                        ? 'border-[var(--accent-primary)] shadow-[0_0_14px_var(--accent-glow)] scale-[1.02]'
                        : 'border-slate-200/70 dark:border-white/10 hover:border-[var(--accent-border)]'
                    }`}
                    style={{ background: cfg.appBg }}
                  >
                    <span className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-bold" style={{ color: cfg.appText }}>
                        {cfg.label}
                      </span>
                      {active && (
                        <span
                          className="text-[9px] font-bold rounded px-1 py-0.5"
                          style={{ background: cfg.primary, color: cfg.appOnPrimary }}
                        >
                          مفعّل
                        </span>
                      )}
                    </span>
                    <span className="flex items-center gap-1 mt-1.5">
                      <span className="w-3.5 h-3.5 rounded-full border" style={{ background: cfg.primary, borderColor: cfg.glassEdge }} />
                      <span className="w-3.5 h-3.5 rounded-full border" style={{ background: cfg.appSidebar, borderColor: cfg.glassEdge }} />
                      <span className="w-3.5 h-3.5 rounded-full border" style={{ background: cfg.appSurface, borderColor: cfg.appBorder }} />
                      <span className="w-3.5 h-3.5 rounded-full border" style={{ background: cfg.appMuted, borderColor: cfg.appBorder }} />
                      <span className="text-[9px] mr-1" style={{ color: cfg.appMuted }}>
                        {cfg.mode === 'dark' ? 'غامق' : 'فاتح'}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

                    {/* الوضع الفاتح/الغامق بقى جزء من الثيم نفسه (خمسة ثيمات فوق). */}
        </div>

        {/* Display Scale / UI Zoom Control Card — كمبيوتر فقط */}
        <div className="hidden md:block p-4 liquid-glass rounded-xl border border-slate-200/70 dark:border-white/10 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Monitor className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="text-xs font-bold text-slate-200">نسبة عرض الواجهة</span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
                (تُطبّق على كامل التطبيق والمتصفح الحكومي المدمج)
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-black text-amber-400 tabular-nums min-w-[3.2rem] text-center">
                {Math.round(uiZoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => {
                  if (onResetUiZoom) {
                    onResetUiZoom();
                  } else {
                    onUpdateUiZoom?.(DEFAULT_UI_ZOOM);
                  }
                }}
                disabled={Math.round(uiZoom * 100) === Math.round(DEFAULT_UI_ZOOM * 100)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all whitespace-nowrap shrink-0 ${
                  Math.round(uiZoom * 100) === Math.round(DEFAULT_UI_ZOOM * 100)
                    ? 'bg-white/[0.04] text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-white/10 opacity-60 cursor-default'
                    : 'liquid-glass-btn bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 border border-white/15 cursor-pointer'
                }`}
                title="إعادة ضبط نسبة العرض إلى الوضع الافتراضي (85%)"
              >
                <RotateCcw className="w-3 h-3" />
                <span className="tabular-nums">إعادة ضبط 85%</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {[
              { value: 0.75, label: '75%' },
              { value: 0.8, label: '80%' },
              { value: 0.85, label: '85% افتراضي' },
              { value: 0.9, label: '90%' },
              { value: 1.0, label: '100%' },
            ].map((preset) => {
              const isActive = Math.round(uiZoom * 100) === Math.round(preset.value * 100);
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => onUpdateUiZoom?.(preset.value)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold tabular-nums whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                    isActive
                      ? 'bg-amber-400 text-slate-950 shadow-[0_0_12px_var(--accent-glow)] scale-105'
                      : 'liquid-glass-btn bg-white/[0.05] text-slate-500 dark:text-slate-300 hover:bg-white/[0.1] border border-slate-200/70 dark:border-white/10'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="space-y-1">
            <input
              type="range"
              aria-label="نسبة عرض الواجهة"
              min={MIN_UI_ZOOM}
              max={MAX_UI_ZOOM}
              step={0.01}
              value={uiZoom}
              onChange={(e) => onUpdateUiZoom?.(parseFloat(e.target.value), { silent: true })}
              onMouseUp={(e) => onUpdateUiZoom?.(parseFloat((e.target as HTMLInputElement).value))}
              onTouchEnd={(e) => onUpdateUiZoom?.(parseFloat((e.target as HTMLInputElement).value))}
              onKeyUp={(e) => onUpdateUiZoom?.(parseFloat((e.target as HTMLInputElement).value))}
              className="w-full accent-amber-400 cursor-pointer"
            />
            <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 font-medium tabular-nums">
              <span>{Math.round(MIN_UI_ZOOM * 100)}% مساحة أوسع</span>
              <span>85% الافتراضي الموصى به</span>
              <span>{Math.round(MAX_UI_ZOOM * 100)}% تكبير مريح</span>
            </div>
          </div>
        </div>
      </div>

      {/* تنبيهات الجلسات — قابلة للتعديل */}
      <div className="p-4 liquid-glass liquid-glass-card rounded-2xl space-y-3 border border-slate-200/70 dark:border-white/10 shadow-xl">
        <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
          <Bell className="w-4 h-4 text-amber-400" />
          <span>تنبيهات الجلسات (تشتغل والتطبيق مقفول)</span>
        </h3>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
          {phoneNoPaths
            ? 'التنبيه بيتحسب من الجلسات المحفوظة على التليفون نفسه، وبيضرب والتطبيق مقفول ومن غير إنترنت. ساعة التنبيه هي ساعة التليفون، مش ساعة جهاز المكتب.'
            : 'التنبيه بيضرب على الجهاز نفسه في الوقتين اللي تحت، وبيحتاج البرنامج شغال على الكمبيوتر.'}
        </p>
        <label className="flex items-center gap-2 text-xs text-slate-200">
          <input
            type="checkbox"
            checked={reminderSettings.enabled}
            onChange={(e) => applyReminderSettings({ enabled: e.target.checked })}
            className="w-4 h-4 accent-amber-500"
          />
          <span>تشغيل تنبيهات الجلسات</span>
        </label>
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5">الليلة اللي قبل الجلسة</label>
            <input
              type="time"
              value={reminderSettings.nightBefore}
              onChange={(e) => applyReminderSettings({ nightBefore: e.target.value })}
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all tabular-nums"
            />
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5">صباح يوم الجلسة</label>
            <input
              type="time"
              value={reminderSettings.sameDay}
              onChange={(e) => applyReminderSettings({ sameDay: e.target.value })}
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all tabular-nums"
            />
          </div>
        </div>
        <p className="text-[10.5px] text-slate-600 dark:text-slate-400">
          الافتراضي: {DEFAULT_REMINDER_SETTINGS.nightBefore} الليلة اللي قبل الجلسة، و{DEFAULT_REMINDER_SETTINGS.sameDay} صباح يوم الجلسة. أي تعديل بيتطبق فوراً على الجدول.
        </p>
        {phoneNoPaths && (
          <div className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-50/70 dark:bg-white/5 px-3 py-2 space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-700 dark:text-slate-200">
              <span>
                <span className="text-slate-500 dark:text-slate-400">المجدول على التليفون: </span>
                <span className="font-bold tabular-nums">{agendaStatus ? agendaStatus.count : '…'}</span> تنبيه
              </span>
              <span className={agendaStatus?.notify ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                {agendaStatus ? (agendaStatus.notify ? 'إشعارات النظام: مسموح' : 'إشعارات النظام: مقفولة') : 'إشعارات النظام: …'}
              </span>
              <span className={agendaStatus?.exact ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                {agendaStatus ? (agendaStatus.exact ? 'دقة المواعيد: دقيقة' : 'دقة المواعيد: تقريبية') : 'دقة المواعيد: …'}
              </span>
            </div>
            {agendaStatus && agendaStatus.count === 0 && reminderSettings.enabled && (
              <p className="text-[10.5px] text-slate-600 dark:text-slate-400">
                {isOfficeHostEdition()
                  ? 'مفيش جلسات قادمة مسجّلة في سجل المكتب، فالجدول فاضي. أول ما تضيف جلسة أو توصل جلسات من جهاز مربوط، هتظهر هنا.'
                  : 'مفيش جلسات قادمة متسجلة على التليفون، أو إن الجلسات لسه ما نزلتش عليه. افتح البرنامج وهو متصل بالمكتب مرة عشان الجدول يتظبط.'}
              </p>
            )}
            {agendaStatus && !agendaStatus.notify && (
              <button type="button" onClick={() => { void OfficeNotices.askPermission().catch(() => {}); }} className="text-[11px] font-bold text-amber-700 dark:text-amber-400 underline underline-offset-2">
                السماح بالإشعارات
              </button>
            )}
            {agendaStatus && !agendaStatus.exact && (
              <button type="button" onClick={() => { void OfficeNotices.openExactAlarmSettings().catch(() => {}); }} className="block text-[11px] font-bold text-amber-700 dark:text-amber-400 underline underline-offset-2 text-start">
                فتح إعدادات دقة المواعيد (Alarms &amp; reminders)
              </button>
            )}
            <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
              التنبيه بيظهر بعد ما تفتح البرنامج مرة بعد التثبيت أو التحديث عشان الجدول يتظبط، وبيفضل شغال بعد كده لوحده.
              النظام ممكن يأخر التنبيه دقايق لو التليفون في وضع توفير الطاقة، ولو قفلت البرنامج من إعدادات أندرويد (Force stop) التنبيهات بتقف لحد ما تفتحه تاني.
            </p>
          </div>
        )}
      </div>

      {/* 2. Welcome Banner Customization */}
      <div className="p-6 liquid-glass liquid-glass-card rounded-2xl space-y-4 fast-gpu border border-slate-200/70 dark:border-white/10 shadow-xl">
        <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-400" />
          <span>تخصيص لوحة الترحيب بالشاشة الرئيسية (قابلة للتغيير بالكامل)</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5">اسم المستخدم / اللقب في الترحيب:</label>
            <input
              type="text"
              value={wUser}
              onChange={(e) => setWUser(e.target.value)}
              placeholder="مثال: المستشار رئيس المكتب أو اسمك الكريم"
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all"
            />
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5">الصفة / الوصف الإداري:</label>
            <input
              type="text"
              value={wRole}
              onChange={(e) => setWRole(e.target.value)}
              placeholder="مثال: محامٍ بالنقض والدستورية العليا"
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all"
            />
          </div>
        </div>

        <button
          onClick={() => onSaveWelcome(wUser.trim() || 'المستشار المحامي', wRole.trim())}
          className="flex items-center gap-1.5 px-3.5 py-2 liquid-glass-btn bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 dark:text-white font-bold rounded-xl text-xs transition-all border-amber-400/40 shadow-[0_0_12px_var(--accent-glow)] cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" />
          <span className="dark:text-white">حفظ لوحة الترحيب</span>
        </button>
      </div>

      {/* 3. System Paths & Folders Configuration — على الهاتف القسم كله مخفي */}
      {!phoneNoPaths && (
      <div className="p-6 liquid-glass liquid-glass-card rounded-2xl space-y-4 fast-gpu border border-slate-200/70 dark:border-white/10 shadow-xl">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <FolderGit2 className="w-4 h-4 text-amber-400" />
            <span>مسارات النظام والملفات المعتمدة على الجهاز</span>
          </h3>
          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-amber-400/10 text-amber-300 border border-amber-400/20 font-bold">
            المسار الأساسي لملفات التطبيق
          </span>
        </div>

        {/* Informational Banner explaining base path */}
        <div className="p-3.5 liquid-glass rounded-xl border border-amber-400/20 bg-amber-500/[0.05] flex items-start gap-3 text-xs text-slate-500 dark:text-slate-300">
          <Info className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            المسار الرئيسي هو المسار المعتمد لإنشاء أي ملفات عن طريق التطبيق، يُحفظ بداخله كافة البيانات الخاصة بالتطبيق من ناحية القضايا والموكلين وغيرها. 
            وتُنشأ ملفات الموكلين تلقائياً باسم كل موكل داخل مجلد الموكلين المحدد أدناه، وتفتح مباشرة بضغطة زر.
          </p>
        </div>

        {/* Path 1: Main Application & Encyclopedia Base Path — على الهاتف لا مسارات */}
        {!phoneNoPaths && (<>
        <div className="p-4 liquid-glass rounded-xl border border-slate-200/70 dark:border-white/10 space-y-2 bg-white/[0.02]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
              <span>المسار الرئيسي للتطبيق والموسوعة القانونية على الجهاز:</span>
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => basePathPickerRef.current?.click()}
                className="flex items-center gap-1 px-2.5 py-1 liquid-glass-btn bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 rounded-lg text-xs font-bold border border-amber-400/30 transition-all cursor-pointer"
                title="استعراض مجلد من الجهاز"
              >
                <FolderSearch className="w-3.5 h-3.5" />
                <span>استعراض...</span>
              </button>
              <button
                type="button"
                onClick={() => handleCopy(bPath, 'basePath')}
                className="flex items-center gap-1 px-2.5 py-1 liquid-glass-btn bg-white/[0.05] hover:bg-white/[0.1] text-slate-500 dark:text-slate-300 rounded-lg text-xs font-medium border border-slate-200/70 dark:border-white/10 transition-all cursor-pointer"
                title="نسخ المسار"
              >
                {copiedKey === 'basePath' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>نسخ</span>
              </button>
              {onOpenFolder && (
                <button
                  type="button"
                  onClick={() => onOpenFolder(bPath, 'المسار الرئيسي للموسوعة')}
                  className="flex items-center gap-1 px-2.5 py-1 liquid-glass-btn bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 rounded-lg text-xs font-medium border border-sky-400/20 transition-all cursor-pointer"
                  title="فتح المجلد على الجهاز"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>فتح المجلد</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setBPath(DEFAULT_APP_BASE_PATH)}
                className="p-1 text-slate-500 dark:text-slate-400 hover:text-amber-300 rounded transition-colors cursor-pointer"
                title="استعادة المسار الافتراضي"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <input
            type="text"
            value={bPath}
            onChange={(e) => {
              setBPath(e.target.value);
              // Auto-sync clients path if it is inside base path
              if (cPath.startsWith(bPath)) {
                setCPath(`${e.target.value}\\الموكلين`);
              }
            }}
            className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 font-mono text-xs focus:outline-none transition-all"
          />
        </div>

        {/* Path 2: Clients Files Base Path */}
        <div className="p-4 liquid-glass rounded-xl border border-slate-200/70 dark:border-white/10 space-y-2 bg-white/[0.02]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
              <span>مسار ملفات الموكلين على الجهاز:</span>
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => clientsPathPickerRef.current?.click()}
                className="flex items-center gap-1 px-2.5 py-1 liquid-glass-btn bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 rounded-lg text-xs font-bold border border-amber-400/30 transition-all cursor-pointer"
                title="استعراض مجلد من الجهاز"
              >
                <FolderSearch className="w-3.5 h-3.5" />
                <span>استعراض...</span>
              </button>
              <button
                type="button"
                onClick={() => handleCopy(cPath, 'clientsPath')}
                className="flex items-center gap-1 px-2.5 py-1 liquid-glass-btn bg-white/[0.05] hover:bg-white/[0.1] text-slate-500 dark:text-slate-300 rounded-lg text-xs font-medium border border-slate-200/70 dark:border-white/10 transition-all cursor-pointer"
                title="نسخ المسار"
              >
                {copiedKey === 'clientsPath' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>نسخ</span>
              </button>
              {onOpenFolder && (
                <button
                  type="button"
                  onClick={() => onOpenFolder(cPath, 'مسار ملفات الموكلين')}
                  className="flex items-center gap-1 px-2.5 py-1 liquid-glass-btn bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 rounded-lg text-xs font-medium border border-sky-400/20 transition-all cursor-pointer"
                  title="فتح المجلد على الجهاز"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>فتح المجلد</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setCPath(`${bPath}\\الموكلين`)}
                className="p-1 text-slate-500 dark:text-slate-400 hover:text-amber-300 rounded transition-colors cursor-pointer"
                title="استعادة المسار الافتراضي للموكلين"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <input
            type="text"
            value={cPath}
            onChange={(e) => setCPath(e.target.value)}
            className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 font-mono text-xs focus:outline-none transition-all"
          />
          <p className="text-[10px] text-slate-500 dark:text-slate-400">
            📌 مجلد فرعي داخل المسار الأساسي: تُنشأ مجلدات الموكلين بداخله مباشرة لكل موكل باسمه تلقائياً.
          </p>
        </div>
        </>)}

        {!phoneNoPaths && (
        <button
          onClick={handleSaveAllPaths}
          className="flex items-center gap-1.5 px-3.5 py-2 liquid-glass-btn bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 dark:text-white font-bold rounded-xl text-xs transition-all border-amber-400/40 shadow-[0_0_12px_var(--accent-glow)] cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" />
          <span className="dark:text-white">حفظ مسارات النظام والملفات</span>
        </button>
        )}
      </div>
      )}

      {/* 4. Lawyer Profile ID Card Details */}
      <div className="p-6 liquid-glass liquid-glass-card rounded-2xl space-y-4 fast-gpu border border-slate-200/70 dark:border-white/10 shadow-xl">
        <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
          <UserCheck className="w-4 h-4 text-amber-400" />
          <span>بيانات بطاقة هوية المحامي الرسمية</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5">اسم الأستاذ المحامي بالكامل:</label>
            <input
              type="text"
              value={prof.name}
              onChange={(e) => setProf({ ...prof, name: e.target.value })}
              placeholder="اسم المحامي..."
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all"
            />
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5">الدرجة والصفة القضائية:</label>
            <input
              type="text"
              value={prof.title}
              onChange={(e) => setProf({ ...prof, title: e.target.value })}
              placeholder="مثال: محامٍ بالنقض والدستورية والإدارية العليا"
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all"
            />
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5">رقم القيد بنقابة المحامين:</label>
            <input
              type="text"
              value={prof.union}
              onChange={(e) => setProf({ ...prof, union: e.target.value })}
              placeholder="رقم القيد بالنقابة"
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all"
            />
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5">الرقم القومي:</label>
            <input
              type="text"
              value={prof.national}
              onChange={(e) => setProf({ ...prof, national: e.target.value })}
              placeholder="الرقم القومي (14 رقم)"
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all"
            />
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5">رقم الهاتف / المحمول:</label>
            <input
              type="text"
              value={prof.phone}
              onChange={(e) => setProf({ ...prof, phone: e.target.value })}
              placeholder="رقم الهاتف"
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all"
            />
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5">عنوان المكتب والمراسلات:</label>
            <input
              type="text"
              value={prof.address}
              onChange={(e) => setProf({ ...prof, address: e.target.value })}
              placeholder="عنوان المكتب بالتفصيل"
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all"
            />
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5">وصف المكتب بترويسة العرائض (عربي):</label>
            <input
              type="text"
              value={prof.officeSubtitleAr || ''}
              onChange={(e) => setProf({ ...prof, officeSubtitleAr: e.target.value })}
              placeholder="للمحاماة والاستشارات القانونية"
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all"
            />
          </div>
          <div>
            <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5">اسم المكتب بالإنجليزية (لترويسة A4):</label>
            <input
              type="text"
              dir="ltr"
              value={prof.officeNameEn || ''}
              onChange={(e) => setProf({ ...prof, officeNameEn: e.target.value })}
              placeholder="Law Office of ..."
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all text-left"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-slate-500 dark:text-slate-300 font-medium mb-1.5">وصف المكتب بالإنجليزية (لترويسة A4):</label>
            <input
              type="text"
              dir="ltr"
              value={prof.officeSubtitleEn || ''}
              onChange={(e) => setProf({ ...prof, officeSubtitleEn: e.target.value })}
              placeholder="Legal Services and Consultancy"
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all text-left"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 pt-2">
          <button
            onClick={() => onSaveProfile(prof)}
            className="flex items-center gap-1.5 px-3.5 py-2 liquid-glass-btn bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 dark:text-white font-bold rounded-xl text-xs transition-all border-amber-400/40 shadow-[0_0_12px_var(--accent-glow)] cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span className="dark:text-white">حفظ بيانات بطاقة المحامي</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const emptyProf: LawyerProfile = {
                name: '',
                title: '',
                union: '',
                national: '',
                phone: '',
                address: '',
                officeSubtitleAr: '',
                officeNameEn: '',
                officeSubtitleEn: '',
              };
              setProf(emptyProf);
              onSaveProfile(emptyProf);
            }}
            className="px-3 py-2 liquid-glass-btn bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 rounded-xl text-xs font-semibold border border-rose-400/20 transition-all cursor-pointer"
          >
            تفريغ بيانات البطاقة
          </button>
        </div>
      </div>

      {/* 4b. الربط والمزامنة: اختياري، من هنا فقط */}
      <div className="p-6 liquid-glass liquid-glass-card rounded-2xl space-y-4 fast-gpu border border-slate-200/70 dark:border-white/10 shadow-xl">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <RefreshCw className="w-4 h-4 text-amber-400" />
            <span>4. الربط والمزامنة مع جهاز المكتب</span>
          </h3>
          <span
            className={`text-[11px] px-2.5 py-0.5 rounded-full border font-bold ${
              pairing?.paired
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20'
                : 'bg-white/5 text-slate-500 dark:text-slate-400 border-slate-200/70 dark:border-white/10'
            }`}
          >
            {pairing?.paired ? 'مربوط' : 'غير مربوط — يعمل محلياً'}
          </span>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-300 leading-relaxed">
          التطبيق يعمل بالكامل على هذا الجهاز بقاعدة بياناته المحلية، والربط بجهاز المكتب اختياري: لما تربط
          يبقى الدور والصلاحيات من المكتب، وتتزامن السجلات مع باقي الأجهزة. لو المكتب مش متاح، البرنامج يفضل
          شغال محلياً ويكمّل أول ما يرجع.
        </p>

        {pairing?.hubUrl && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400" dir="ltr">
            hub: {pairing.hubUrl}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPairing((v) => !v)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 text-xs font-bold hover:from-amber-400 hover:to-amber-500 transition-all cursor-pointer"
          >
            <Monitor className="w-4 h-4" />
            <span>{showPairing ? 'إخفاء شاشة الربط' : 'ربط هذا الجهاز بجهاز المكتب'}</span>
          </button>
          {pairing?.canManageMesh && pairing?.onOpenMeshPanel && (
            <button
              type="button"
              onClick={pairing.onOpenMeshPanel}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-white/15 text-slate-200 text-xs font-bold hover:bg-white/5 transition-all cursor-pointer"
            >
              <ShieldAlert className="w-4 h-4 text-amber-400" />
              <span>لوحة الربط الشبكي والمزامنة</span>
            </button>
          )}
        </div>

        {showPairing && (
          <div className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-950/40 p-3">
            <PairingScanner
              initialHubUrl={pairing?.hubUrl || ''}
              onPaired={() => {
                setShowPairing(false);
                pairing?.onPaired();
              }}
            />
          </div>
        )}
      </div>

      {/* 5. Database Reset & Blank Slate Initiation */}
      <div className="p-6 liquid-glass liquid-glass-card rounded-2xl space-y-4 fast-gpu border border-rose-500/20 shadow-xl">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-400" />
            <span>5. البدء بسجل فارغ تماماً وتفريغ البيانات التجريبية</span>
          </h3>
          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-rose-500/10 text-rose-300 border border-rose-500/20 font-bold">
            تهيئة نظام جديد
          </span>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-300 leading-relaxed">
          ده بيفرّغ سجل المكتب نفسه — المخزن اللي على القرص — وكل النسخ المحلية، ومعاها المالية ودفتر المزامنة (التعارضات وآثار الحذف وأرقام النسخ)، عشان السجل ما يرجعش تاني من نفسه. نسخة كاملة بتتحفظ قبل المسح، ومسارها بيظهر في الرسالة بعد التنفيذ. الأجهزة المربوطة تفضل مربوطة.
        </p>

        <div>
          {confirmReset ? (
            <div className="flex flex-wrap items-center gap-3 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs">
              <span className="text-rose-200 font-bold">
                تأكيد نهائي: هيتشال كل الموكلين والقضايا والجلسات والسندات المالية من المكتب ومن الجهاز ده، والسجل يبدأ فاضي. نسخة كاملة بتتحفظ الأول. هل تريد المتابعة؟
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onResetAllData?.();
                    setConfirmReset(false);
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer transition whitespace-nowrap"
                >
                  نعم، تفريغ الكل
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="px-3.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 font-semibold cursor-pointer transition whitespace-nowrap"
                >
                  إلغاء
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="flex items-center gap-2 px-4 py-2.5 bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 hover:text-rose-200 border border-rose-500/40 rounded-xl text-xs font-bold transition-all cursor-pointer shadow-[0_0_15px_rgba(244,63,94,0.15)] whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-4 h-4" />
              <span>تفريغ السجل والبدء بسجل فارغ</span>
            </button>
          )}
        </div>
      </div>
      </div>
    </WorkspaceCardShell>
  );
};
