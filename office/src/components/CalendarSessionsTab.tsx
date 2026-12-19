import { UI } from '../lib/uiText';
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  CalendarDays,
  ChevronRight,
  ChevronLeft,
  Plus,
  Search,
  Laptop,
  Smartphone,
  Gavel,
  Stamp,
  Clock,
  Edit3,
  Trash2,
  Filter,
  Building2,
  Calendar,
  RotateCcw,
  SlidersHorizontal,
  X,
  Check,
  Tag,
  Maximize2,
  Minimize2,
  Archive,
  Briefcase,
  Printer,
} from 'lucide-react';
import { Session, ExecutionItem, Client, CaseItem, LawyerProfile } from '../types';
import { ActionMenu } from './ActionMenu';
import { printSessionsRollPdf } from '../lib/printPdfUtils';
import {
  getTodayDateStr,
  getTomorrowDateStr,
  isSessionEndedOrArchived,
  findCaseForSession,
  getSessionLitigationDegree,
} from '../lib/sessionUtils';
import { WorkspaceCardShell } from './ui/WorkspaceCardShell';
import { PendingApprovalNotice } from './PendingApprovalBadge';
import { usePendingApprovalRows } from '../hooks/usePendingApprovalRows';
import { DataTableContainer } from './ui/DataTableContainer';

interface Props {
  sessions: Session[];
  executions: ExecutionItem[];
  clients: Client[];
  cases?: CaseItem[];
  profile?: LawyerProfile;
  initialSelectedDate?: string;
  initialSessionId?: string;
  onOpenAddModal: (initialDate?: string) => void;
  onEditSession: (session: Session) => void;
  onDeleteSession: (id: string) => void;
  onOpenClientDossier: (client: Client) => void;
  onOpenCaseDetails?: (caseItem: CaseItem) => void;
  onOpenFolder?: (path: string, title: string) => void;
  onNotify?: (msg: string) => void;
}

