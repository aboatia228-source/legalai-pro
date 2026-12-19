import { UI } from '../../lib/uiText';
import React, { useState, useMemo } from 'react';
import { formatNumber } from '../../lib/format';
import { computeFinanceTotals } from '../../lib/financeTotals';
import {
  X,
  Briefcase,
  Calendar,
  User,
  Building2,
  FolderOpen,
  Copy,
  Check,
  Clock,
  Plus,
  Edit3,
  Trash2,
  Share2,
  ArrowUpDown,
  Archive,
  Layers,
  StickyNote,
  ExternalLink,
  Printer,
  MessageCircle,
  ScanLine,
  Scale,
  Save,
  ArrowLeftRight,
  Mic,
  FileText,
  Download,
} from 'lucide-react';
import { isNativeShell } from '../../lib/hubEndpoint';
import { isSafeMediaUrl } from '../../lib/mediaUrl';
import { CaseItem, Session, Client, NoteItem, AudioNoteItem, ExecutionItem, LawyerProfile, DocumentItem, FinanceTransaction, LitigationDegree, APPEAL_PARTY_ROLES } from '../../types';
import { getCaseClientsList, getCaseOpponentsList, normalizePartyName } from '../../lib/folderUtils';
import { 
  getCaseSessionsTimeline, 
  orderSessionsNearestFirst,
  getSessionLitigationDegree,
  isSessionEndedOrArchived, 
  getArabicDayName, 
  getSessionRelativeTime,
  getTodayDateStr,
  generateCaseTimelineReport
} from '../../lib/sessionUtils';
import { buildCaseWhatsAppSummary, openWhatsApp } from '../../lib/whatsappUtils';
import { RecordHistory } from '../RecordHistory';
import { printCaseSummaryPdf } from '../../lib/printPdfUtils';


