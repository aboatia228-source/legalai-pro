import { UI } from '../lib/uiText';
import React, { useState, useEffect } from 'react';
import { formatNumber } from '../lib/format';
import { formatDateAr } from '../lib/dateFormat';
import { findCaseForSession } from '../lib/sessionUtils';
import { 
  Users, 
  CalendarClock, 
  FolderGit2, 
  Stamp, 
  HandHelping, 
  Scale, 
  BellRing, 
  ArrowUpLeft,
  Calendar,
  Coins,
  Printer,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { LawyerProfile, Session, ExecutionItem, Client, CaseItem } from '../types';
import { printLawyerProfilePdf, printSessionsRollPdf } from '../lib/printPdfUtils';
import {
  getTodayDateStr,
  getTomorrowDateStr,
  isSessionEndedOrArchived,
} from '../lib/sessionUtils';

interface Props {
  profile: LawyerProfile;
  clients: Client[];
  cases: CaseItem[];
  sessions: Session[];
  executions: ExecutionItem[];
  borrowingsCount: number;
  welcomeUser: string;
  welcomeRole: string;
  financeIncome?: number;
  financeRemaining?: number;
  onNavigateTab: (tabId: any) => void;
  onOpenSessionModal: () => void;
  onOpenClientDossier: (client: Client) => void;
  onNotify?: (msg: string) => void;
  /** Shared permission matrix; cards the role cannot open are not rendered. */
  canAccess?: (module: string) => boolean;
}

export const DashboardTab: React.FC<Props> = ({
  profile,
  clients,
  cases,
  sessions,
  executions,
  borrowingsCount,
  welcomeUser,
  welcomeRole,
  financeIncome = 0,
  financeRemaining = 0,
  onNavigateTab,
  onOpenSessionModal,
  onOpenClientDossier,
  onNotify,
  canAccess = (_module: string) => true,
}) => {
  const [isAgendaFullscreen, setIsAgendaFullscreen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isAgendaFullscreen) {
        setIsAgendaFullscreen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAgendaFullscreen]);

  const todayStr = getTodayDateStr();
  const tomorrowStr = getTomorrowDateStr();
  const tomorrowSessions = sessions.filter((s) => s.date === tomorrowStr);
  const tomorrowExecutions = executions.filter((e) => e.date === tomorrowStr);
  const totalTomorrow = tomorrowSessions.length + tomorrowExecutions.length;

  const upcomingSessions = sessions
    .filter((s) => !isSessionEndedOrArchived(s, todayStr))
    .sort((a, b) => {
      const dA = String(a.date || '');
      const dB = String(b.date || '');
      return dA.localeCompare(dB);
    });

  // تنبيه رول الغد: الضغط على «عرض رول الجلسات» بيخفيه فورًا، وبيرجع تاني بعد 5 ساعات
  // لو لسه فيه جلسات بكرة. وقت آخر إخفاء مخزّن محليًا فالدورة بتكمل بعد إعادة التشغيل،
  // واليوم الجديد بيبدأ من الأول.
  const ROLL_ALERT_KEY = 'legalai_roll_alert_snoozed_at';
  const ROLL_ALERT_SNOOZE_MS = 5 * 60 * 60 * 1000;
  const [snoozedAt, setSnoozedAt] = React.useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem(ROLL_ALERT_KEY) || 0);
      return Number.isFinite(raw) ? raw : 0;
    } catch {
      return 0;
    }
  });
  // زر طباعة واحد لكل الشاشة، والقايمة بتفتح مخرجات الشاشة دي بس.
  const [printMenuOpen, setPrintMenuOpen] = React.useState(false);
  // الرول بيتطبع لمدى (يوم/أسبوع/شهر) والمدى بيتحسب وقت الطباعة نفسها.
  // الأسبوع من السبت للخميس زي باقي الشاشات، والجمعة مش جزء منه.
  const printRollRange = (range: 'day' | 'week' | 'month') => {
    const pad = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const base = new Date(`${todayStr}T00:00:00`);
    let start = todayStr;
    let end = todayStr;
    if (range === 'week') {
      const back = (base.getDay() + 1) % 7; // السبت = 0
      const s1 = new Date(base); s1.setDate(s1.getDate() - back);
      const e1 = new Date(s1); e1.setDate(s1.getDate() + 5); // الخميس
      start = pad(s1); end = pad(e1);
    } else if (range === 'month') {
      start = pad(new Date(base.getFullYear(), base.getMonth(), 1));
      end = pad(new Date(base.getFullYear(), base.getMonth() + 1, 0));
    }
    const inRange = (d?: string) => Boolean(d) && String(d) >= start && String(d) <= end;
    const label = range === 'day' ? `رول جلسات اليوم (${start})` : range === 'week' ? `رول الأسبوع (${start} ← ${end})` : `رول الشهر (${start} ← ${end})`;
    printSessionsRollPdf({
      title: label,
      targetDateLabel: range === 'day' ? start : `${start} ← ${end}`,
      sessions: sessions.filter((x) => inRange(x.date)),
      executions: executions.filter((x) => inRange((x as any).date)),
      cases,
      profile,
      fileName: `رول_${start}_${end}`,
      onNotify,
    });
  };

  const [nowTick, setNowTick] = React.useState<number>(() => Date.now());
  React.useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const rollAlertSnoozed = snoozedAt > 0 && nowTick - snoozedAt < ROLL_ALERT_SNOOZE_MS;
  const dismissRollAlert = React.useCallback(() => {
    const at = Date.now();
    setSnoozedAt(at);
    setNowTick(at);
    try {
      localStorage.setItem(ROLL_ALERT_KEY, String(at));
    } catch {
      /* التخزين مش متاح: يختفي في الجلسة دي بس */
    }
  }, []);

  return (
    <div className="gap-3 sm:gap-4 flex flex-col">
      {/* Live Alert Bar if tomorrow has sessions */}
      {totalTomorrow > 0 && !rollAlertSnoozed && (
        <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 sm:px-4 py-2 bg-gradient-to-r from-amber-600 via-amber-500 to-amber-600 text-slate-950 font-bold rounded-xl shadow-md text-xs">
          <div className="flex items-start gap-2 min-w-0">
            <BellRing className="w-4 h-4 animate-bounce shrink-0" />
            <span>
              تنبيه رول الغد ({tomorrowStr}): لديك مسجل ({tomorrowSessions.length}) جلسة محكمة و({tomorrowExecutions.length}) إجراء تنفيذي/خبير لغدٍ!
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => {
                dismissRollAlert();
                onNavigateTab('calendar-sessions');
              }}
              className="px-2.5 py-1 bg-slate-950 text-amber-400 hover:bg-slate-900 rounded-lg text-xs font-bold transition-colors cursor-pointer"
            >
              عرض رول الجلسات
            </button>
          </div>
        </div>
      )}

      {/* Welcome Hero Banner with Liquid Glass Refraction */}
      <div className="shrink-0 p-4 sm:p-5 liquid-glass liquid-glass-card rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-xl fast-gpu border border-white/15">
        <div className="min-w-0">
          <span className="text-[11px] font-bold text-amber-400 uppercase tracking-wider block mb-1">
            نظام إدارة مكاتب المحاماة الرقمي • Liquid Glass
          </span>
          <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-slate-100 drop-shadow-sm">
            {welcomeUser || profile.name ? `مرحباً بك، ${welcomeUser || profile.name}` : 'مرحباً بك في نظام إدارة المكتب الرقمي'}
          </h2>
          <p className="text-xs text-slate-800 dark:text-slate-300/80 font-medium mt-1 max-w-2xl leading-relaxed break-words [overflow-wrap:anywhere]">
            {welcomeRole || UI.t30}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={onOpenSessionModal}
            className="flex items-center gap-1.5 px-3.5 py-2 liquid-glass-btn bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 rounded-xl text-xs font-bold transition-all border-amber-400/40 shadow-[0_0_15px_var(--accent-glow)] cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>+ قيد جلسة بالرول</span>
          </button>
        </div>
      </div>

      {/* KPI Stats Grid */}
      <div className="shrink-0 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 md:gap-3">
        <div 
          onClick={() => onNavigateTab('clients')}
          className="p-2.5 md:p-4 liquid-glass liquid-glass-card hover:border-sky-400/40 rounded-2xl cursor-pointer transition-all text-center group border border-slate-200/70 dark:border-white/10 shadow-lg"
        >
          <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300 text-[10px] md:text-xs mb-1.5">
            <Users className="w-4 h-4 text-sky-400 group-hover:scale-110 transition-transform" />
            <span className="font-semibold">الموكلين</span>
          </div>
          <span className="text-lg md:text-2xl font-black text-sky-400 block drop-shadow-[0_0_8px_rgba(56,189,248,0.3)]">{clients.length}</span>
        </div>

        <div 
          onClick={() => onNavigateTab('calendar-sessions')}
          className="p-2.5 md:p-4 liquid-glass liquid-glass-card hover:border-amber-400/40 rounded-2xl cursor-pointer transition-all text-center group border border-slate-200/70 dark:border-white/10 shadow-lg"
        >
          <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300 text-[10px] md:text-xs mb-1.5">
            <CalendarClock className="w-4 h-4 text-amber-400 group-hover:scale-110 transition-transform" />
            <span className="font-semibold">جلسات الغد</span>
          </div>
          <span className="text-lg md:text-2xl font-black text-amber-400 block drop-shadow-[0_0_8px_var(--accent-glow)]">{tomorrowSessions.length}</span>
        </div>

        <div 
          onClick={() => onNavigateTab('cases')}
          className="p-2.5 md:p-4 liquid-glass liquid-glass-card hover:border-emerald-400/40 rounded-2xl cursor-pointer transition-all text-center group border border-slate-200/70 dark:border-white/10 shadow-lg"
        >
          <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300 text-[10px] md:text-xs mb-1.5">
            <FolderGit2 className="w-4 h-4 text-emerald-400 group-hover:scale-110 transition-transform" />
            <span className="font-semibold">القضايا النشطة</span>
          </div>
          <span className="text-lg md:text-2xl font-black text-emerald-400 block drop-shadow-[0_0_8px_rgba(16,185,129,0.3)]">{cases.length}</span>
        </div>

        <div 
          onClick={() => canAccess('execution-notices') && onNavigateTab('execution-notices')}
          className="p-2.5 md:p-4 liquid-glass liquid-glass-card hover:border-orange-400/40 rounded-2xl cursor-pointer transition-all text-center group border border-slate-200/70 dark:border-white/10 shadow-lg"
        >
          <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300 text-[10px] md:text-xs mb-1.5">
            <Stamp className="w-4 h-4 text-orange-400 group-hover:scale-110 transition-transform" />
            <span className="font-semibold">إعلانات وتنفيذ</span>
          </div>
          <span className="text-lg md:text-2xl font-black text-orange-400 block drop-shadow-[0_0_8px_var(--accent-glow)]">{executions.length}</span>
        </div>

        <div 
          onClick={() => canAccess('borrowing') && onNavigateTab('borrowing')}
          className="p-2.5 md:p-4 liquid-glass liquid-glass-card hover:border-rose-400/40 rounded-2xl cursor-pointer transition-all text-center group border border-slate-200/70 dark:border-white/10 shadow-lg"
        >
          <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300 text-[10px] md:text-xs mb-1.5">
            <HandHelping className="w-4 h-4 text-rose-400 group-hover:scale-110 transition-transform" />
            <span className="font-semibold">أوراق معارة</span>
          </div>
          <span className="text-lg md:text-2xl font-black text-rose-400 block drop-shadow-[0_0_8px_rgba(244,63,94,0.3)]">{borrowingsCount}</span>
        </div>

        {canAccess('finance') && (
        <div 
          onClick={() => onNavigateTab('finance')}
          className="p-2.5 md:p-4 liquid-glass liquid-glass-card hover:border-amber-400/40 rounded-2xl cursor-pointer transition-all text-center group border border-slate-200/70 dark:border-white/10 shadow-lg"
        >
          <div className="flex items-center justify-center gap-1.5 text-slate-500 dark:text-slate-300 text-[10px] md:text-xs mb-1.5">
            <Coins className="w-4 h-4 text-amber-400 group-hover:scale-110 transition-transform" />
            <span className="font-semibold">خزينة الأتعاب</span>
          </div>
          <span className="text-base md:text-xl font-black text-amber-400 block drop-shadow-[0_0_8px_var(--accent-glow)] font-mono">
            {`${formatNumber(Number(financeIncome || 0))} ج.م`}
          </span>
        </div>
        )}
      </div>

      {/* Official Lawyer ID Card with Liquid Glass Gold Accents */}
      <div 
        onClick={() => !profile.name && onNavigateTab('settings')}
        className="shrink-0 p-3 sm:p-5 liquid-glass liquid-glass-card rounded-2xl relative overflow-hidden shadow-xl fast-gpu border border-amber-500/30 group"
      >
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base md:text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <span>{profile.name || 'بطاقة هوية المحامي والرقم النقابي'}</span>
              </h3>
              {!profile.name && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-500 border border-amber-500/30 animate-pulse">
                  بانتظار إدخال البيانات
                </span>
              )}
            </div>
            <p className="text-xs font-semibold text-amber-500 mt-0.5">
              {profile.title || 'انقر لتسجيل اللقب القضائي وبيانات القيد بالنقابة وعنوان المكتب في الإعدادات'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-print-trigger="dashboard:lawyer-card"
              onClick={(e) => {
                e.stopPropagation();
                void printLawyerProfilePdf({ profile, onNotify });
              }}
              title="طباعة بطاقة بيانات المحامي PDF"
              aria-label="طباعة بطاقة بيانات المحامي"
              className="p-2.5 liquid-glass-btn rounded-xl text-amber-500 border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500 hover:text-slate-950 shadow-[0_0_15px_var(--accent-glow)] transition-all cursor-pointer flex items-center gap-1.5"
            >
              <Scale className="w-5 h-5" />
              <Printer className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-2 md:gap-3 mt-3 md:mt-4">
          <div className="p-3.5 liquid-glass rounded-xl border border-slate-200/70 dark:border-white/10">
            <span className="text-[11px] text-amber-500 font-bold block mb-1">رقم القيد بالنقابة</span>
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 tracking-wider">
              {profile.union || <span className="text-slate-500 dark:text-slate-400 font-normal text-xs">— غير مسجل —</span>}
            </span>
          </div>
          <div className="p-3.5 liquid-glass rounded-xl border border-slate-200/70 dark:border-white/10">
            <span className="text-[11px] text-amber-500 font-bold block mb-1">الرقم القومي</span>
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 tracking-wider">
              {profile.national || <span className="text-slate-500 dark:text-slate-400 font-normal text-xs">— غير مسجل —</span>}
            </span>
          </div>
          <div className="p-3.5 liquid-glass rounded-xl border border-slate-200/70 dark:border-white/10">
            <span className="text-[11px] text-amber-500 font-bold block mb-1">رقم الهاتف / WhatsApp</span>
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 dir-ltr text-right block">
              {profile.phone || <span className="text-slate-500 dark:text-slate-400 font-normal text-xs">— غير مسجل —</span>}
            </span>
          </div>
          <div className="p-3.5 liquid-glass rounded-xl border border-slate-200/70 dark:border-white/10">
            <span className="text-[11px] text-amber-500 font-bold block mb-1">عنوان المكتب الرئيسي</span>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-300 truncate block">
              {profile.address || <span className="text-slate-500 dark:text-slate-400 font-normal text-xs">— غير مسجل —</span>}
            </span>
          </div>
        </div>
      </div>

      {/* Upcoming Court & Expert Agenda Quick Preview with Liquid Glass Table */}
      <div
        className={
          isAgendaFullscreen
            ? 'fixed inset-0 z-[100] p-3 sm:p-5 overflow-hidden bg-slate-50/98 dark:bg-slate-950/98 backdrop-blur-2xl flex flex-col animate-in fade-in duration-150'
            : 'p-4 sm:p-5 liquid-glass liquid-glass-card rounded-2xl gap-3 border border-slate-200/70 dark:border-white/10 shadow-xl flex flex-col'
        }
      >
        <div className={isAgendaFullscreen ? 'liquid-glass liquid-glass-card rounded-2xl p-4 sm:p-6 border border-slate-200/80 dark:border-white/10 shadow-xl flex-1 flex flex-col min-h-0 gap-3 overflow-hidden' : 'flex flex-col gap-3'}>
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-amber-400" />
            <span>مواعيد الجلسات والإعلانات القادمة ({upcomingSessions.length})</span>
            {isAgendaFullscreen && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-400/40">
                العرض الكامل<span className="hidden sm:inline"> • Esc للخروج</span>
              </span>
            )}
          </h3>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <button
                type="button"
                data-print-trigger="dashboard:roll"
                onClick={() => setPrintMenuOpen((prev) => !prev)}
                aria-expanded={printMenuOpen}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500 text-amber-300 hover:text-slate-950 border border-amber-400/30 text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0"
                title="طباعة الرول"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة</span>
              </button>
              {printMenuOpen && (
                <div data-print-menu="dashboard:roll" className="absolute z-50 mt-1 right-0 min-w-[190px] rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 shadow-2xl p-1.5 space-y-1">
                  {[
                    { key: 'day', label: 'رول اليوم' },
                    { key: 'week', label: 'رول الأسبوع (السبت ← الخميس)' },
                    { key: 'month', label: 'رول الشهر' },
                  ].map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => {
                        setPrintMenuOpen(false);
                        printRollRange(option.key as 'day' | 'week' | 'month');
                      }}
                      className="w-full text-right px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-amber-500/15"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setIsAgendaFullscreen((prev) => !prev)}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-all border cursor-pointer whitespace-nowrap shrink-0 ${
                isAgendaFullscreen
                  ? 'bg-amber-500 text-slate-950 border-amber-400'
                  : 'liquid-glass-btn bg-white/[0.04] hover:bg-white/[0.1] text-amber-400 hover:text-amber-300 border-slate-200/70 dark:border-white/10'
              }`}
              title={isAgendaFullscreen ? 'إنهاء العرض الكامل (Esc)' : UI.t19}
            >
              {isAgendaFullscreen ? <Minimize2 className="w-3.5 h-3.5 text-slate-950" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span>{isAgendaFullscreen ? 'تصغير السجل' : 'عرض السجل الكامل'}</span>
            </button>
            <button
              onClick={() => {
                setIsAgendaFullscreen(false);
                onNavigateTab('calendar-sessions');
              }}
              className="text-xs text-slate-500 dark:text-slate-300 hover:text-amber-400 flex items-center gap-1 font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>التقويم والرول</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className={isAgendaFullscreen ? 'overflow-x-auto overflow-y-auto rounded-xl border border-slate-200 dark:border-white/10 flex-1 min-h-0 flex flex-col' : 'overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10'}>
          <ul className="sm:hidden p-1.5 space-y-1.5 text-slate-800 dark:text-slate-100" aria-label="الجلسات القادمة">
            {upcomingSessions.length === 0 ? (
              <li className="p-4 text-center text-xs text-slate-600 dark:text-slate-300">لا توجد جلسات قادمة في الرول الحالي.</li>
            ) : upcomingSessions.map((s) => {
              const client = clients.find((item) => item.name === s.client);
              const linkedCase = findCaseForSession(s, cases);
              const caseType = s.caseType?.trim() || 'غير مسجّل';
              const caseSubject = linkedCase?.sub?.trim() || '';
              return <li key={s.id} className="space-y-0.5 rounded-lg border border-slate-200/90 bg-white/70 px-2 py-1 text-[11px] leading-[1.35] dark:border-white/10 dark:bg-slate-900/70">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 border-b border-slate-200 pb-0.5 dark:border-white/10">
                  <span className="font-bold text-slate-700 dark:text-slate-200 tabular-nums">{formatDateAr(s.date)}</span>
                  {s.date === todayStr && <span className="rounded bg-amber-100 px-1 text-[9.5px] font-bold text-amber-950">اليوم</span>}
                  {s.date === tomorrowStr && <span className="rounded bg-sky-100 px-1 text-[9.5px] font-bold text-sky-900">غداً</span>}
                  <span className="ms-auto min-w-0 rounded bg-indigo-50 px-1.5 py-0.5 text-[10.5px] font-bold text-indigo-900 dark:bg-indigo-500/15 dark:text-indigo-200 [overflow-wrap:anywhere]">
                    <span className="font-normal text-indigo-700/80 dark:text-indigo-300/80">نوع القضية: </span>{caseType}
                    {caseSubject && <span className="font-normal text-slate-600 dark:text-slate-300"> · {caseSubject}</span>}
                  </span>
                </div>
                <div className="min-w-0 [overflow-wrap:anywhere]"><span className="me-1 text-[9.5px] text-slate-500 dark:text-slate-400">رقم الدعوى:</span><span className="font-bold">{s.no || '—'}</span></div>
                <div className="min-w-0 [overflow-wrap:anywhere]"><span className="me-1 text-[9.5px] text-slate-500 dark:text-slate-400">الموكل:</span>{client ? <button className="text-start underline underline-offset-2" type="button" onClick={() => onOpenClientDossier(client)}>{s.client}</button> : (s.client || '—')}</div>
                <div className="min-w-0 [overflow-wrap:anywhere]"><span className="me-1 text-[9.5px] text-slate-500 dark:text-slate-400">المحكمة:</span>{s.court || '—'}</div>
                <div className="min-w-0 [overflow-wrap:anywhere]"><span className="me-1 text-[9.5px] text-slate-500 dark:text-slate-400">المطلوب / القرار:</span>{s.action || '—'}</div>
              </li>;
            })}
          </ul>
          <table className={`hidden sm:table w-full table-fixed text-right text-[11.5px] ${upcomingSessions.length === 0 ? 'h-full' : ''}`}>
            <colgroup>
              <col style={{ width: '18%' }} />
              <col style={{ width: '23%' }} />
              <col style={{ width: '20%' }} />
              <col style={{ width: '21%' }} />
              <col style={{ width: '18%' }} />
            </colgroup>
            <thead className="bg-slate-100/95 dark:bg-slate-900/90 backdrop-blur text-slate-800 dark:text-slate-200 border-b border-slate-200 dark:border-white/10 sticky top-0 z-10 text-[11px]">
              <tr>
                <th className="px-1.5 sm:px-2 py-2 whitespace-normal leading-snug text-[10.5px]">التاريخ</th>
                <th className="px-1.5 sm:px-2 py-2 whitespace-normal leading-snug text-[10.5px]">رقم الدعوى</th>
                <th className="px-1.5 sm:px-2 py-2 whitespace-normal leading-snug text-[10.5px]">اسم الموكل</th>
                <th className="px-1.5 sm:px-2 py-2 whitespace-normal leading-snug text-[10.5px]">المحكمة / الجهة</th>
                <th className="px-1.5 sm:px-2 py-2 whitespace-normal leading-snug text-[10.5px]">المطلوب / القرار</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {upcomingSessions.length === 0 ? (
                <tr className="h-full">
                  <td colSpan={5} className="p-6 text-center text-slate-500 dark:text-slate-400 align-middle">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <Calendar className="w-8 h-8 opacity-40 text-amber-400" />
                      <span className="text-xs">لا توجد جلسات قادمة في الرول الحالي. جميع الجلسات السابقة محفوظة في التقويم والأرشيف.</span>
                    </div>
                  </td>
                </tr>
              ) : (
                upcomingSessions.map((s) => (
                  <tr key={s.id} className="hover:bg-white/[0.05] transition-colors">
                    <td className="px-1.5 sm:px-2.5 py-2 font-semibold text-amber-700 dark:text-amber-400 tabular-nums align-top">
                      <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 min-w-0">
                        <span className="max-w-full [overflow-wrap:anywhere] leading-snug">{formatDateAr(s.date)}</span>
                        {s.date === todayStr && (
                          <span className="px-1 py-0.2 rounded bg-amber-400 text-slate-950 text-[9px] font-extrabold">
                            اليوم
                          </span>
                        )}
                        {s.date === tomorrowStr && (
                          <span className="px-1 py-0.2 rounded bg-sky-400 text-slate-950 text-[9px] font-extrabold">
                            غداً
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-1.5 sm:px-2 py-2 align-top font-semibold text-slate-700 dark:text-slate-200 tabular-nums whitespace-normal [overflow-wrap:anywhere] leading-snug">{s.no}</td>
                    <td className="px-1.5 sm:px-2.5 py-2 align-top">
                      <div className="max-w-[12rem] whitespace-normal [overflow-wrap:anywhere] leading-snug" title={s.client}>
                        <span 
                          onClick={() => {
                            const cl = clients.find(c => c.name === s.client);
                            if (cl) onOpenClientDossier(cl);
                          }}
                          className="text-slate-500 dark:text-slate-300 hover:text-amber-400 cursor-pointer underline underline-offset-2"
                        >
                          {s.client}
                        </span>
                      </div>
                    </td>
                    <td className="px-1.5 sm:px-2.5 py-2 align-top">
                      <div className="max-w-[12rem] whitespace-normal [overflow-wrap:anywhere] leading-snug text-slate-500 dark:text-slate-400" title={s.court}>{s.court}</div>
                    </td>
                    <td className="px-1.5 sm:px-2.5 py-2 align-top">
                      <div className="max-w-[14rem] whitespace-normal [overflow-wrap:anywhere] leading-snug text-slate-500 dark:text-slate-300" title={s.action}>{s.action}</div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        </div>
      </div>
    </div>
  );
};