export const CalendarSessionsTab: React.FC<Props> = ({
  sessions,
  executions,
  clients,
  cases = [],
  profile,
  initialSelectedDate,
  initialSessionId,
  onOpenAddModal,
  onEditSession,
  onDeleteSession,
  onOpenClientDossier,
  onOpenCaseDetails,
  onOpenFolder,
  onNotify,
}) => {
  // تعديلات الجهاز المستنية اعتماد المكتب: بتتعرض على الشاشة بدل ما تتخفي.
  const pendingApprovalIds = usePendingApprovalRows();

  const today = new Date();
  const initialTodayStr = getTodayDateStr();
  const [currentYear, setCurrentYear] = useState(today.getFullYear());
  const [currentMonth, setCurrentMonth] = useState(today.getMonth());
  const [selectedDate, setSelectedDate] = useState<string>(initialSelectedDate || initialTodayStr);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(initialSessionId || null);
  const [isFullscreenTable, setIsFullscreenTable] = useState<boolean>(false);
  const [printMenuOpen, setPrintMenuOpen] = useState(false);
  // حدود الأسبوع بتتحسب جوه الطباعة نفسها (مش وقت الرسم) عشان ما تعتمدش
  // على ترتيب التعريفات في الكومبوننت.
  const printRoll = (kind: 'week' | 'month' | 'day') => {
    const now = new Date(`${todayStr}T12:00:00`);
    const sinceSaturday = (now.getDay() + 1) % 7;
    const start = new Date(now); start.setDate(now.getDate() - sinceSaturday);
    const end = new Date(start); end.setDate(start.getDate() + 5);
    const weekRange = { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
    const inRange = (date: string) => {
      if (kind === 'day') return date === todayStr;
      if (kind === 'month') return date.slice(0, 7) === todayStr.slice(0, 7);
      return date >= weekRange.from && date <= weekRange.to;
    };
    const list = sessions.filter((row) => inRange(String(row.date || '')));
    const label = kind === 'day' ? `يوم ${todayStr}` : kind === 'month' ? `شهر ${todayStr.slice(0, 7)}` : `أسبوع ${weekRange.from} ← ${weekRange.to}`;
    printSessionsRollPdf({
      title: `رول الجلسات — ${label}`,
      targetDateLabel: label,
      sessions: list,
      cases,
      profile,
      fileName: `رول_${label.replace(/\s/g, '_')}`,
      onNotify,
    });
  };

  // Sync when initialSelectedDate or initialSessionId changes from external navigation (e.g. Push Notification)
  useEffect(() => {
    if (initialSelectedDate) {
      setSelectedDate(initialSelectedDate);
      const parts = initialSelectedDate.split('-');
      if (parts.length >= 2) {
        const y = parseInt(parts[0], 10);
        const m = parseInt(parts[1], 10);
        if (!isNaN(y) && !isNaN(m)) {
          setCurrentYear(y);
          setCurrentMonth(m - 1);
        }
      }
    }
    if (initialSessionId) {
      setSelectedSessionId(initialSessionId);
    }
  }, [initialSelectedDate, initialSessionId]);

  // Advanced Filtering States (Default to active upcoming roll so ended days hide cleanly from preview without altering calendar DB)
  const [isFilterPanelOpen, setIsFilterPanelOpen] = useState(false);
  const [courtFilter, setCourtFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [datePreset, setDatePreset] = useState<'all' | 'today' | 'tomorrow' | 'this-week' | 'this-month' | 'upcoming' | 'past' | 'custom'>('upcoming');
  const [customDateFrom, setCustomDateFrom] = useState('');
  const [customDateTo, setCustomDateTo] = useState('');
  const [confirmDeleteSessionId, setConfirmDeleteSessionId] = useState<string | null>(null);

  const monthNames = [
    'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
    'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
  ];

  const handlePrevMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear(currentYear - 1);
    } else {
      setCurrentMonth(currentMonth - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear(currentYear + 1);
    } else {
      setCurrentMonth(currentMonth + 1);
    }
  };

  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
  const firstDayOfWeek = new Date(currentYear, currentMonth, 1).getDay(); // 0 is Sunday, 6 is Saturday

  // Calendar cells
  const calendarCells = useMemo(() => {
    const cells = [];
    // Arabic week starts Saturday (index 6 in JS -> offset)
    const offset = (firstDayOfWeek + 1) % 7; 
    for (let i = 0; i < offset; i++) {
      cells.push(null);
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const dayStr = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      cells.push(dayStr);
    }
    return cells;
  }, [currentYear, currentMonth, daysInMonth, firstDayOfWeek]);

  // Selected date sessions & executions
  const selectedDaySessions = useMemo(() => {
    return sessions.filter((s) => s.date === selectedDate);
  }, [sessions, selectedDate]);

  const selectedDayExecutions = useMemo(() => {
    return executions.filter((e) => e.date === selectedDate);
  }, [executions, selectedDate]);

  // Today and Tomorrow local date strings
  const todayStr = getTodayDateStr();
  const tomorrowStr = getTomorrowDateStr();

  // Helper for status determination (from session or linked case or action text)
  const getEffectiveStatus = useCallback((s: Session): string => {
    if (s.status) return s.status;
    const matched = findCaseForSession(s, cases);
    if (matched?.status) return matched.status;
    
    const act = (s.action || '').toLowerCase();
    if (act.includes('حجز') || act.includes('للحكم')) return 'حجز للحكم';
    if (act.includes('محكوم') || act.includes('حكم قطعي') || act.includes('منتهية')) return 'محكوم فيها';
    if (act.includes('شطب') || act.includes('سقوط')) return 'مشطوبة';
    if (act.includes('خبير') || act.includes('خبراء')) return 'ورود تقرير الخبراء';
    if (act.includes('تحقيق') || act.includes('شهود')) return 'تحقيق وسماع شهود';
    if (act.includes('مرافعة') || act.includes('مذكرات')) return 'مرافعة ومذكرات';
    if (act.includes('تأجيل') || act.includes('إعلان') || act.includes('إعادة')) return UI.t27;
    return 'متداولة';
  }, [cases]);

  const getSessionCaseType = useCallback((s: Session): string => {
    if (s.caseType?.trim()) return s.caseType.trim();
    const matched = findCaseForSession(s, cases);
    return matched?.sub?.trim() || '';
  }, [cases]);

  // Unique courts list for dropdown and quick chips
  const courtOptions = useMemo(() => {
    const set = new Set<string>();
    sessions.forEach((s) => {
      if (s.court?.trim()) set.add(s.court.trim());
    });
    if (cases) {
      cases.forEach((c) => {
        if (c.court?.trim()) set.add(c.court.trim());
      });
    }
    return Array.from(set).sort();
  }, [sessions, cases]);

  // Available status options
  const statusOptions = useMemo(() => [
    'متداولة',
    'تأجيل',
    'حجز للحكم',
    'مرافعة ومذكرات',
    UI.t27,
    'ورود تقرير الخبراء',
    'تحقيق وسماع شهود',
    'محكوم فيها',
    'مشطوبة',
  ], []);

  const archivedCount = useMemo(() => {
    return sessions.filter((s) =>
      isSessionEndedOrArchived({ ...s, status: getEffectiveStatus(s) }, todayStr)
    ).length;
  }, [sessions, getEffectiveStatus, todayStr]);

  // Full table advanced search and filtering (المحكمة، تاريخ الجلسة، حالة القضية، والبحث النصي)
  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      const effectiveStatus = getEffectiveStatus(s);
      const isEnded = isSessionEndedOrArchived({ ...s, status: effectiveStatus }, todayStr);

      // 1. Text Search Query
      const q = searchQuery.trim().toLowerCase();
      if (q) {
        const sCaseType = getSessionCaseType(s).toLowerCase();
        const matchedCase = findCaseForSession(s, cases);
        const matchesQuery = 
          (s.no || '').toLowerCase().includes(q) ||
          (s.client || '').toLowerCase().includes(q) ||
          sCaseType.includes(q) ||
          (s.court || '').toLowerCase().includes(q) ||
          (s.chamber || '').toLowerCase().includes(q) ||
          (matchedCase?.appealNo || '').toLowerCase().includes(q) ||
          (matchedCase?.no || '').toLowerCase().includes(q) ||
          (s.action || '').toLowerCase().includes(q) ||
          (s.date || '').includes(q);
        if (!matchesQuery) return false;
      }

      // 2. Court Filter (اسم المحكمة)
      if (courtFilter) {
        if ((s.court || '').trim().toLowerCase() !== courtFilter.trim().toLowerCase()) {
          return false;
        }
      }

      // 3. Status Filter (حالة القضية)
      if (statusFilter) {
        if (effectiveStatus !== statusFilter) {
          return false;
        }
      }

      // 4. Date Filter (تاريخ الجلسة)
      const sDate = s.date;
      // الجلسة اللي يومها عدّى ما بتترسمش في سجل الجلسات — تفضل مسجلة في الأجندة
      // زي ما هي، لكن السجل بيعرض القادم بس، والأقرب الأول.
      if (datePreset !== 'past' && sDate && sDate < todayStr) return false;
      if (datePreset === 'today') {
        if (sDate !== todayStr) return false;
      } else if (datePreset === 'tomorrow') {
        if (sDate !== tomorrowStr) return false;
      } else if (datePreset === 'this-week') {
        const d = new Date(sDate + 'T12:00:00');
        const now = new Date();
        const dayOfWeek = now.getDay(); // 0: Sun, 6: Sat
        const diffToSat = (dayOfWeek + 1) % 7;
        const startOfWeek = new Date(now);
        startOfWeek.setDate(now.getDate() - diffToSat);
        startOfWeek.setHours(0, 0, 0, 0);
        const endOfWeek = new Date(startOfWeek);
        endOfWeek.setDate(startOfWeek.getDate() + 6);
        endOfWeek.setHours(23, 59, 59, 999);
        if (d < startOfWeek || d > endOfWeek) return false;
      } else if (datePreset === 'this-month') {
        const currentMonthPrefix = todayStr.slice(0, 7);
        if (!sDate.startsWith(currentMonthPrefix)) return false;
      } else if (datePreset === 'upcoming') {
        if (isEnded) return false;
      } else if (datePreset === 'past') {
        if (!isEnded) return false;
      } else if (datePreset === 'custom') {
        if (customDateFrom && sDate < customDateFrom) return false;
        if (customDateTo && sDate > customDateTo) return false;
      }

      return true;
    }).sort((a, b) => {
      const dA = String(a.date || '');
      const dB = String(b.date || '');
      if (dA !== dB) {
        // Active/upcoming roll: nearest date first (e.g. today 23/11 then 24/11 then 25/11...)
        // Past archive: most recently concluded date first
        return datePreset === 'past' ? dB.localeCompare(dA) : dA.localeCompare(dB);
      }
      const tA = a.updated_at ? Date.parse(a.updated_at) || 0 : 0;
      const tB = b.updated_at ? Date.parse(b.updated_at) || 0 : 0;
      return tB - tA;
    });
  }, [
    sessions,
    searchQuery,
    courtFilter,
    statusFilter,
    datePreset,
    customDateFrom,
    customDateTo,
    todayStr,
    tomorrowStr,
    getEffectiveStatus,
    getSessionCaseType,
  ]);

  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (courtFilter) count++;
    if (statusFilter) count++;
    if (datePreset !== 'upcoming') count++;
    return count;
  }, [courtFilter, statusFilter, datePreset]);

  const handleResetFilters = () => {
    setCourtFilter('');
    setStatusFilter('');
    setDatePreset('upcoming');
    setCustomDateFrom('');
    setCustomDateTo('');
    setSearchQuery('');
  };

  const getStatusBadge = (st: string) => {
    switch (st) {
      case 'حجز للحكم':
        return 'bg-amber-500/15 text-amber-300 border-amber-400/40';
      case 'متداولة':
      case 'مجدولة':
        return 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40';
      case 'تمت':
        return 'bg-teal-500/15 text-teal-300 border-teal-400/40';
      case 'مرافعة ومذكرات':
        return 'bg-purple-500/15 text-purple-300 border-purple-400/40';
      case 'تأجيل':
      case UI.t27:
        return 'bg-sky-500/15 text-sky-300 border-sky-400/40';
      case 'ورود تقرير الخبراء':
        return 'bg-orange-500/15 text-orange-300 border-orange-400/40';
      case 'تحقيق وسماع شهود':
        return 'bg-indigo-500/15 text-indigo-300 border-indigo-400/40';
      case 'محكوم فيها':
        return 'bg-slate-500/20 text-slate-500 dark:text-slate-300 border-slate-400/30';
      case 'مشطوبة':
        return 'bg-rose-500/15 text-rose-300 border-rose-400/40';
      default:
        return 'bg-slate-500/15 text-slate-500 dark:text-slate-300 border-slate-500/30';
    }
  };

  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      <PendingApprovalNotice ids={pendingApprovalIds} />
      {/* Top Section: Interactive Calendar + Daily Roll details */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 items-start">
        {/* Calendar Card (7 cols) */}
        <div className="lg:col-span-7 p-3.5 sm:p-4 liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 space-y-2.5 fast-gpu shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/10 pb-2">
            <div className="flex items-center gap-2 text-amber-400 font-bold text-sm">
              <CalendarDays className="w-5 h-5" />
              <span>أجندة الجلسات والتقويم القضائي</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handlePrevMonth}
                className="p-1.5 liquid-glass-btn text-slate-500 dark:text-slate-300 hover:text-amber-400 rounded-lg border border-slate-200/70 dark:border-white/10 transition-colors cursor-pointer"
                title="الشهر السابق"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <span className="font-bold text-slate-100 text-xs px-2">
                {monthNames[currentMonth]} {currentYear}
              </span>
              <button
                onClick={handleNextMonth}
                className="p-1.5 liquid-glass-btn text-slate-500 dark:text-slate-300 hover:text-amber-400 rounded-lg border border-slate-200/70 dark:border-white/10 transition-colors cursor-pointer"
                title="الشهر القادم"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Days of week header */}
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-slate-500 dark:text-slate-400">
            <div>السبت</div>
            <div>الأحد</div>
            <div>الاثنين</div>
            <div>الثلاثاء</div>
            <div>الأربعاء</div>
            <div>الخميس</div>
            <div>الجمعة</div>
          </div>

          {/* Calendar Grid */}
          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((dateStr, idx) => {
              if (!dateStr) {
                return <div key={`empty-${idx}`} className="h-10 xl:h-12 rounded-xl bg-white/[0.01]" />;
              }

              const dayNumber = parseInt(dateStr.split('-')[2], 10);
              const hasSessions = sessions.some((s) => s.date === dateStr);
              const hasExec = executions.some((e) => e.date === dateStr);
              const isSelected = selectedDate === dateStr;
              const isToday = dateStr === todayStr;

              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => setSelectedDate(dateStr)}
                  className={`h-10 xl:h-12 p-1.5 rounded-xl border flex flex-col justify-between text-right transition-all cursor-pointer relative ${
                    isSelected
                      ? 'bg-amber-500/20 border-amber-400 shadow-[0_0_12px_var(--accent-glow)]'
                      : isToday
                      ? 'bg-white/[0.08] border-sky-400/40'
                      : 'bg-white/[0.03] hover:bg-white/[0.08] border-white/5'
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span
                      className={`text-xs font-bold leading-none ${
                        isToday ? 'text-sky-300' : isSelected ? 'text-amber-300' : 'text-slate-200'
                      }`}
                    >
                      {dayNumber}
                    </span>
                    {isToday && (
                      <span className="text-[9px] px-1 bg-sky-500/20 text-sky-300 rounded font-medium">اليوم</span>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1 mt-auto">
                    {hasSessions && (
                      <span
                        className="w-2 h-2 rounded-full bg-amber-400 shadow-[0_0_6px_var(--accent-glow)]"
                        title="توجد جلسات رول"
                      />
                    )}
                    {hasExec && (
                      <span
                        className="w-2 h-2 rounded-full bg-purple-400 shadow-[0_0_6px_rgba(168,85,247,0.8)]"
                        title="توجد إعلانات أو خبراء"
                      />
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 dark:border-white/10 text-[11px] text-slate-500 dark:text-slate-300">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-amber-400" />
                <span>جلسات الرول القضائي</span>
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-purple-400" />
                <span>إعلانات / خبراء / بيوع</span>
              </span>
            </div>
            <button
              onClick={() => {
                setSelectedDate(todayStr);
                setCurrentYear(today.getFullYear());
                setCurrentMonth(today.getMonth());
              }}
              className="text-amber-400 hover:underline font-semibold cursor-pointer"
            >
              الذهاب إلى تاريخ اليوم
            </button>
          </div>
        </div>

        {/* Selected Day Agenda (5 cols) */}
        <div className="lg:col-span-5 p-3.5 sm:p-4 liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 flex flex-col fast-gpu shadow-xl gap-2.5">
          <div className="shrink-0 flex items-center justify-between border-b border-slate-200/70 dark:border-white/10 pb-2">
            <div>
              <h4 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-amber-400" />
                <span>رول ومواعيد يوم: {selectedDate}</span>
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                إجمالي: {selectedDaySessions.length} جلسات رول، و {selectedDayExecutions.length} إعلانات/خبراء
              </p>
            </div>

            <button
              onClick={() => onOpenAddModal(selectedDate)}
              className="flex items-center gap-1 px-3 py-1.5 liquid-glass-btn bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 rounded-xl text-xs font-bold transition-all border-amber-400/40 shadow-[0_0_12px_var(--accent-glow)] shrink-0 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>إضافة جلسة</span>
            </button>
          </div>

          <div className="space-y-2">
            {selectedDaySessions.length === 0 && selectedDayExecutions.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center py-8 text-center text-slate-500 dark:text-slate-400 text-xs">
                <CalendarDays className="w-8 h-8 text-slate-600 dark:text-slate-400 mb-2 opacity-60" />
                <span>لا توجد مواعيد أو جلسات مسجلة في هذا اليوم.</span>
              </div>
            ) : (
              <>
                {selectedDaySessions.map((s) => {
                  const linkedClient = clients.find((c) => c.name === s.client);
                  const sessionCaseType = getSessionCaseType(s);
                  const matchedCase = findCaseForSession(s, cases);
                  const sessionDegree = getSessionLitigationDegree(s, matchedCase);
                  const sessionFullText = `⚖️ *بيانات جلسة قضائية*
التاريخ: ${s.date}
الدرجة: ${sessionDegree === 'appeal' ? 'استئناف (ثاني درجة)' : 'أول درجة'}
رقم الدعوى: ${s.no}
نوع القضية: ${sessionCaseType || 'غير محدد'}
الموكل: ${s.client}
المحكمة: ${s.court}${s.chamber ? ` - الدائرة: ${s.chamber}` : ''}
القرار / المطلوب: ${s.action}`;

                  return (
                    <div
                      key={s.id}
                      className={`p-3.5 liquid-glass rounded-xl space-y-1.5 text-xs border border-slate-200/70 dark:border-white/10 border-r-4 shadow-md ${
                        sessionDegree === 'appeal' ? 'border-r-violet-400' : 'border-r-amber-400'
                      }`}
                    >
                      <div className="flex items-center justify-between font-bold gap-2">
                        {onOpenCaseDetails ? (
                          <button
                            onClick={() => {
                              const foundCase = matchedCase || {
                                id: s.caseId || `case_${s.no}`,
                                no: s.no,
                                client: s.client,
                                opp: '',
                                sub: sessionCaseType || '',
                                court: s.court,
                                chamber: s.chamber,
                                dir: '',
                                status: s.status || 'متداولة',
                              };
                              onOpenCaseDetails(foundCase);
                            }}
                            className="text-amber-300 hover:text-amber-200 hover:underline flex items-center gap-1.5 flex-wrap cursor-pointer text-right"
                            title="عرض لوحة معلومات القضية وتتبع خط سير الجلسات"
                          >
                            <Gavel className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            <span>دعوى: {s.no}</span>
                            {sessionDegree === 'appeal' && (
                              <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-400/30 text-[9px] font-extrabold">
                                استئناف
                              </span>
                            )}
                          </button>
                        ) : (
                          <span className="text-amber-300 flex items-center gap-1.5 flex-wrap">
                            <Gavel className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            <span>دعوى: {s.no}</span>
                            {sessionDegree === 'appeal' && (
                              <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-400/30 text-[9px] font-extrabold">
                                استئناف
                              </span>
                            )}
                          </span>
                        )}
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => onEditSession(s)}
                            className="p-1 text-slate-500 dark:text-slate-300 hover:text-amber-400 hover:bg-white/10 rounded transition-colors cursor-pointer"
                            title="تعديل بيانات الجلسة"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <ActionMenu
                            title={`خيارات جلسة: ${s.no}`}
                            onEdit={() => onEditSession(s)}
                            onCopyText={{ label: 'نسخ رقم القضية', text: s.no }}
                            onCopyFull={{ label: 'نسخ تفاصيل الجلسة كاملة', text: sessionFullText }}
                            onOpenDossier={linkedClient ? () => onOpenClientDossier(linkedClient) : undefined}
                            onOpenFolder={
                              linkedClient && onOpenFolder
                                ? () => onOpenFolder(linkedClient.folder_path || '', linkedClient.name)
                                : undefined
                            }
                            folderLabel="فتح مجلد الموكل"
                            onDelete={() => onDeleteSession(s.id)}
                            deleteLabel="حذف الجلسة"
                          />
                        </div>
                      </div>
                      <div className="text-slate-200 text-[11px] flex items-center justify-between gap-2">
                        <span>الموكل: {s.client}</span>
                        <span className="text-slate-500 dark:text-slate-400 text-[10px]">
                          {s.court}{s.chamber ? ` • ${s.chamber}` : ''}
                        </span>
                      </div>
                      {sessionCaseType && (
                        <div className="text-amber-300/90 text-[11px] font-medium">
                          <span>نوع القضية: {sessionCaseType}</span>
                        </div>
                      )}
                      <div className="text-slate-500 dark:text-slate-300 text-[11px] bg-white/[0.04] p-2 rounded-lg border border-white/5">
                        <span>المطلوب / القرار: {s.action || '-'}</span>
                      </div>
                    </div>
                  );
                })}

                {selectedDayExecutions.map((e) => (
                  <div
                    key={e.id}
                    className={`p-3.5 liquid-glass rounded-xl space-y-1.5 text-xs border border-slate-200/70 dark:border-white/10 border-r-4 shadow-md ${
                      e.type === 'جلسة خبراء'
                        ? 'border-r-purple-400'
                        : e.type === 'جلسة بيوع عقارية'
                        ? 'border-r-orange-400'
                        : 'border-r-sky-400'
                    }`}
                  >
                    <div className="flex items-center justify-between font-bold">
                      <span className="text-purple-300 flex items-center gap-1">
                        <Stamp className="w-3.5 h-3.5 text-purple-400" />
                        <span>{e.type}</span>
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-300 font-mono">{e.caseNo}</span>
                    </div>
                    <div className="text-slate-200 text-[11px]">
                      <span>الموكل: {e.client}</span>
                    </div>
                    {e.expertName && (
                      <div className="text-slate-500 dark:text-slate-300 text-[10px]">
                        <span>الجهة: {e.expertName}</span>
                      </div>
                    )}
                    <div className="text-slate-500 dark:text-slate-300 text-[11px] bg-white/[0.04] p-2 rounded-lg border border-white/5">
                      <span>الإجراء: {e.action}</span>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Section: Comprehensive Sessions Table (السجل الشامل للجلسات) */}
      <WorkspaceCardShell
        isFullscreen={isFullscreenTable}
        onCloseFullscreen={() => setIsFullscreenTable(false)}
        fitContentHeight
        className={isFullscreenTable ? '' : 'min-h-[190px]'}
      >
        <div className={isFullscreenTable ? 'gap-3 flex-1 flex flex-col min-h-0 overflow-hidden' : 'gap-2.5 flex flex-col'}>
          {/* Table Top Header & Controls */}
          <div className="shrink-0 flex flex-col md:flex-row md:items-center justify-between gap-2.5 p-3 sm:p-3.5 pb-2.5 border-b border-slate-200/80 dark:border-white/10">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Gavel className="w-5 h-5 text-amber-500 dark:text-amber-400" />
              <span>السجل الشامل لجلسات ورول القضايا</span>
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-400/40 font-mono font-bold">
                {filteredSessions.length} من {sessions.length}
              </span>
              {isFullscreenTable && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-400/40">
                  ملء الشاشة • Esc للخروج
                </span>
              )}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              مرتب تصاعدياً من أقرب جلسة ({todayStr}) ثم الأيام التالية — وتُحفظ الجلسات والأيام المنتهية تلقائياً في التقويم والأرشيف ({archivedCount} منتهية)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* زرار طباعة واحد: الاختيار جوه القائمة، مش صف أزرار على الشاشة. */}
            <div className="relative">
              <button
                data-print-trigger="sessions-roll"
                type="button"
                onClick={() => setPrintMenuOpen((open) => !open)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border cursor-pointer bg-amber-500/20 hover:bg-amber-500 text-amber-700 dark:text-amber-300 hover:text-slate-950 border-amber-400/40 shadow-xs"
                title="طباعة الرول"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة</span>
              </button>
              {printMenuOpen && (
                <div data-print-menu="sessions-roll" className="absolute z-50 mt-1 right-0 min-w-[190px] rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 shadow-2xl p-1.5 space-y-1">
                  {[
                    { key: 'week', label: 'رول الأسبوع (السبت ← الخميس)' },
                    { key: 'month', label: 'رول الشهر' },
                    { key: 'day', label: 'رول اليوم' },
                  ].map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => {
                        setPrintMenuOpen(false);
                        printRoll(option.key as 'week' | 'month' | 'day');
                      }}
                      className="w-full text-right px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-amber-500/15"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Fullscreen Expand Toggle Button */}
            <button
              type="button"
              onClick={() => setIsFullscreenTable((prev) => !prev)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all border cursor-pointer ${
                isFullscreenTable
                  ? 'bg-amber-500 text-slate-950 font-bold border-amber-400 shadow-[0_0_15px_var(--accent-glow)]'
                  : 'liquid-glass-btn bg-white dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-200 hover:text-amber-600 dark:hover:text-amber-300 border-slate-300 dark:border-white/10'
              }`}
              title={isFullscreenTable ? 'تصغير وخروج من العرض الكامل (Esc)' : UI.t19}
            >
              {isFullscreenTable ? <Minimize2 className="w-4 h-4 text-slate-900" /> : <Maximize2 className="w-4 h-4" />}
              <span className="hidden sm:inline whitespace-nowrap">{isFullscreenTable ? 'تصغير السجل' : 'عرض السجل الكامل'}</span>
            </button>
            {/* Quick Text Search */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث برقم القضية، النوع، الموكل، أو المحكمة..."
                className="liquid-glass-input rounded-xl pr-8 pl-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 dark:text-slate-400 focus:outline-none w-44 sm:w-52 transition-all"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400 hover:text-slate-200 p-0.5"
                  title="مسح البحث"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Quick View Switcher: Active Roll / Archive / All */}
            <div className="inline-flex items-center rounded-xl border border-slate-300 dark:border-white/10 bg-slate-100 dark:bg-white/[0.04] p-0.5">
              <button
                type="button"
                onClick={() => setDatePreset('upcoming')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  datePreset === 'upcoming'
                    ? 'bg-amber-500 text-slate-950 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-amber-500'
                }`}
                title="عرض جلسات اليوم والقادمة مرتبة تصاعدياً مع إخفاء الأيام المنتهية"
              >
                الرول القادم
              </button>
              <button
                type="button"
                onClick={() => setDatePreset('past')}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  datePreset === 'past'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-emerald-400'
                }`}
                title="عرض الجلسات المنتهية المحفوظة في التقويم والأرشيف التلقائي"
              >
                <Archive className="w-3 h-3" />
                <span>الأرشيف ({archivedCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setDatePreset('all')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                  datePreset === 'all'
                    ? 'bg-sky-500 text-slate-950 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-sky-400'
                }`}
                title="عرض جميع الجلسات (القادمة والمنتهية)"
              >
                الكل
              </button>
            </div>

            {/* Advanced Filters Toggle Button */}
            <button
              onClick={() => setIsFilterPanelOpen(!isFilterPanelOpen)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all border cursor-pointer ${
                isFilterPanelOpen || activeFiltersCount > 0
                  ? 'bg-amber-500/20 text-amber-300 border-amber-400/50 shadow-[0_0_12px_var(--accent-glow)]'
                  : 'bg-white/[0.05] text-slate-500 dark:text-slate-300 hover:bg-white/10 border-slate-200/70 dark:border-white/10'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>تصفية متقدمة</span>
              {activeFiltersCount > 0 && (
                <span className="w-5 h-5 rounded-full bg-amber-400 text-slate-950 font-extrabold text-[10px] flex items-center justify-center">
                  {activeFiltersCount}
                </span>
              )}
            </button>

            {/* Reset All Filters Button */}
            {(activeFiltersCount > 0 || searchQuery) && (
              <button
                onClick={handleResetFilters}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs text-rose-300 hover:text-rose-200 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 transition-all cursor-pointer"
                title="إلغاء وتفريغ جميع الفلاتر"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>إلغاء الفلاتر</span>
              </button>
            )}
          </div>
        </div>

        {/* Expandable Advanced Filtering Panel */}
        {isFilterPanelOpen && (
          <div className="shrink-0 mx-4 p-4 bg-slate-900/80 rounded-xl border border-slate-200/70 dark:border-white/10 space-y-4 animate-in fade-in slide-in-from-top-2 duration-200">
            <div className="flex items-center justify-between border-b border-white/5 pb-2">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-400">
                <Filter className="w-4 h-4" />
                <span>خيارات التصفية والفرز المتقدم</span>
              </div>
              <button
                onClick={() => setIsFilterPanelOpen(false)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-200 p-1 rounded-lg hover:bg-white/5 transition-colors cursor-pointer"
                title="إغلاق لوحة الفلاتر"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              {/* Filter 1: المحكمة والدائرة القضائية */}
              <div className="space-y-2 p-3 bg-white/[0.02] rounded-xl border border-white/5">
                <label className="block text-slate-200 font-semibold flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-amber-400" />
                  <span>تصفية باسم المحكمة</span>
                </label>
                <select
                  value={courtFilter}
                  onChange={(e) => setCourtFilter(e.target.value)}
                  className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all bg-slate-900/90 text-xs"
                >
                  <option value="" className="bg-slate-900 text-slate-100">جميع المحاكم والدوائر ({sessions.length})</option>
                  {courtOptions.map((c) => {
                    const count = sessions.filter((s) => s.court?.trim() === c).length;
                    return (
                      <option key={c} value={c} className="bg-slate-900 text-slate-100">
                        {c} ({count})
                      </option>
                    );
                  })}
                </select>

                {/* Quick Court Pills (Top courts) */}
                {courtOptions.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {courtOptions.slice(0, 3).map((c) => (
                      <button
                        key={c}
                        onClick={() => setCourtFilter(courtFilter === c ? '' : c)}
                        className={`text-[10px] px-2 py-0.5 rounded-lg border transition-all cursor-pointer ${
                          courtFilter === c
                            ? 'bg-amber-500/20 text-amber-300 border-amber-400/40 font-bold'
                            : 'bg-white/[0.04] text-slate-500 dark:text-slate-300 hover:bg-white/10 border-slate-200/70 dark:border-white/10'
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Filter 2: تاريخ الجلسة */}
              <div className="space-y-2 p-3 bg-white/[0.02] rounded-xl border border-white/5">
                <label className="block text-slate-200 font-semibold flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-sky-400" />
                  <span>تصفية بتاريخ الجلسة</span>
                </label>
                
                {/* Date Presets Grid */}
                <div className="grid grid-cols-4 gap-1">
                  {[
                    { id: 'all', label: 'الكل' },
                    { id: 'today', label: 'اليوم' },
                    { id: 'tomorrow', label: 'الغد' },
                    { id: 'this-week', label: 'الأسبوع' },
                    { id: 'this-month', label: 'الشهر' },
                    { id: 'upcoming', label: 'القادمة' },
                    { id: 'past', label: 'السابقة' },
                    { id: 'custom', label: 'مخصص' },
                  ].map((preset) => (
                    <button
                      key={preset.id}
                      onClick={() => setDatePreset(preset.id as any)}
                      className={`text-[10px] py-1 px-1 rounded-lg border text-center transition-all cursor-pointer ${
                        datePreset === preset.id
                          ? 'bg-sky-500/25 text-sky-200 border-sky-400/50 font-bold shadow-[0_0_8px_rgba(56,189,248,0.2)]'
                          : 'bg-white/[0.03] text-slate-500 dark:text-slate-300 hover:bg-white/10 border-slate-200/70 dark:border-white/10'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {/* Custom Date Inputs if 'custom' preset is selected */}
                {datePreset === 'custom' && (
                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <div>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">من تاريخ:</span>
                      <input
                        type="date"
                        value={customDateFrom}
                        onChange={(e) => setCustomDateFrom(e.target.value)}
                        className="w-full liquid-glass-input rounded-lg px-2 py-1 text-[11px] text-slate-100 focus:outline-none transition-all"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5">إلى تاريخ:</span>
                      <input
                        type="date"
                        value={customDateTo}
                        onChange={(e) => setCustomDateTo(e.target.value)}
                        className="w-full liquid-glass-input rounded-lg px-2 py-1 text-[11px] text-slate-100 focus:outline-none transition-all"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Filter 3: حالة القضية / الجلسة */}
              <div className="space-y-2 p-3 bg-white/[0.02] rounded-xl border border-white/5">
                <label className="block text-slate-200 font-semibold flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-emerald-400" />
                  <span>تصفية بحالة القضية</span>
                </label>
                
                <div className="flex flex-wrap gap-1">
                  <button
                    onClick={() => setStatusFilter('')}
                    className={`text-[10px] px-2 py-1 rounded-lg border transition-all cursor-pointer ${
                      statusFilter === ''
                        ? 'bg-amber-500/20 text-amber-300 border-amber-400/40 font-bold'
                        : 'bg-white/[0.03] text-slate-500 dark:text-slate-300 hover:bg-white/10 border-slate-200/70 dark:border-white/10'
                    }`}
                  >
                    جميع الحالات
                  </button>
                  {statusOptions.map((st) => {
                    const isSelected = statusFilter === st;
                    const badgeClass = getStatusBadge(st);
                    return (
                      <button
                        key={st}
                        onClick={() => setStatusFilter(isSelected ? '' : st)}
                        className={`text-[10px] px-2 py-1 rounded-lg border transition-all flex items-center gap-1 cursor-pointer ${
                          isSelected
                            ? `${badgeClass} font-bold shadow-sm ring-1 ring-white/20`
                            : 'bg-white/[0.03] text-slate-500 dark:text-slate-300 hover:bg-white/10 border-slate-200/70 dark:border-white/10'
                        }`}
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                        <span>{st}</span>
                        {isSelected && <Check className="w-2.5 h-2.5" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Active Filter Chips Row */}
        {activeFiltersCount > 0 && (
          <div className="shrink-0 mx-4 flex flex-wrap items-center gap-2 p-2.5 bg-amber-500/[0.05] rounded-xl border border-amber-400/20 text-xs">
            <span className="text-slate-500 dark:text-slate-400 text-[11px] font-medium">الفلاتر النشطة:</span>

            {courtFilter && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-400/30 text-[11px]">
                <Building2 className="w-3 h-3" />
                <span>المحكمة: {courtFilter}</span>
                <button
                  onClick={() => setCourtFilter('')}
                  className="hover:text-slate-950 dark:hover:text-white p-0.5 rounded cursor-pointer"
                  title="إزالة فلتر المحكمة"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {datePreset !== 'upcoming' && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-500/20 text-sky-300 border border-sky-400/30 text-[11px]">
                <Calendar className="w-3 h-3" />
                <span>
                  التاريخ:{' '}
                  {datePreset === 'today'
                    ? 'جلسات اليوم'
                    : datePreset === 'tomorrow'
                    ? 'جلسات الغد'
                    : datePreset === 'this-week'
                    ? 'هذا الأسبوع'
                    : datePreset === 'this-month'
                    ? 'هذا الشهر'
                    : datePreset === 'all'
                    ? 'عرض الكل'
                    : datePreset === 'past'
                    ? 'الأرشيف التلقائي'
                    : `مخصص (${customDateFrom || 'البداية'} إلى ${customDateTo || 'النهاية'})`}
                </span>
                <button
                  onClick={() => {
                    setDatePreset('upcoming');
                    setCustomDateFrom('');
                    setCustomDateTo('');
                  }}
                  className="hover:text-slate-950 dark:hover:text-white p-0.5 rounded cursor-pointer"
                  title="العودة لعرض الرول القادم"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {statusFilter && (
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] border ${getStatusBadge(statusFilter)}`}>
                <Tag className="w-3 h-3" />
                <span>الحالة: {statusFilter}</span>
                <button
                  onClick={() => setStatusFilter('')}
                  className="hover:text-slate-950 dark:hover:text-white p-0.5 rounded cursor-pointer"
                  title="إزالة فلتر الحالة"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            <button
              onClick={handleResetFilters}
              className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-rose-300 underline mr-auto cursor-pointer"
            >
              تفريغ كل الفلاتر ({activeFiltersCount})
            </button>
          </div>
        )}

        <DataTableContainer
          isEmpty={filteredSessions.length === 0}
          emptyState={
            <div className="max-w-md mx-auto space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center mx-auto">
                <Filter className="w-6 h-6" />
              </div>
              <p className="text-slate-200 font-bold text-sm">
                لا توجد جلسات تطابق معايير الفلترة المحددة
              </p>
              <p className="text-slate-500 dark:text-slate-400 text-xs">
                {activeFiltersCount > 0
                  ? 'جرب تعديل خيارات اسم المحكمة، نطاق التاريخ، أو حالة القضية للوصول للرول المطلوب.'
                  : 'لم يتم قيد أي جلسات بعد، يمكنك البدء بإضافة جلسة جديدة.'}
              </p>
              {activeFiltersCount > 0 && (
                <button
                  onClick={handleResetFilters}
                  className="px-4 py-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-400/40 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>إلغاء الفلاتر وعرض كافة الجلسات</span>
                </button>
              )}
            </div>
          }
        >
          <table className="w-full text-right text-[11.5px]">
            <thead className="bg-slate-100/95 dark:bg-slate-900/90 backdrop-blur text-slate-800 dark:text-slate-200 border-b border-slate-200 dark:border-white/10 sticky top-0 z-10 text-[11px]">
              <tr>
                <th className="px-2 py-2 whitespace-nowrap">التاريخ</th>
                <th className="px-2 py-2 whitespace-nowrap">رقم الدعوى</th>
                <th className="px-2 py-2 whitespace-nowrap">نوع القضية</th>
                <th className="px-2 py-2 whitespace-nowrap">الموكل</th>
                <th className="px-2 py-2 whitespace-nowrap">المحكمة والدائرة</th>
                <th className="px-2 py-2 whitespace-nowrap">الحالة</th>
                <th className="px-2 py-2 whitespace-nowrap">القرار / المطلوب</th>
                <th className="px-2 py-2 whitespace-nowrap">المسجل</th>
                <th className="px-2 py-2 text-center whitespace-nowrap">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {filteredSessions.length === 0 ? null : (
                filteredSessions.map((s) => {
                  const isMobile = s.device_type === 'mobile';
                  const linkedClient = clients.find((c) => c.name === s.client);
                  const isSelected = selectedSessionId === s.id;
                  const effectiveStatus = getEffectiveStatus(s);
                  const statusBadgeClass = getStatusBadge(effectiveStatus);
                  const sessionCaseType = getSessionCaseType(s);
                  const matchedCase = findCaseForSession(s, cases);
                  const sessionDegree = getSessionLitigationDegree(s, matchedCase);

                  const sessionFullText = `⚖️ *بيانات جلسة قضائية*
التاريخ: ${s.date}
الدرجة: ${sessionDegree === 'appeal' ? 'استئناف (ثاني درجة)' : 'أول درجة'}
رقم الدعوى: ${s.no}
نوع القضية: ${sessionCaseType || 'غير محدد'}
الموكل: ${s.client}
المحكمة والدائرة: ${s.court}${s.chamber ? ` - ${s.chamber}` : ''}
حالة القضية: ${effectiveStatus}
المطلوب / القرار: ${s.action}
المسجل: ${s.created_by || 'الكمبيوتر'}`;

                  return (
                    <tr 
                      key={s.id} 
                      className={`transition-colors ${isSelected ? 'bg-amber-400/10 border-amber-400/30' : 'hover:bg-slate-100/60 dark:hover:bg-white/[0.04]'}`}
                    >
                      <td className="px-2 py-1.5 font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap tabular-nums">
                        <div className="flex items-center gap-1">
                          <span>{s.date}</span>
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
                      <td className="px-2 py-1.5 font-semibold text-slate-900 dark:text-slate-200 align-top">
                        {/* العرض على div جوه الخلية: max-width على خلية جدول بـauto layout
                            مش بتتطبق، فالنص كان بيطلع فوق شيب نوع القضية على الكمبيوتر
                            والتليفون. العرض الثابت + truncate بيقطع النص بأمان. */}
                        <div className="flex w-[104px] flex-col items-start gap-0.5 overflow-hidden sm:w-[168px]">
                          {onOpenCaseDetails ? (
                            <button
                              onClick={() => {
                                const foundCase = matchedCase || {
                                  id: s.caseId || `case_${s.no}`,
                                  no: s.no,
                                  client: s.client,
                                  opp: '',
                                  sub: sessionCaseType || '',
                                  court: s.court,
                                  chamber: s.chamber,
                                  dir: '',
                                  status: effectiveStatus,
                                };
                                onOpenCaseDetails(foundCase);
                              }}
                              className="text-amber-600 dark:text-amber-400 hover:underline font-bold text-right cursor-pointer flex w-full min-w-0 items-center gap-1 group tabular-nums"
                              title="عرض لوحة معلومات القضية وتتبع خط سير الجلسات"
                            >
                              <Briefcase className="w-3 h-3 opacity-70 group-hover:opacity-100 transition-opacity shrink-0" />
                              <span className="min-w-0 flex-1 truncate">{s.no}</span>
                            </button>
                          ) : (
                            <span className="w-full min-w-0 truncate tabular-nums">{s.no}</span>
                          )}
                          {sessionDegree === 'appeal' && (
                            <span className="inline-flex items-center px-1 py-0.2 rounded bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/30 text-[9.5px] font-bold">
                              استئناف{matchedCase?.no ? ` • ${matchedCase.no}` : ''}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-slate-700 dark:text-slate-300 font-medium align-top">
                        {sessionCaseType ? (
                          <div className="w-[92px] overflow-hidden sm:w-[124px]">
                          <span
                            title={sessionCaseType}
                            className="block w-full truncate px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 text-[10.5px] font-semibold"
                          >
                            {sessionCaseType}
                          </span>
                          </div>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">-</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 max-w-[140px]">
                        <button
                          onClick={() => {
                            if (linkedClient) onOpenClientDossier(linkedClient);
                          }}
                          title={s.client}
                          className="hover:underline text-slate-700 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 font-medium cursor-pointer text-right truncate block max-w-full"
                        >
                          {s.client}
                        </button>
                      </td>
                      <td className="px-2 py-1.5 text-slate-700 dark:text-slate-300 max-w-[145px]">
                        <button
                          onClick={() => setCourtFilter(courtFilter === s.court ? '' : s.court)}
                          className="hover:text-amber-600 dark:hover:text-amber-300 transition-colors text-right cursor-pointer truncate block max-w-full"
                          title={`تصفية حسب هذه المحكمة: ${s.court}`}
                        >
                          {s.court}
                        </button>
                        {s.chamber && (
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate" title={s.chamber}>
                            {s.chamber}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-1.5 whitespace-nowrap">
                        <div className="flex items-center gap-1 flex-wrap">
                          <button
                            onClick={() => setStatusFilter(statusFilter === effectiveStatus ? '' : effectiveStatus)}
                            title={`تصفية حسب الحالة: ${effectiveStatus}`}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-bold border transition-transform hover:scale-105 cursor-pointer ${statusBadgeClass}`}
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                            <span>{effectiveStatus}</span>
                          </button>
                          {(s.date < todayStr || effectiveStatus.includes('محكوم') || effectiveStatus.includes('مشطوب') || effectiveStatus.includes('منتهي') || s.isArchived) && (
                            <span 
                              className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[9px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                              title="جلسة منتهية مؤرشفة تلقائياً"
                            >
                              <Archive className="w-2.5 h-2.5" />
                              <span>مؤرشفة</span>
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-slate-800 dark:text-slate-200 max-w-[180px] truncate" title={s.action}>
                        {s.action || '-'}
                      </td>
                      <td className="px-2 py-1.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                            isMobile
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                              : 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/30'
                          }`}
                        >
                          {isMobile ? <Smartphone className="w-3 h-3" /> : <Laptop className="w-3 h-3" />}
                          <span>{s.created_by || 'الكمبيوتر'}</span>
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1">
                          {/* Quick Edit Button */}
                          <button
                            onClick={() => onEditSession(s)}
                            className="p-1 text-slate-600 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-slate-200/70 dark:hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
                            title="تعديل بيانات الجلسة"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          {/* Quick Direct Delete Button with Confirmation */}
                          {confirmDeleteSessionId === s.id ? (
                            <div className="flex items-center gap-1 bg-rose-500/20 border border-rose-500/40 rounded-lg px-1 py-0.5 animate-in fade-in zoom-in-95 duration-100">
                              <span className="text-[10px] text-rose-300 font-bold">حذف؟</span>
                              <button
                                onClick={() => {
                                  onDeleteSession(s.id);
                                  setConfirmDeleteSessionId(null);
                                }}
                                className="px-1.5 py-0.5 bg-rose-600 hover:bg-rose-700 text-white rounded text-[10px] font-bold transition cursor-pointer"
                                title="تأكيد حذف الجلسة نهائياً"
                              >
                                نعم
                              </button>
                              <button
                                onClick={() => setConfirmDeleteSessionId(null)}
                                className="px-1 py-0.5 bg-slate-700 hover:bg-slate-600 text-slate-500 dark:text-slate-300 rounded text-[10px] transition cursor-pointer"
                                title="إلغاء الحذف"
                              >
                                لا
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setConfirmDeleteSessionId(s.id)}
                              className="p-1 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer"
                              title="حذف الجلسة نهائياً"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {/* Full Action Dropdown Menu */}
                          <ActionMenu
                            title={`خيارات جلسة: ${s.no}`}
                            onEdit={() => onEditSession(s)}
                            onCopyText={{ label: 'نسخ رقم القضية', text: s.no }}
                            onCopyFull={{ label: 'نسخ بيانات الجلسة كاملة', text: sessionFullText }}
                            onOpenDossier={linkedClient ? () => onOpenClientDossier(linkedClient) : undefined}
                            onOpenFolder={
                              linkedClient && onOpenFolder
                                ? () => onOpenFolder(linkedClient.folder_path || '', linkedClient.name)
                                : undefined
                            }
                            folderLabel="فتح مجلد الموكل"
                            isSelected={isSelected}
                            onToggleSelect={() => setSelectedSessionId(isSelected ? null : s.id)}
                            onDelete={() => onDeleteSession(s.id)}
                            deleteLabel="حذف الجلسة"
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </DataTableContainer>
        </div>
      </WorkspaceCardShell>
    </div>
  );
};