const formatAudioDuration = (seconds?: number): string => {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

interface Props {
  caseItem: CaseItem | null;
  onClose: () => void;
  sessions: Session[];
  clients: Client[];
  notes?: NoteItem[];
  audioNotes?: AudioNoteItem[];
  documents?: DocumentItem[];
  executions?: ExecutionItem[];
  financeTransactions?: FinanceTransaction[];
  profile?: LawyerProfile;
  clientsBasePath?: string;
  onEditCase: (caseItem: CaseItem) => void;
  onUpdateCase?: (caseId: string, updates: Partial<CaseItem>) => void;
  onOpenFolder: (path: string, title: string) => void;
  onOpenClientDossier: (client: Client) => void;
  onAddSessionForCase: (caseItem: CaseItem, preferredDegree?: LitigationDegree) => void;
  onEditSession?: (session: Session) => void;
  onDeleteSession?: (id: string) => void;
  onDeleteAudioNote?: (id: string) => void;
  onDeleteDocument?: (id: string) => void;
  onOpenAddNote?: (caseItem: CaseItem) => void;
  onNotify?: (msg: string) => void;
  onScanDocuments?: (caseItem: CaseItem) => void;
}

export const CaseDetailsModal: React.FC<Props> = ({
  caseItem,
  onClose,
  sessions,
  clients,
  notes = [],
  audioNotes = [],
  documents = [],
  financeTransactions = [],
  profile,
  onEditCase,
  onUpdateCase,
  onOpenFolder,
  onOpenClientDossier,
  onAddSessionForCase,
  onEditSession,
  onDeleteSession,
  onDeleteAudioNote,
  onDeleteDocument,
  onOpenAddNote,
  onNotify,
  onScanDocuments,
}) => {
  // التليفون ميعرضش أي مسار ملفات على الجهاز (زي باقي الشاشات).
  const phoneNoPaths = isNativeShell();
  const [sortAscending, setSortAscending] = useState(true);
  const [sessionFilter, setSessionFilter] = useState<'all' | 'upcoming' | 'archived'>('all');
  const [activeDegreeTab, setActiveDegreeTab] = useState<LitigationDegree>(
    caseItem?.appealNo ? 'appeal' : 'first_instance'
  );
  const [isEditingAppeal, setIsEditingAppeal] = useState(false);
  const [appealNoInput, setAppealNoInput] = useState(caseItem?.appealNo || '');
  const [appealCourtInput, setAppealCourtInput] = useState(caseItem?.appealCourt || '');
  const [appealChamberInput, setAppealChamberInput] = useState(caseItem?.appealChamber || '');
  const [appealDateInput, setAppealDateInput] = useState(caseItem?.appealDate || '');
  const [appealClientRoleInput, setAppealClientRoleInput] = useState(caseItem?.appealClientRole || '');
  const [appealOpponentRoleInput, setAppealOpponentRoleInput] = useState(caseItem?.appealOpponentRole || '');
  const [appealError, setAppealError] = useState<string | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);
  const [copiedFolder, setCopiedFolder] = useState(false);

  // Sync inline appeal fields and default degree tab when switching cases
  React.useEffect(() => {
    if (!caseItem) return;
    setAppealNoInput(caseItem.appealNo || '');
    setAppealCourtInput(caseItem.appealCourt || '');
    setAppealChamberInput(caseItem.appealChamber || '');
    setAppealDateInput(caseItem.appealDate || '');
    setAppealClientRoleInput(caseItem.appealClientRole || '');
    setAppealOpponentRoleInput(caseItem.appealOpponentRole || '');
    setAppealError(null);
    setIsEditingAppeal(false);
    setActiveDegreeTab(caseItem.appealNo ? 'appeal' : 'first_instance');
  }, [caseItem?.id]);

  React.useEffect(() => {
    if (!caseItem || isEditingAppeal) return;
    setAppealNoInput(caseItem.appealNo || '');
    setAppealCourtInput(caseItem.appealCourt || '');
    setAppealChamberInput(caseItem.appealChamber || '');
    setAppealDateInput(caseItem.appealDate || '');
    setAppealClientRoleInput(caseItem.appealClientRole || '');
    setAppealOpponentRoleInput(caseItem.appealOpponentRole || '');
  }, [
    caseItem?.appealNo,
    caseItem?.appealCourt,
    caseItem?.appealChamber,
    caseItem?.appealDate,
    caseItem?.appealClientRole,
    caseItem?.appealOpponentRole,
    isEditingAppeal,
    caseItem,
  ]);

  const todayStr = getTodayDateStr();

  // All sessions belonging to this case (hooks ALWAYS before any early return)
  const allCaseSessions = useMemo(() => {
    if (!caseItem) return [];
    const timeline = getCaseSessionsTimeline(caseItem, sessions, true);
    // الافتراضي: الأقرب قادم أولاً ثم اللي عدّى — والتبديل بيرجّع الترتيب الوقائعي.
    return sortAscending ? orderSessionsNearestFirst(timeline, getTodayDateStr()) : [...timeline].reverse();
  }, [caseItem, sessions, sortAscending]);

  const firstInstanceSessions = useMemo(() => {
    if (!caseItem) return [];
    return allCaseSessions.filter((s) => getSessionLitigationDegree(s, caseItem) === 'first_instance');
  }, [allCaseSessions, caseItem]);

  const appealSessions = useMemo(() => {
    if (!caseItem) return [];
    return allCaseSessions.filter((s) => getSessionLitigationDegree(s, caseItem) === 'appeal');
  }, [allCaseSessions, caseItem]);

  // Overall statistics
  const totalSessionsCount = allCaseSessions.length;
  const archivedSessions = useMemo(() => {
    return allCaseSessions.filter((s) => isSessionEndedOrArchived(s, todayStr));
  }, [allCaseSessions, todayStr]);

  const upcomingSessions = useMemo(() => {
    return allCaseSessions.filter((s) => !isSessionEndedOrArchived(s, todayStr));
  }, [allCaseSessions, todayStr]);

  // Next immediate session (across either degree)
  const nextSession = useMemo(() => {
    const sortedByNearest = [...allCaseSessions]
      .filter((s) => s.date >= todayStr)
      .sort((a, b) => a.date.localeCompare(b.date));
    return sortedByNearest[0] || null;
  }, [allCaseSessions, todayStr]);

  // Active tab degree sessions & per-tab filtered counts
  const activeTabSessions = activeDegreeTab === 'appeal' ? appealSessions : firstInstanceSessions;
  const activeTabArchived = useMemo(
    () => activeTabSessions.filter((s) => isSessionEndedOrArchived(s, todayStr)),
    [activeTabSessions, todayStr]
  );
  const activeTabUpcoming = useMemo(
    () => activeTabSessions.filter((s) => !isSessionEndedOrArchived(s, todayStr)),
    [activeTabSessions, todayStr]
  );

  const displayedSessions = useMemo(() => {
    if (sessionFilter === 'upcoming') {
      return activeTabUpcoming;
    }
    if (sessionFilter === 'archived') {
      return activeTabArchived;
    }
    return activeTabSessions;
  }, [sessionFilter, activeTabSessions, activeTabUpcoming, activeTabArchived]);

  // Notes linked to this case (by caseId, primary number, or appeal number)
  const linkedNotes = useMemo(() => {
    if (!caseItem) return [];
    return notes.filter(
      (n) =>
        n.caseId === caseItem.id ||
        n.caseNo === caseItem.no ||
        (caseItem.appealNo && n.caseNo === caseItem.appealNo)
    );
  }, [notes, caseItem]);

  const linkedAudioNotes = useMemo(() => {
    if (!caseItem) return [];
    return audioNotes.filter(
      (a) =>
        !a.isDeleted &&
        (a.caseId === caseItem.id ||
          a.case_id === caseItem.id ||
          a.caseNumber === caseItem.no ||
          a.case_number === caseItem.no ||
          (caseItem.appealNo && (a.caseNumber === caseItem.appealNo || a.case_number === caseItem.appealNo)))
    );
  }, [audioNotes, caseItem]);

  const linkedDocuments = useMemo(() => {
    if (!caseItem) return [];
    const seen = new Map<string, DocumentItem>();
    documents.forEach((doc) => {
      if (!doc || doc.isDeleted) return;
      const matches =
        doc.case_id === caseItem.id ||
        doc.case_no === caseItem.no ||
        (caseItem.appealNo && doc.case_no === caseItem.appealNo);
      if (matches && !seen.has(doc.id)) seen.set(doc.id, doc);
    });
    return Array.from(seen.values());
  }, [documents, caseItem]);

  const [resolvedAudioUrls, setResolvedAudioUrls] = useState<Record<string, string>>({});

  React.useEffect(() => {
    const readMedia = window.electronAPI?.readMediaDataUrl;
    if (!readMedia || linkedAudioNotes.length === 0) return;
    linkedAudioNotes.forEach((audio) => {
      if (resolvedAudioUrls[audio.id]) return;
      if (audio.compressed_base64 || isSafeMediaUrl(audio.file_url)) return;
      const fp = audio.filePath || audio.file_path;
      if (!fp) return;
      readMedia({ filePath: fp, mimeType: audio.mime_type || 'audio/mp4' })
        .then((res) => {
          if (res?.success && res.dataUrl) {
            setResolvedAudioUrls((prev) => ({ ...prev, [audio.id]: res.dataUrl! }));
          }
        })
        .catch(() => {});
    });
  }, [linkedAudioNotes, resolvedAudioUrls]);

  const caseClientParties = useMemo(() => getCaseClientsList(caseItem), [caseItem]);
  const caseOppParties = useMemo(() => getCaseOpponentsList(caseItem), [caseItem]);

  if (!caseItem) return null;

  const handleSaveAppealInline = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedNo = appealNoInput.trim();
    if (!cleanedNo) {
      setAppealError('الرجاء إدخال رقم الطعن بالاستئناف قبل الحفظ.');
      return;
    }
    setAppealError(null);
    if (onUpdateCase) {
      onUpdateCase(caseItem.id, {
        appealNo: cleanedNo,
        appealCourt: appealCourtInput.trim(),
        appealChamber: appealChamberInput.trim(),
        appealDate: appealDateInput.trim(),
        appealClientRole: appealClientRoleInput.trim(),
        appealOpponentRole: appealOpponentRoleInput.trim(),
      });
    } else {
      onEditCase({
        ...caseItem,
        appealNo: cleanedNo,
        appealCourt: appealCourtInput.trim(),
        appealChamber: appealChamberInput.trim(),
        appealDate: appealDateInput.trim(),
        appealClientRole: appealClientRoleInput.trim(),
        appealOpponentRole: appealOpponentRoleInput.trim(),
      });
    }
    setIsEditingAppeal(false);
    setActiveDegreeTab('appeal');
    onNotify?.(`🏛️ تم ربط رقم الاستئناف (${cleanedNo}) بالقضية بنجاح`);
  };

  // Find primary linked client
  const primaryClientName = caseClientParties[0]?.name || caseItem.client || '';
  const linkedClient = clients.find(
    (c) => normalizePartyName(c.name) === normalizePartyName(primaryClientName)
  );

  const handleCopyReport = () => {
    const report = generateCaseTimelineReport(caseItem, sessions);
    navigator.clipboard.writeText(report);
    setCopiedReport(true);
    onNotify?.('📋 تم نسخ تقرير خط سير القضية والجلسات بالكامل');
    setTimeout(() => setCopiedReport(false), 2000);
  };

  const handleShareViaWhatsApp = () => {
    const summaryMsg = buildCaseWhatsAppSummary(caseItem, sessions, profile?.name);
    // Find first matching client with a phone number
    const clientWithPhone =
      (linkedClient?.phone ? linkedClient : undefined) ||
      caseClientParties
        .map((cp) => clients.find((c) => normalizePartyName(c.name) === normalizePartyName(cp.name)))
        .find((c) => c && c.phone?.trim());

    openWhatsApp({
      phone: clientWithPhone?.phone,
      message: summaryMsg,
      onNotify,
    });
  };

  const handlePrintCaseReport = () => {
    printCaseSummaryPdf({
      caseItem,
      sessions,
      notes,
      documents,
      financeTransactions,
      profile,
      onNotify,
    });
  };

  const handleCopyFolder = () => {
    if (caseItem.dir) {
      navigator.clipboard.writeText(caseItem.dir);
      setCopiedFolder(true);
      onNotify?.('📂 تم نسخ مسار مجلد القضية');
      setTimeout(() => setCopiedFolder(false), 2000);
    }
  };

  const handleClientClick = (targetName?: string) => {
    const nameToOpen = (targetName || primaryClientName).trim();
    const matched = clients.find(
      (c) => normalizePartyName(c.name) === normalizePartyName(nameToOpen)
    );
    if (matched) {
      onOpenClientDossier(matched);
    } else if (linkedClient && !targetName) {
      onOpenClientDossier(linkedClient);
    } else {
      onOpenClientDossier({
        id: `synthetic_${nameToOpen}`,
        name: nameToOpen || caseItem.client,
        phone: '',
        national: '',
        poa: '',
        address: '',
      });
    }
  };

  return (
    <div className="fixed inset-0 z-[120] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-200" onClick={onClose}>
      <div 
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-4xl liquid-glass sheet-surface liquid-glass-card rounded-2xl shadow-2xl border border-slate-200/80 dark:border-white/15 overflow-hidden flex flex-col max-h-[92vh] bg-slate-50/98 dark:bg-slate-900/95"
        dir="rtl"
      >
        <div className="px-3 pt-3 shrink-0">
          <RecordHistory record={caseItem as any} compact />
        </div>
        {/* Top Accent Header Bar */}
        <div className="bg-gradient-to-r from-amber-600 via-amber-500 to-amber-600 p-3 md:p-4 lg:p-5 text-slate-950 flex items-start justify-between gap-2 md:gap-3 shadow-md shrink-0">
          <div className="flex items-start gap-2 md:gap-3 min-w-0 flex-1">
            <div className="p-1.5 md:p-2.5 bg-slate-950/20 backdrop-blur rounded-xl border border-slate-950/20 mt-0.5 shrink-0">
              <Briefcase className="w-5 h-5 md:w-6 md:h-6 text-slate-950" />
            </div>
            <div className="min-w-0 flex-1">
              {/* سطر الشارات: تليفون = سطر واحد مقصوص */}
              <div className="flex items-center gap-1.5 md:gap-2 flex-nowrap md:flex-wrap overflow-hidden">
                <span className="hidden md:inline-block text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-950/20 text-slate-950 border border-slate-950/20 whitespace-nowrap">
                  لوحة معلومات القضية وخط السير
                </span>
                <span className="text-[10px] md:text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-950 text-amber-400 whitespace-nowrap shrink-0">
                  {caseItem.status || 'متداولة'}
                </span>
                {caseItem.appealNo && (
                  <span className="md:hidden text-[10px] font-bold px-2 py-0.5 rounded-lg bg-slate-950 text-amber-300 border border-slate-950/30 inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                    <Scale className="w-3 h-3" />
                    <span>استئناف {caseItem.appealNo}</span>
                  </span>
                )}
                {archivedSessions.length > 0 && (
                  <span className="hidden md:inline-flex text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-900/40 text-slate-950 border border-slate-950/20 items-center gap-1 whitespace-nowrap">
                    <Archive className="w-3 h-3" />
                    <span>أرشفة تلقائية ({archivedSessions.length})</span>
                  </span>
                )}
              </div>
              {/* رقم الدعوى في سطر واحد */}
              <h2 className="text-base md:text-lg lg:text-xl font-extrabold mt-0.5 md:mt-1 text-slate-950 flex items-center gap-2 flex-nowrap tabular-nums overflow-hidden">
                <span className="whitespace-nowrap truncate">دعوى رقم: {caseItem.no}</span>
                {caseItem.appealNo && (
                  <span className="hidden md:inline-flex text-xs lg:text-sm font-extrabold px-2.5 py-0.5 rounded-lg bg-slate-950 text-amber-300 border border-slate-950/30 items-center gap-1.5 whitespace-nowrap shrink-0">
                    <Scale className="w-3.5 h-3.5" />
                    <span>استئناف رقم: {caseItem.appealNo}</span>
                  </span>
                )}
              </h2>
              {/* سطر الموضوع/المحكمة في سطر واحد */}
              <p className="text-[11px] md:text-xs text-slate-900/80 mt-0.5 font-medium truncate whitespace-nowrap">
                {caseItem.sub || UI.t36} • {caseItem.court || 'المحكمة غير محددة'}
                {caseItem.chamber ? ` (${caseItem.chamber})` : ''}
                {caseItem.appealNo && caseItem.appealCourt ? ` · استئناف: ${caseItem.appealCourt}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
            <button
                data-print-trigger="case-details"
              onClick={handlePrintCaseReport}
              className="px-2.5 py-2 bg-white/85 hover:bg-white text-slate-950 rounded-xl transition-all border border-slate-950/15 cursor-pointer flex items-center gap-1.5 text-xs font-extrabold shadow-xs"
              title="معاينة وطباعة تقرير القضية وخط سيرها"
            >
              <Printer className="w-4 h-4" />
              <span className="hidden sm:inline">معاينة وطباعة التقرير</span>
            </button>

            {onScanDocuments && (
              <button
                onClick={() => onScanDocuments(caseItem)}
                className="px-2.5 py-2 bg-slate-950 text-amber-300 hover:bg-slate-800 rounded-xl transition-all border border-slate-950/15 cursor-pointer flex items-center gap-1.5 text-xs font-extrabold shadow-xs"
                title="مسح مستند ورقي وحفظه في ملف هذه القضية"
              >
                <ScanLine className="w-4 h-4" />
                <span className="hidden sm:inline">مسح مستند للقضية</span>
              </button>
            )}

            <button
              onClick={handleShareViaWhatsApp}
              className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition-all border border-emerald-900/20 cursor-pointer flex items-center gap-1.5 text-xs font-bold shadow-xs"
              title="إرسال ملخص القضية كاملاً للموكل عبر واتساب"
            >
              <MessageCircle className="w-4 h-4" />
              <span className="hidden sm:inline">إرسال بالواتساب للموكل</span>
            </button>

            <button
              onClick={handleCopyReport}
              className="p-2 bg-slate-950/15 hover:bg-slate-950/30 text-slate-950 rounded-xl transition-all border border-slate-950/20 cursor-pointer flex items-center gap-1 text-xs font-bold"
              title="نسخ نص تقرير خط سير القضية"
            >
              {copiedReport ? <Check className="w-4 h-4 text-emerald-950" /> : <Copy className="w-4 h-4" />}
            </button>

            <button
              onClick={onClose}
              className="p-2 bg-slate-950/15 hover:bg-slate-950/30 text-slate-950 rounded-xl transition-all border border-slate-950/20 cursor-pointer"
              title="إغلاق النافذة"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-6 flex-1 text-slate-800 dark:text-slate-100">
          {/* Quick Metrics Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
            <div className="p-3 rounded-xl bg-slate-100/90 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10 flex flex-col justify-between">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">إجمالي الجلسات المقيدة</span>
              <div className="flex items-baseline gap-1.5 mt-1 tabular-nums">
                <span className="text-xl font-extrabold text-amber-600 dark:text-amber-400">{totalSessionsCount}</span>
                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                  ({firstInstanceSessions.length} أول درجة · {appealSessions.length} استئناف)
                </span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col justify-between">
              <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                <Archive className="w-3.5 h-3.5" />
                <span>جلسات منتهية (مؤرشفة)</span>
              </span>
              <div className="flex items-baseline gap-1.5 mt-1 tabular-nums">
                <span className="text-xl font-extrabold text-emerald-600 dark:text-emerald-400">{archivedSessions.length}</span>
                <span className="text-[10px] text-emerald-600/80 dark:text-emerald-300/80">أرشفة تلقائية</span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 flex flex-col justify-between">
              <span className="text-[11px] font-semibold text-sky-700 dark:text-sky-300 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                <span>الجلسات القادمة</span>
              </span>
              <div className="flex items-baseline gap-1.5 mt-1 tabular-nums">
                <span className="text-xl font-extrabold text-sky-600 dark:text-sky-400">{upcomingSessions.length}</span>
                <span className="text-[10px] text-sky-600/80 dark:text-sky-300/80">قيد المتابعة</span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-col justify-between">
              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">أقرب موعد قادم</span>
              <div className="mt-1">
                {nextSession ? (
                  <div>
                    <span className="text-xs font-bold text-amber-600 dark:text-amber-400 block tabular-nums">{nextSession.date}</span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate block">
                      {getSessionLitigationDegree(nextSession, caseItem) === 'appeal' ? 'استئناف' : 'أول درجة'} · {getSessionRelativeTime(nextSession.date, todayStr).label}
                    </span>
                  </div>
                ) : (
                  <span className="text-xs text-slate-400">لا يوجد موعد محدد</span>
                )}
              </div>
            </div>
          </div>

          {/* Core Case Information Details Card */}
          <div className="p-4 rounded-xl bg-slate-100/90 dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 space-y-3.5">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                <Layers className="w-4 h-4" />
                <span>بيانات وملف القضية والدعوى</span>
              </h3>
              <button
                onClick={() => onEditCase(caseItem)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-500/15 hover:bg-amber-500 text-amber-700 dark:text-amber-300 hover:text-slate-950 transition border border-amber-500/30 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>تعديل بيانات القضية</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <div>
                <span className="text-slate-500 dark:text-slate-400 block mb-1 font-medium">
                  {caseClientParties.length > 1 ? `الموكلون في الدعوى (${caseClientParties.length}):` : 'الموكل وصفته القانونية:'}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(caseClientParties.length > 0 ? caseClientParties : [{ name: caseItem.client }]).map((cp, idx) => (
                    <button
                      key={`${cp.name}-${idx}`}
                      type="button"
                      onClick={() => handleClientClick(cp.name)}
                      className="font-bold text-amber-600 dark:text-amber-400 hover:underline inline-flex items-center gap-1 cursor-pointer bg-amber-500/10 px-2 py-0.5 rounded-lg border border-amber-500/25"
                      title="عرض بطاقة الموكل وملفاته الشاملة"
                    >
                      <User className="w-3 h-3" />
                      <span>{cp.name}</span>
                      {cp.role && (
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-800 dark:text-amber-200 font-semibold">
                          {cp.role}
                        </span>
                      )}
                      <ExternalLink className="w-2.5 h-2.5 text-slate-400" />
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="text-slate-500 dark:text-slate-400 block mb-1 font-medium">
                  {caseOppParties.length > 1 ? `الخصوم في الدعوى (${caseOppParties.length}):` : 'الخصم وصفته القانونية:'}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {caseOppParties.length > 0 ? (
                    caseOppParties.map((op, idx) => (
                      <span
                        key={`${op.name}-${idx}`}
                        className="font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1 bg-rose-500/10 px-2 py-0.5 rounded-lg border border-rose-500/25"
                      >
                        <span>{op.name}</span>
                        {op.role && (
                          <span className="text-[10px] px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-700 dark:text-rose-300 font-semibold">
                            {op.role}
                          </span>
                        )}
                      </span>
                    ))
                  ) : (
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {caseItem.opp || 'غير محدد'}
                    </span>
                  )}
                </div>
              </div>

              <div>
                <span className="text-slate-500 dark:text-slate-400 block mb-0.5 font-medium">المحكمة والدائرة:</span>
                <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5 text-amber-500" />
                  <span>{caseItem.court || 'غير محددة'}</span>
                </span>
              </div>

              <div className="md:col-span-2">
                <span className="text-slate-500 dark:text-slate-400 block mb-0.5 font-medium">موضوع وطلبات الدعوى:</span>
                <p className="font-medium text-slate-800 dark:text-slate-200 bg-white/50 dark:bg-white/[0.02] p-2 rounded-lg border border-slate-200 dark:border-white/5">
                  {caseItem.sub || 'لا يوجد وصف مسجل لموضوع الدعوى'}
                </p>
              </div>

              {!phoneNoPaths && (
              <div>
                <span className="text-slate-500 dark:text-slate-400 block mb-0.5 font-medium">مسار المجلد على الجهاز:</span>
                <div className="flex items-center gap-1.5 font-mono text-[11px]">
                  <button
                    onClick={() => onOpenFolder(caseItem.dir, caseItem.no)}
                    className="truncate text-amber-600 dark:text-amber-300 hover:underline flex items-center gap-1 font-semibold cursor-pointer max-w-[200px]"
                    title={`فتح المجلد: ${caseItem.dir}`}
                  >
                    <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{caseItem.dir || 'غير محدد'}</span>
                  </button>
                  {caseItem.dir && (
                    <button
                      onClick={handleCopyFolder}
                      className="p-1 hover:text-amber-500 rounded border border-slate-200 dark:border-white/10 transition shrink-0 cursor-pointer"
                      title="نسخ مسار المجلد"
                    >
                      {copiedFolder ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3 text-slate-400" />}
                    </button>
                  )}
                </div>
              </div>
              )}

              {(caseItem.next_session_date || caseItem.notes) && (
                <div className="md:col-span-3 grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  {caseItem.next_session_date && (
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block mb-0.5 font-medium">الجلسة القادمة المسجلة:</span>
                      <span className="font-mono font-bold text-amber-600 dark:text-amber-300 tabular-nums">
                        {caseItem.next_session_date}
                      </span>
                    </div>
                  )}
                  {caseItem.notes && (
                    <div className={caseItem.next_session_date ? 'sm:col-span-2' : 'sm:col-span-3'}>
                      <span className="text-slate-500 dark:text-slate-400 block mb-0.5 font-medium">ملاحظات ملف القضية:</span>
                      <p className="text-slate-700 dark:text-slate-200 bg-white/50 dark:bg-white/[0.02] p-2 rounded-lg border border-slate-200 dark:border-white/5 whitespace-pre-wrap">
                        {caseItem.notes}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Integrated Second-Degree Appeal Card & Inline Editor */}
            <div className="pt-3 border-t border-slate-200 dark:border-white/10 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-bold text-indigo-700 dark:text-indigo-300">
                  <Scale className="w-4 h-4 text-indigo-500" />
                  <span>الدرجة الثانية: الطعن بالاستئناف المرتبط بالقضية</span>
                </div>

                {!isEditingAppeal && (
                  <div className="flex items-center gap-1.5">
                    {caseItem.appealNo && (
                      <button
                        type="button"
                        onClick={() => onAddSessionForCase(caseItem, 'appeal')}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>قيد جلسة استئنافية</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setAppealError(null);
                        setIsEditingAppeal(true);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-500/15 hover:bg-indigo-500 text-indigo-700 dark:text-indigo-300 hover:text-white transition border border-indigo-500/30 cursor-pointer whitespace-nowrap"
                    >
                      {caseItem.appealNo ? <Edit3 className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                      <span>{caseItem.appealNo ? 'تعديل بيانات الاستئناف' : 'إضافة رقم استئنافي'}</span>
                    </button>
                  </div>
                )}
              </div>

              {isEditingAppeal ? (
                <form onSubmit={handleSaveAppealInline} className="space-y-3 p-3 rounded-xl bg-indigo-500/[0.06] border border-indigo-500/30 text-xs">
                  {appealError && (
                    <div className="p-2 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-300 font-semibold">
                      {appealError}
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-semibold mb-1">
                        رقم الطعن الاستئنافي *
                      </label>
                      <input
                        type="text"
                        required
                        value={appealNoInput}
                        onChange={(e) => setAppealNoInput(e.target.value)}
                        placeholder="مثال: 4521 لسنة 2026 استئناف"
                        className="w-full liquid-glass-input rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none tabular-nums font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-semibold mb-1">
                        المحكمة الاستئنافية
                      </label>
                      <input
                        type="text"
                        value={appealCourtInput}
                        onChange={(e) => setAppealCourtInput(e.target.value)}
                        placeholder={UI.t29}
                        className="w-full liquid-glass-input rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-semibold mb-1">
                        رقم الدائرة
                      </label>
                      <input
                        type="text"
                        value={appealChamberInput}
                        onChange={(e) => setAppealChamberInput(e.target.value)}
                        placeholder={UI.t28}
                        className="w-full liquid-glass-input rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 dark:text-slate-300 font-semibold mb-1">
                        تاريخ الطعن
                      </label>
                      <input
                        type="date"
                        value={appealDateInput}
                        onChange={(e) => setAppealDateInput(e.target.value)}
                        className="w-full liquid-glass-input rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-slate-100 focus:outline-none font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  {/* Appeal Party Roles (صفة الموكل والخصم في الاستئناف) */}
                  <div className="grid grid-cols-1 sm:grid-cols-11 gap-2.5 items-end pt-1">
                    <div className="sm:col-span-5">
                      <label className="block text-slate-600 dark:text-slate-300 font-semibold mb-1">
                        صفة الموكل في الاستئناف
                      </label>
                      <input
                        type="text"
                        list="appeal-party-roles-list"
                        value={appealClientRoleInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAppealClientRoleInput(val);
                          if (!appealOpponentRoleInput.trim()) {
                            if (val === 'مستأنف') setAppealOpponentRoleInput('مستأنف ضده');
                            else if (val === 'مستأنف ضده') setAppealOpponentRoleInput('مستأنف');
                          }
                        }}
                        placeholder="مستأنف / مستأنف ضده / ..."
                        className="w-full liquid-glass-input rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none font-medium"
                      />
                    </div>

                    <div className="sm:col-span-1 flex justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          const prevClient = appealClientRoleInput;
                          setAppealClientRoleInput(appealOpponentRoleInput || (prevClient === 'مستأنف' ? 'مستأنف ضده' : 'مستأنف'));
                          setAppealOpponentRoleInput(prevClient || (appealOpponentRoleInput === 'مستأنف' ? 'مستأنف ضده' : 'مستأنف'));
                        }}
                        className="p-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500 text-indigo-700 dark:text-indigo-300 hover:text-white border border-indigo-500/30 transition cursor-pointer"
                        title="عكس وتبديل صفة الموكل والخصم"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="sm:col-span-5">
                      <label className="block text-slate-600 dark:text-slate-300 font-semibold mb-1">
                        صفة الخصم في الاستئناف
                      </label>
                      <input
                        type="text"
                        list="appeal-party-roles-list"
                        value={appealOpponentRoleInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAppealOpponentRoleInput(val);
                          if (!appealClientRoleInput.trim()) {
                            if (val === 'مستأنف') setAppealClientRoleInput('مستأنف ضده');
                            else if (val === 'مستأنف ضده') setAppealClientRoleInput('مستأنف');
                          }
                        }}
                        placeholder="مستأنف ضده / مستأنف / ..."
                        className="w-full liquid-glass-input rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none font-medium"
                      />
                    </div>

                    <datalist id="appeal-party-roles-list">
                      {APPEAL_PARTY_ROLES.map((r) => (
                        <option key={r} value={r} />
                      ))}
                    </datalist>
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditingAppeal(false);
                        setAppealError(null);
                        setAppealNoInput(caseItem.appealNo || '');
                        setAppealCourtInput(caseItem.appealCourt || '');
                        setAppealChamberInput(caseItem.appealChamber || '');
                        setAppealDateInput(caseItem.appealDate || '');
                        setAppealClientRoleInput(caseItem.appealClientRole || '');
                        setAppealOpponentRoleInput(caseItem.appealOpponentRole || '');
                      }}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-200 dark:bg-white/10 hover:bg-slate-300 dark:hover:bg-white/15 text-slate-700 dark:text-slate-200 transition cursor-pointer"
                    >
                      إلغاء
                    </button>
                    <button
                      type="submit"
                      className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>حفظ بيانات الاستئناف</span>
                    </button>
                  </div>
                </form>
              ) : caseItem.appealNo || caseItem.appealClientRole || caseItem.appealOpponentRole ? (
                <div className="space-y-2.5 p-3 rounded-xl bg-indigo-500/[0.06] border border-indigo-500/25 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block text-[11px]">رقم الطعن الاستئنافي:</span>
                      <span className="font-extrabold text-indigo-700 dark:text-indigo-300 font-mono tabular-nums">
                        {caseItem.appealNo || 'غير مقيد'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block text-[11px]">المحكمة الاستئنافية:</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {caseItem.appealCourt || 'غير محددة'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block text-[11px]">الدائرة الاستئنافية:</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {caseItem.appealChamber || 'غير محددة'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 dark:text-slate-400 block text-[11px]">تاريخ الطعن بالاستئناف:</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200 font-mono tabular-nums">
                        {caseItem.appealDate || 'غير مسجل'}
                      </span>
                    </div>
                  </div>
                  {(caseItem.appealClientRole || caseItem.appealOpponentRole) && (
                    <div className="pt-2 border-t border-indigo-500/20 flex flex-wrap items-center gap-3">
                      {caseItem.appealClientRole && (
                        <div className="inline-flex items-center gap-1.5">
                          <span className="text-slate-500 dark:text-slate-400 text-[11px]">صفة الموكل في الاستئناف:</span>
                          <span className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-500/30 font-bold text-[11px]">
                            {caseItem.appealClientRole}
                          </span>
                        </div>
                      )}
                      {caseItem.appealOpponentRole && (
                        <div className="inline-flex items-center gap-1.5">
                          <span className="text-slate-500 dark:text-slate-400 text-[11px]">صفة الخصم في الاستئناف:</span>
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/30 font-bold text-[11px]">
                            {caseItem.appealOpponentRole}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  لم يُقيد طعن بالاستئناف لهذه القضية حتى الآن. عند صدور حكم أول درجة والطعن عليه بالاستئناف، أضف رقم الاستئناف لفتح تداول جلسات الدرجة الثانية تحت نفس الملف.
                </p>
              )}
            </div>
          </div>

          {/* SESSIONS CHRONOLOGY & TIMELINE (تبويبان منفصلان لأول درجة والاستئناف) */}
          <div className="space-y-4">
            <div className="flex flex-col gap-3 border-b border-slate-200 dark:border-white/10 pb-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-amber-500" />
                    <span>خط سير الجلسات والقرارات التراكمي ({totalSessionsCount})</span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    متابعة منفصلة ومنظمة لجلسات أول درجة وجلسات الاستئناف (ثاني درجة) ضمن ملف واحد
                  </p>
                </div>

                {/* Add Next Session Button bound to active degree tab */}
                {activeDegreeTab === 'appeal' && !caseItem.appealNo ? (
                  <button
                    type="button"
                    onClick={() => setIsEditingAppeal(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white transition border border-indigo-400/40 shadow-xs cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <Scale className="w-3.5 h-3.5" />
                    <span>+ إضافة رقم الاستئناف أولاً</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onAddSessionForCase(caseItem, activeDegreeTab)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition border shadow-xs cursor-pointer shrink-0 whitespace-nowrap ${
                      activeDegreeTab === 'appeal'
                        ? 'bg-indigo-600 hover:bg-indigo-500 text-white border-indigo-400/40'
                        : 'bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 border-amber-400/40'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>
                      {activeDegreeTab === 'appeal' ? '+ قيد جلسة استئنافية' : '+ قيد جلسة أول درجة'}
                    </span>
                  </button>
                )}
              </div>

              {/* Separate Degree Tabs: First Instance vs Appeal */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-200/70 dark:bg-white/[0.04] border border-slate-200 dark:border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveDegreeTab('first_instance');
                      setSessionFilter('all');
                    }}
                    className={`px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap ${
                      activeDegreeTab === 'first_instance'
                        ? 'bg-amber-500 text-slate-950 shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Briefcase className="w-3.5 h-3.5 shrink-0" />
                    <span>أول درجة</span>
                    <span className="font-mono tabular-nums opacity-90">({firstInstanceSessions.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveDegreeTab('appeal');
                      setSessionFilter('all');
                    }}
                    className={`px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap ${
                      activeDegreeTab === 'appeal'
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Scale className="w-3.5 h-3.5 shrink-0" />
                    <span>الاستئناف (ثاني درجة)</span>
                    <span className="font-mono tabular-nums opacity-90">({appealSessions.length})</span>
                  </button>
                </div>

                {/* Filter & Sort Controls for Active Tab */}
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="flex items-center rounded-xl bg-slate-100 dark:bg-white/[0.04] p-1 border border-slate-200 dark:border-white/10 text-xs">
                    <button
                      type="button"
                      onClick={() => setSessionFilter('all')}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer tabular-nums ${
                        sessionFilter === 'all'
                          ? 'bg-amber-500 text-slate-950 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      الكل ({activeTabSessions.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSessionFilter('upcoming')}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer tabular-nums ${
                        sessionFilter === 'upcoming'
                          ? 'bg-amber-500 text-slate-950 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      القادمة ({activeTabUpcoming.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSessionFilter('archived')}
                      className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer tabular-nums ${
                        sessionFilter === 'archived'
                          ? 'bg-amber-500 text-slate-950 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      المؤرشفة ({activeTabArchived.length})
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSortAscending((prev) => !prev)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-white/[0.04] hover:bg-slate-200 dark:hover:bg-white/[0.08] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/10 transition cursor-pointer"
                    title={sortAscending ? 'الترتيب الحالي: الأقرب قادمة أولاً ثم الجلسات السابقة' : 'الترتيب الحالي: من الأحدث للأقدم'}
                  >
                    <ArrowUpDown className="w-3.5 h-3.5 text-amber-500" />
                    <span>{sortAscending ? 'الأقرب أولاً ثم السابق' : 'من الأحدث للأقدم'}</span>
                  </button>
                </div>
              </div>

              {/* Active Degree Subheader Reference */}
              <div className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 flex-wrap">
                {activeDegreeTab === 'appeal' ? (
                  caseItem.appealNo ? (
                    <>
                      <span className="font-bold text-indigo-700 dark:text-indigo-300">رقم الطعن:</span>
                      <span className="font-mono tabular-nums font-bold text-slate-800 dark:text-slate-200">{caseItem.appealNo}</span>
                      {caseItem.appealCourt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{caseItem.appealCourt}</span>
                        </>
                      )}
                      {caseItem.appealChamber && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{caseItem.appealChamber}</span>
                        </>
                      )}
                      {caseItem.appealDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">تاريخ الطعن: {caseItem.appealDate}</span>
                        </>
                      )}
                      {caseItem.appealClientRole && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-amber-700 dark:text-amber-300">الموكل: {caseItem.appealClientRole}</span>
                        </>
                      )}
                      {caseItem.appealOpponentRole && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-rose-700 dark:text-rose-300">الخصم: {caseItem.appealOpponentRole}</span>
                        </>
                      )}
                    </>
                  ) : (
                    <span>لم يتم ربط رقم استئنافي لهذه الدعوى بعد.</span>
                  )
                ) : (
                  <>
                    <span className="font-bold text-amber-700 dark:text-amber-300">رقم الدعوى الأساسية:</span>
                    <span className="font-mono tabular-nums font-bold text-slate-800 dark:text-slate-200">{caseItem.no}</span>
                    {caseItem.court && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{caseItem.court}</span>
                      </>
                    )}
                    {caseItem.chamber && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{caseItem.chamber}</span>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Timeline View List */}
            {activeDegreeTab === 'appeal' && !caseItem.appealNo && displayedSessions.length === 0 ? (
              <div className="p-8 text-center rounded-xl bg-indigo-500/[0.04] border border-dashed border-indigo-400/40 space-y-3">
                <Scale className="w-10 h-10 mx-auto text-indigo-500/50" />
                <div>
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    لا يوجد رقم استئنافي مربوط بهذه القضية حتى الآن
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    أضف رقم الطعن بالاستئناف ومحكمته ودائرته وتاريخ الطعن لبدء فتح وتداول جلسات الدرجة الثانية
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsEditingAppeal(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white transition cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة رقم الاستئناف الآن</span>
                </button>
              </div>
            ) : displayedSessions.length === 0 ? (
              <div className="p-8 text-center rounded-xl bg-slate-100/60 dark:bg-white/[0.02] border border-dashed border-slate-300 dark:border-white/10 space-y-3">
                <Calendar className="w-10 h-10 mx-auto text-amber-500/40" />
                <div>
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {sessionFilter === 'archived'
                      ? `لا توجد جلسات منتهية ومؤرشفة في ${activeDegreeTab === 'appeal' ? 'الاستئناف' : 'أول درجة'} حتى الآن.`
                      : sessionFilter === 'upcoming'
                      ? `لا توجد جلسات قادمة محددة في ${activeDegreeTab === 'appeal' ? 'الاستئناف' : 'أول درجة'}.`
                      : activeDegreeTab === 'appeal'
                      ? `لم يتم قيد أي جلسات استئنافية تحت رقم (${caseItem.appealNo}) حتى الآن.`
                      : 'لم يتم قيد أي جلسات أول درجة لهذه القضية بعد في رول الجلسات.'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {activeDegreeTab === 'appeal'
                      ? 'يمكنك قيد أول جلسة استئنافية ومتابعة التأجيلات والقرارات تحت رقم الطعن الاستئنافي'
                      : 'يمكنك قيد الجلسة الافتتاحية أو القرارات المتتابعة لتتبع خط السير الزمني الكامل للقضية'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onAddSessionForCase(caseItem, activeDegreeTab)}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                    activeDegreeTab === 'appeal'
                      ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                      : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                  }`}
                >
                  <Plus className="w-4 h-4" />
                  <span>
                    {activeDegreeTab === 'appeal'
                      ? 'قيد جلسة استئنافية جديدة بالرول'
                      : 'قيد جلسة أول درجة بالرول'}
                  </span>
                </button>
              </div>
            ) : (
              <div className="relative pr-6 space-y-4 before:content-[''] before:absolute before:top-2 before:bottom-2 before:right-2.5 before:w-0.5 before:bg-gradient-to-b before:from-amber-500 before:via-amber-400/60 before:to-slate-400/20">
                {displayedSessions.map((session, index) => {
                  const isEnded = isSessionEndedOrArchived(session, todayStr);
                  const dayName = getArabicDayName(session.date);
                  const timing = getSessionRelativeTime(session.date, todayStr);
                  const sessionDegree = getSessionLitigationDegree(session, caseItem);

                  return (
                    <div 
                      key={session.id}
                      className={`relative group rounded-xl p-4 transition-all border ${
                        timing.isToday
                          ? 'bg-amber-500/10 border-amber-500 shadow-[0_0_15px_var(--accent-glow)] ring-1 ring-amber-500/30'
                          : isEnded
                          ? 'bg-slate-100/90 dark:bg-slate-900/60 border-slate-200 dark:border-white/10 hover:border-slate-300 dark:hover:border-white/20'
                          : 'bg-white dark:bg-white/[0.04] border-sky-500/30 hover:border-sky-500/50 shadow-xs'
                      }`}
                    >
                      {/* Timeline Node Bullet */}
                      <div 
                        className={`absolute -right-[27px] top-4 w-5 h-5 rounded-full flex items-center justify-center border-2 transition-all ${
                          timing.isToday
                            ? 'bg-amber-500 border-white text-slate-950 ring-4 ring-amber-500/20 animate-pulse'
                            : isEnded
                            ? 'bg-emerald-600 border-slate-100 dark:border-slate-900 text-white'
                            : sessionDegree === 'appeal'
                            ? 'bg-indigo-600 border-slate-100 dark:border-slate-900 text-white'
                            : 'bg-sky-500 border-slate-100 dark:border-slate-900 text-white'
                        }`}
                      >
                        {isEnded ? (
                          <Check className="w-3 h-3 stroke-[3]" />
                        ) : timing.isToday ? (
                          <span className="w-2 h-2 rounded-full bg-slate-950" />
                        ) : (
                          <Clock className="w-3 h-3 stroke-[2.5]" />
                        )}
                      </div>

                      {/* Session Header Bar */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/60 dark:border-white/10 pb-2.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-amber-700 dark:text-amber-400 bg-amber-500/15 px-2 py-0.5 rounded-md font-mono tabular-nums">
                            جلسة رقم {sortAscending ? index + 1 : activeTabSessions.length - index}
                          </span>

                          <span className="text-sm font-extrabold text-slate-900 dark:text-slate-100 tabular-nums">
                            {session.date}
                          </span>

                          {dayName && (
                            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                              ({dayName})
                            </span>
                          )}

                          <span className="text-[11px] font-mono tabular-nums font-bold text-slate-600 dark:text-slate-300">
                            · {sessionDegree === 'appeal' ? 'استئناف' : 'أول درجة'}: {session.no}
                          </span>

                          {/* Relative Timing Badge */}
                          <span 
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              timing.isToday
                                ? 'bg-amber-500 text-slate-950 border-amber-400'
                                : timing.isTomorrow
                                ? 'bg-sky-500/20 text-sky-700 dark:text-sky-300 border-sky-500/30'
                                : isEnded
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                : 'bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-white/10'
                            }`}
                          >
                            {timing.label}
                          </span>

                          {/* Automatic Archive Tag */}
                          {isEnded && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 dark:bg-white/[0.08] text-slate-600 dark:text-slate-300 border border-slate-300 dark:border-white/10 flex items-center gap-1">
                              <Archive className="w-2.5 h-2.5" />
                              <span>مؤرشفة تلقائياً</span>
                            </span>
                          )}
                        </div>

                        {/* Quick actions for this session */}
                        <div className="flex items-center gap-1.5 shrink-0 opacity-80 group-hover:opacity-100 transition-opacity">
                          {onEditSession && (
                            <button
                              onClick={() => onEditSession(session)}
                              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-slate-200 dark:hover:bg-white/10 transition cursor-pointer"
                              title="تعديل قرار أو بيانات الجلسة"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {onDeleteSession && (
                            <button
                              onClick={() => {
                                if (window.confirm(`هل أنت متأكد من حذف جلسة يوم ${session.date} من رول القضية؟`)) {
                                  onDeleteSession(session.id);
                                  onNotify?.('🗑️ تم حذف الجلسة من رول القضية');
                                }
                              }}
                              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                              title="حذف هذه الجلسة"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Session Body: Court and Decision / Action */}
                      <div className="pt-2.5 space-y-2">
                        <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 flex-wrap gap-2">
                          <span className="flex items-center gap-1 font-medium">
                            <Building2 className="w-3.5 h-3.5 text-amber-500/80" />
                            <span>
                              المحكمة: {session.court || (sessionDegree === 'appeal' ? caseItem.appealCourt : caseItem.court) || 'غير محددة'}
                              {session.chamber ? ` — ${session.chamber}` : ''}
                            </span>
                          </span>
                          {session.status && (
                            <span className="text-[11px] font-semibold text-slate-500">
                              الحالة: {session.status}
                            </span>
                          )}
                        </div>

                        {/* The Decision or Action Text */}
                        <div className="p-3 rounded-lg bg-white dark:bg-black/20 border border-slate-200/80 dark:border-white/5 space-y-1">
                          <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 block">
                            {isEnded ? 'القرار / الحكم الصادر بالجلسة:' : 'المطلوب إجراؤه أو تقديمه في الجلسة:'}
                          </span>
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
                            {session.action || 'لا يوجد قرار أو إجراء مدون'}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Linked Notes Section */}
          {/* مصروفات القضية: نفس السجل اللي في المالية، مربوط بالقضية — بيتحسب مرة
              واحدة في الإجمالي، وبيبان هنا وفي قسم المصروفات الميدانية مع بعض. */}
          {(() => {
            const caseTransactions = (financeTransactions || []).filter(
              (t: any) => t && !t.isDeleted && !t.is_deleted && String(t.caseId || '') === String(caseItem.id)
            );
            if (caseTransactions.length === 0) return null;
            const caseTotals = computeFinanceTotals(caseTransactions);
            const caseIncome = caseTotals.income;
            const caseExpense = caseTotals.expense;
            return (
              <div className="p-4 rounded-xl bg-slate-100/80 dark:bg-slate-900/50 border border-slate-200 dark:border-white/10 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-2">
                  <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <span>مصروفات القضية ({caseTransactions.length})</span>
                  </h4>
                  <span className="text-[11px] font-mono font-bold tabular-nums text-slate-600 dark:text-slate-300">
                    مصروف {formatNumber(caseExpense)} · مقبوض {formatNumber(caseIncome)}
                  </span>
                </div>
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {caseTransactions.map((t: any) => (
                    <div key={t.id} className="flex items-center justify-between gap-2 p-2 rounded-lg bg-white/[0.04] border border-slate-200/60 dark:border-white/10">
                      <div className="min-w-0">
                        <p className="text-[11.5px] font-bold text-slate-800 dark:text-slate-100 truncate">
                          {t.description || t.category || (t.type === 'income' ? 'مقبوض' : 'مصروف')}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {String(t.created_by || t.device_name || '')}
                          {String(t.scope || '') === 'field' ? ' · مصروف ميداني' : ''}
                          {t.date ? ` · ${t.date}` : ''}
                        </p>
                      </div>
                      <span className={`font-mono font-bold tabular-nums text-xs shrink-0 ${t.type === 'income' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        {t.type === 'income' ? '+' : '-'}{formatNumber(Number(t.amount || 0))}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {linkedNotes.length > 0 && (
            <div className="p-4 rounded-xl bg-slate-100/80 dark:bg-slate-900/50 border border-slate-200 dark:border-white/10 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-2">
                <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <StickyNote className="w-4 h-4 text-amber-500" />
                  <span>الملاحظات ومذكرات الدفاع المرتبطة بالقضية ({linkedNotes.length})</span>
                </h4>
                {onOpenAddNote && (
                  <button
                    onClick={() => onOpenAddNote(caseItem)}
                    className="text-xs text-amber-600 dark:text-amber-400 hover:underline font-bold cursor-pointer"
                  >
                    + إضافة مذكرة
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {linkedNotes.map((nt) => (
                  <div 
                    key={nt.id}
                    className="p-2.5 rounded-lg bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 dark:text-slate-100">{nt.title}</span>
                      <span className="text-[10px] text-slate-400">{nt.category || 'ملاحظة'}</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">
                      {nt.content}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Linked Audio Notes Section */}
          {linkedAudioNotes.length > 0 && (
            <div className="p-4 rounded-xl bg-slate-100/80 dark:bg-slate-900/50 border border-slate-200 dark:border-white/10 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-2">
                <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Mic className="w-4 h-4 text-rose-500" />
                  <span>التسجيلات والملاحظات الصوتية الميدانية ({linkedAudioNotes.length})</span>
                </h4>
              </div>

              <div className="grid grid-cols-1 gap-2.5 text-xs">
                {linkedAudioNotes.map((audio) => {
                  const audioSrc =
                    resolvedAudioUrls[audio.id] ||
                    (audio.compressed_base64
                      ? `data:${audio.mime_type || 'audio/mp4'};base64,${audio.compressed_base64}`
                      : isSafeMediaUrl(audio.file_url)
                      ? audio.file_url
                      : '');

                  return (
                    <div
                      key={audio.id}
                      className="p-3 rounded-xl bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                            {audio.title}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/25 text-[10px] font-bold">
                            {audio.noteType || audio.note_type || 'تسجيل صوتي'}
                          </span>
                          <span className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {formatAudioDuration(audio.durationSeconds ?? audio.duration_seconds)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] text-slate-400">
                            {audio.created_by || audio.device_name || (audio.device_type === 'mobile' ? 'هاتف أندرويد' : 'المكتب')}
                          </span>
                          {onDeleteAudioNote && (
                            <button
                              type="button"
                              onClick={() => onDeleteAudioNote(audio.id)}
                              className="p-1 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer transition"
                              title="حذف التسجيل الصوتي"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {audioSrc ? (
                        <audio controls preload="metadata" src={audioSrc} className="w-full h-8" />
                      ) : (
                        <p className="text-[11px] text-amber-600 dark:text-amber-300">
                          التسجيل الصوتي محفوظ على المسار المحلي: {audio.filePath || audio.file_path || 'بانتظار إكمال المزامنة الثنائية'}
                        </p>
                      )}
                      {audio.notes && (
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">{audio.notes}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Linked Documents & Scans Section */}
          {linkedDocuments.length > 0 && (
            <div className="p-4 rounded-xl bg-slate-100/80 dark:bg-slate-900/50 border border-slate-200 dark:border-white/10 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-2">
                <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-sky-500" />
                  <span>المستندات والأوراق المؤرشفة للقضية ({linkedDocuments.length})</span>
                </h4>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {linkedDocuments.map((doc) => {
                  const previewUrl = doc.compressed_base64
                    ? `data:${doc.mime_type || 'application/pdf'};base64,${doc.compressed_base64}`
                    : isSafeMediaUrl(doc.file_url)
                    ? doc.file_url
                    : '';
                  return (
                    <div
                      key={doc.id}
                      className="p-2.5 rounded-lg bg-white dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-slate-100 truncate" title={doc.title}>
                          {doc.title}
                        </div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {doc.device_type === 'mobile' ? '📱 من الهاتف' : '🖥️ من المكتب'}
                          {doc.doc_type ? ` · ${doc.doc_type}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {previewUrl && (
                          <a
                            href={previewUrl}
                            target="_blank"
                            rel="noreferrer"
                            download={doc.file_name || `${doc.title}.pdf`}
                            className="p-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500 text-amber-700 dark:text-amber-300 hover:text-slate-950 transition"
                            title="تنزيل / معاينة المستند"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </a>
                        )}
                        {onDeleteDocument && (
                          <button
                            type="button"
                            onClick={() => onDeleteDocument(doc.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer transition"
                            title="حذف المستند"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer Bar */}
        <div className="p-3 sm:p-4 bg-slate-100 dark:bg-slate-900/90 border-t border-slate-200 dark:border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>رقم التسجيل الداخلي: #{caseItem.id.slice(-6)}</span>
            <span>•</span>
            <span>مسجل بواسطة: {caseItem.created_by || 'المكتب'}</span>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              onClick={() => handleClientClick()}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-200 dark:bg-white/[0.08] hover:bg-slate-300 dark:hover:bg-white/15 text-slate-800 dark:text-slate-200 transition cursor-pointer flex items-center gap-1"
            >
              <User className="w-3.5 h-3.5" />
              <span>ملف الموكل الشامل</span>
            </button>

            <button
              onClick={() => onOpenFolder(caseItem.dir, caseItem.no)}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-500/15 hover:bg-amber-500 text-amber-700 dark:text-amber-300 hover:text-slate-950 transition border border-amber-500/30 cursor-pointer flex items-center gap-1"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>فتح المجلد</span>
            </button>

            <button
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl text-xs font-bold bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 dark:hover:bg-slate-600 text-white transition cursor-pointer"
            >
              إغلاق
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
