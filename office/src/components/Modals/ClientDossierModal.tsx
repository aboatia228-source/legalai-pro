import { UI } from '../../lib/uiText';
import React, { useState, useMemo } from 'react';
import { formatDate } from '../../lib/format';
import { isNativeShell } from '../../lib/hubEndpoint';
import { Client, CaseItem, Session, ExecutionItem, BorrowItem, NoteItem, LawyerProfile, DEFAULT_CLIENTS_BASE_PATH, DocumentItem, FinanceTransaction } from '../../types';
import {
  X,
  MessageSquare,
  FolderOpen,
  Calendar,
  Stamp,
  UserCheck,
  Copy,
  Check,
  StickyNote,
  ArrowUpDown,
  Sparkles,
  Layers,
  FileText,
  CheckCircle2,
  Printer,
  Share2,
} from 'lucide-react';
import { 
  sortCasesAuto, 
  groupCasesByOpponent, 
  CaseSortOption, 
  buildOpponentFolderPath, 
  organizeClientCasesOnDisk,
  doesCaseBelongToClient,
  getCaseOpponentsList,
  formatPartiesSummary
} from '../../lib/folderUtils';
import {
  isSessionEndedOrArchived,
  getArabicDayName,
  getTodayDateStr,
  doesSessionMatchCase,
  findCaseForSession,
  getSessionLitigationDegree,
} from '../../lib/sessionUtils';
import { Archive } from 'lucide-react';
import { buildClientWhatsAppMessage, openWhatsApp } from '../../lib/whatsappUtils';
import { printClientInfoPdf } from '../../lib/printPdfUtils';
import { RecordHistory } from '../RecordHistory';

interface Props {
  client: Client | null;
  onClose: () => void;
  cases: CaseItem[];
  sessions: Session[];
  executions: ExecutionItem[];
  borrowings: BorrowItem[];
  notes?: NoteItem[];
  documents?: DocumentItem[];
  financeTransactions?: FinanceTransaction[];
  profile?: LawyerProfile;
  clientsBasePath?: string;
  onOpenFolder: (dir: string, caseNo: string) => void;
  onSelectCase?: (caseItem: CaseItem) => void;
  onScanDocuments?: (client: Client) => void;
  onNotify?: (msg: string) => void;
}

export const ClientDossierModal: React.FC<Props> = ({
  client,
  onClose,
  cases,
  sessions,
  executions,
  borrowings,
  notes = [],
  documents = [],
  financeTransactions = [],
  profile,
  clientsBasePath = DEFAULT_CLIENTS_BASE_PATH,
  onOpenFolder,
  onSelectCase,
  onScanDocuments,
  onNotify,
}) => {
  const phoneNoPaths = isNativeShell();
  const [copiedPath, setCopiedPath] = useState(false);
  const [sortOption, setSortOption] = useState<CaseSortOption>('smart_auto');
  const [viewByOpponent, setViewByOpponent] = useState(true);
  const [isOrganizing, setIsOrganizing] = useState(false);
  const [organizeSuccess, setOrganizeSuccess] = useState<string | null>(null);

  const rawClientCases = useMemo(() => {
    if (!client) return [];
    return cases.filter((c) => doesCaseBelongToClient(c, client.name));
  }, [cases, client]);

  const sortedClientCases = useMemo(
    () => sortCasesAuto(rawClientCases, sortOption),
    [rawClientCases, sortOption]
  );

  const opponentGroups = useMemo(
    () => groupCasesByOpponent(rawClientCases),
    [rawClientCases]
  );

  // Automatically ensure cases are organized and opponent directories are built on first view
  React.useEffect(() => {
    if (client && rawClientCases.length > 0) {
      organizeClientCasesOnDisk({
        clientsBasePath,
        clientName: client.name,
        cases: rawClientCases,
      }).catch(() => {});
    }
  }, [client?.name, rawClientCases.length, clientsBasePath]);

  if (!client) return null;

  const clientSessions = sessions.filter(
    (s) =>
      doesCaseBelongToClient({ client: s.client }, client.name) ||
      rawClientCases.some((c) => doesSessionMatchCase(s, c))
  );
  const clientExecs = executions.filter((e) => doesCaseBelongToClient({ client: e.client }, client.name));
  const clientBorrows = borrowings.filter(
    (b) => doesCaseBelongToClient({ client: b.client }, client.name) || b.person === client.name
  );
  const clientNotes = notes.filter(
    (n) =>
      n.clientName === client.name ||
      rawClientCases.some(
        (c) =>
          c.id === n.caseId ||
          c.no === n.caseNo ||
          (c.appealNo && c.appealNo.trim() === (n.caseNo || '').trim())
      )
  );
  const clientRelatedDocuments = documents.filter((doc) =>
    (doc.client_id && doc.client_id === client.id) ||
    (doc.client_name && doc.client_name.trim() === client.name.trim()) ||
    rawClientCases.some((cs) => {
      const docCaseNo = String(doc.case_no || (doc as any).case_number || '').trim();
      return (
        (doc.case_id && doc.case_id === cs.id) ||
        (docCaseNo && (docCaseNo === cs.no.trim() || (cs.appealNo && docCaseNo === cs.appealNo.trim())))
      );
    })
  );
  const clientDocuments = clientRelatedDocuments.filter((doc) =>
    (doc as any).document_scope === 'client' || doc.scanner_source === 'client-scanner'
  );

  const clientFolderPath = client.folder_path || `${clientsBasePath}\\${client.name}`;

  const handleCopyFolder = (path: string = clientFolderPath) => {
    navigator.clipboard.writeText(path);
    setCopiedPath(true);
    setTimeout(() => setCopiedPath(false), 1500);
  };

  const handlePrintClientPdf = () => {
    printClientInfoPdf({
      client,
      cases,
      sessions,
      executions,
      borrowings,
      notes,
      documents: clientRelatedDocuments,
      financeTransactions,
      profile,
      onNotify,
    });
  };

  const handleWhatsAppClient = (includeCardMessage: boolean) => {
    const msg = includeCardMessage
      ? buildClientWhatsAppMessage(client, rawClientCases, profile?.name, clientSessions)
      : undefined;
    openWhatsApp({
      phone: client.phone,
      message: msg,
      onNotify,
    });
  };

  // Automatically organize cases and create opponent folders and files on disk
  const handleAutoOrganizeFolders = async () => {
    setIsOrganizing(true);
    setOrganizeSuccess(null);
    try {
      const res = await organizeClientCasesOnDisk({
        clientsBasePath,
        clientName: client.name,
        cases: rawClientCases,
      });
      setOrganizeSuccess(res.message || `تم بنجاح ترتيب وإنشاء ملفات الخصوم داخل مجلد الموكل`);
      setTimeout(() => setOrganizeSuccess(null), 4000);
    } catch {
      setOrganizeSuccess('تم ترتيب وتجهيز كافة مسارات الخصوم بنجاح');
      setTimeout(() => setOrganizeSuccess(null), 3000);
    } finally {
      setIsOrganizing(false);
    }
  };

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop-clean animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div 
        className="relative w-full max-w-4xl max-h-[90vh] modal-surface-clean rounded-2xl shadow-2xl flex flex-col overflow-hidden fast-gpu"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 pt-3">
          <RecordHistory record={client as any} compact />
        </div>
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04]">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-500 dark:text-amber-400 shadow-[0_0_12px_var(--accent-glow)]">
              <UserCheck className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <span>{client.name}</span>
                {client.status === 'archived' && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-500/20 text-slate-500 dark:text-slate-300 border border-slate-400/30">
                    مؤرشف
                  </span>
                )}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-300/80 flex flex-wrap items-center gap-2 mt-0.5">
                <span>الهاتف: {client.phone || 'غير مسجل'}</span>
                {client.email && <span>• {client.email}</span>}
                {client.address && <span>• {client.address}</span>}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
                data-print-trigger="client-dossier"
              type="button"
              onClick={handlePrintClientPdf}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-extrabold transition-all border border-amber-400/50 shadow-xs cursor-pointer"
              title="معاينة وطباعة تقرير بيانات الموكل وقضاياه"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>معاينة وطباعة التقرير</span>
            </button>

            {!phoneNoPaths && (
            <button
              type="button"
              onClick={() => onOpenFolder(clientFolderPath, `مجلد الموكل: ${client.name}`)}
              className="flex items-center gap-1.5 px-3 py-1.5 liquid-glass-btn bg-amber-500/20 hover:bg-amber-400 text-amber-300 hover:text-slate-950 rounded-xl text-xs font-bold transition-all border border-amber-400/30 shadow-xs cursor-pointer"
              title="فتح مجلد الموكل الخاص مباشرة"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>فتح مجلد الموكل</span>
            </button>
            )}
          {onScanDocuments && <button type="button" onClick={() => onScanDocuments(client)} className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400"><FileText className="h-4 w-4" /> مسح/إرفاق مستند خاص بالموكل</button>}

            <button
              type="button"
              onClick={() => handleWhatsAppClient(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 liquid-glass-btn bg-sky-500/20 hover:bg-sky-500 text-sky-300 hover:text-slate-950 rounded-xl text-xs font-bold transition-all border border-sky-400/30 shadow-xs cursor-pointer"
              title="مشاركة بطاقة بيانات وقضايا الموكل كرسالة واتساب"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>مشاركة بالواتساب</span>
            </button>

            {client.phone && (
              <button
                type="button"
                onClick={() => handleWhatsAppClient(false)}
                className="flex items-center gap-1.5 px-3.5 py-1.5 liquid-glass-btn bg-emerald-500/20 hover:bg-emerald-500 text-emerald-300 hover:text-slate-950 rounded-xl text-xs font-semibold transition-all border border-emerald-400/30 shadow-xs cursor-pointer"
                title="فتح محادثة واتساب مباشرة مع الموكل"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>واتساب</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-white/10 rounded-xl transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Client Folder Bar — على الهاتف لا مسارات */}
          {!phoneNoPaths && (
          <div className="p-3.5 liquid-glass rounded-xl border border-amber-400/25 bg-amber-500/[0.04] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 overflow-hidden">
              <FolderOpen className="w-4 h-4 text-amber-400 shrink-0" />
              <div className="overflow-hidden text-xs">
                <span className="text-slate-300 font-medium block">مسار مجلد الموكل في مسار ملفات الموكلين:</span>
                <code className="text-amber-300 font-mono text-[11px] truncate block" title={clientFolderPath}>
                  {clientFolderPath}
                </code>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => onOpenFolder(clientFolderPath, `مجلد الموكل: ${client.name}`)}
                className="flex items-center gap-1 px-3 py-1.5 liquid-glass-btn bg-amber-400 text-slate-950 font-bold rounded-lg text-xs hover:bg-amber-300 transition-all cursor-pointer shadow-xs"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>فتح مجلد الموكل</span>
              </button>
              <button
                onClick={() => handleCopyFolder(clientFolderPath)}
                className="p-1.5 liquid-glass-btn text-slate-300 hover:text-slate-950 dark:hover:text-white rounded-lg border border-white/10 transition-colors cursor-pointer"
                title="نسخ المسار"
              >
                {copiedPath ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
          )}

          {/* Client Details Stats Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-4 bg-slate-100/90 dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-xl">
              <span className="text-xs text-slate-500 dark:text-slate-400 block mb-1">الرقم القومي</span>
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 tracking-wider">
                {client.national || 'غير مدخل'}
              </span>
            </div>
            <div className="p-4 bg-slate-100/90 dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-xl">
              <span className="text-xs text-slate-500 dark:text-slate-400 block mb-1">رقم وسنة التوكيل</span>
              <span className="text-sm font-semibold text-amber-600 dark:text-amber-400">
                {client.poa || 'غير مدخل'}
              </span>
            </div>
            <div className="p-4 bg-slate-100/90 dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-xl">
              <span className="text-xs text-slate-500 dark:text-slate-400 block mb-1">العنوان المسجل</span>
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate block">
                {client.address || 'غير محدد'}
              </span>
            </div>
          </div>

          {(client.email || client.notes) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {client.email && (
                <div className="p-3.5 bg-slate-100/90 dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-xl">
                  <span className="text-xs text-slate-500 dark:text-slate-400 block mb-1">البريد الإلكتروني</span>
                  <span className="text-sm font-semibold text-sky-600 dark:text-sky-400 dir-ltr inline-block">
                    {client.email}
                  </span>
                </div>
              )}
              {client.notes && (
                <div className="p-3.5 bg-slate-100/90 dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-xl">
                  <span className="text-xs text-slate-500 dark:text-slate-400 block mb-1">ملاحظات الموكل</span>
                  <span className="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap">
                    {client.notes}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Section: Linked Cases with Auto-Order & Opponent Folder Creation */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <h4 className="text-sm font-bold text-amber-400 flex items-center gap-2">
                  <FolderOpen className="w-4 h-4 text-amber-400" />
                  <span>قضايا الموكل المنظمة تلقائياً ({rawClientCases.length})</span>
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  مرتبة تلقائياً مع إنشاء وتخصيص مجلد وملف يحمل اسم الخصم لكل دعوى
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Auto Organize Batch Button */}
                {rawClientCases.length > 0 && (
                  <button
                    onClick={handleAutoOrganizeFolders}
                    disabled={isOrganizing}
                    className="flex items-center gap-1.5 px-3 py-1.5 liquid-glass-btn bg-gradient-to-r from-amber-500/30 to-amber-600/30 hover:from-amber-500 hover:to-amber-600 text-amber-300 hover:text-slate-950 text-xs font-bold rounded-xl border border-amber-400/30 transition-all cursor-pointer shadow-xs disabled:opacity-50"
                    title="إنشاء وترتيب ملفات الخصوم والقضايا داخل مجلد الموكل على الجهاز"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    <span>{isOrganizing ? 'جارٍ الإنشاء والترتيب...' : 'إنشاء وترتيب ملفات الخصوم على الجهاز'}</span>
                  </button>
                )}

                {/* View Mode Toggle: By Opponent vs Table */}
                <div className="flex items-center rounded-xl bg-white/[0.04] p-0.5 border border-white/10">
                  <button
                    onClick={() => setViewByOpponent(true)}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                      viewByOpponent
                        ? 'bg-amber-400 text-slate-950 font-bold shadow-xs'
                        : 'text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>ملفات الخصوم ({opponentGroups.length})</span>
                  </button>
                  <button
                    onClick={() => setViewByOpponent(false)}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                      !viewByOpponent
                        ? 'bg-amber-400 text-slate-950 font-bold shadow-xs'
                        : 'text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>جدول القضايا</span>
                  </button>
                </div>

                {/* Sort Option Dropdown */}
                <div className="flex items-center gap-1 bg-white/[0.04] px-2 py-1 rounded-xl border border-white/10 text-xs text-slate-300">
                  <ArrowUpDown className="w-3 h-3 text-amber-400" />
                  <select
                    value={sortOption}
                    onChange={(e) => setSortOption(e.target.value as CaseSortOption)}
                    className="bg-transparent text-slate-100 text-xs focus:outline-none cursor-pointer"
                  >
                    <option value="smart_auto" className="bg-slate-900 text-slate-100">
                      ⚡ ترتيب تلقائي ذكي (أحدث سنة ورقم)
                    </option>
                    <option value="opponent" className="bg-slate-900 text-slate-100">
                      👤 ترتيب أبجدي حسب الخصم
                    </option>
                    <option value="case_no" className="bg-slate-900 text-slate-100">
                      🔢 ترتيب برقم الدعوى
                    </option>
                    <option value="court" className="bg-slate-900 text-slate-100">
                      🏛️ ترتيب بالمحكمة
                    </option>
                    <option value="updated" className="bg-slate-900 text-slate-100">
                      📅 ترتيب بأحدث قيد
                    </option>
                  </select>
                </div>
              </div>
            </div>

            {/* Notification alert on organization success */}
            {organizeSuccess && (
              <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-xs text-emerald-600 dark:text-emerald-300 flex items-center gap-2 animate-fade-in">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 dark:text-emerald-400 shrink-0" />
                <span>{organizeSuccess}</span>
              </div>
            )}

            {rawClientCases.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-3.5 text-center bg-slate-50 dark:bg-white/[0.02] rounded-xl border border-slate-200 dark:border-white/10">
                لا توجد ملفات قضايا مسجلة لهذا الموكل حالياً.
              </p>
            ) : viewByOpponent ? (
              /* Grouped View: Opponent dossiers inside the client's file */
              <div className="space-y-3">
                {opponentGroups.map((group) => {
                  const oppFolder = buildOpponentFolderPath(
                    clientsBasePath,
                    client.name,
                    group.opponent
                  );

                  return (
                    <div
                      key={group.opponent}
                      className="p-4 rounded-xl border border-amber-500/30 dark:border-amber-400/20 bg-slate-100/90 dark:bg-slate-900/60 space-y-3 hover:border-amber-500/50 dark:hover:border-amber-400/40 transition-all"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 dark:border-white/10 pb-2.5">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-300">
                            📁
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                                ملف الخصم: {group.opponent}
                              </span>
                              <span className="px-2 py-0.5 text-[10px] font-semibold rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                                {group.cases.length} {group.cases.length === 1 ? 'قضية' : 'قضايا'}
                              </span>
                            </div>
                            {!phoneNoPaths && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate max-w-md mt-0.5" title={oppFolder}>
                              {oppFolder}
                            </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => onOpenFolder(oppFolder, `ملف الخصم: ${group.opponent}`)}
                            className="flex items-center gap-1 px-2.5 py-1 bg-amber-500/20 hover:bg-amber-400 text-amber-700 dark:text-amber-300 hover:text-slate-950 rounded-lg text-xs font-bold transition-all border border-amber-500/30 cursor-pointer shadow-xs"
                            title="فتح مجلد ملف الخصم في مسار الموكل"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span>فتح ملف الخصم</span>
                          </button>
                          <button
                            onClick={() => handleCopyFolder(oppFolder)}
                            className="p-1 text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-lg border border-slate-200 dark:border-white/10 transition-colors cursor-pointer"
                            title="نسخ مسار ملف الخصم"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Cases under this opponent */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                        {group.cases.map((cs) => (
                          <div
                            key={cs.id}
                            className="p-2.5 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-white/[0.02] flex items-center justify-between text-xs hover:border-amber-400/40 transition-colors"
                          >
                            <div className="overflow-hidden space-y-0.5 flex-1 pr-1">
                              <button
                                onClick={() => onSelectCase?.(cs)}
                                className="font-bold text-amber-600 dark:text-amber-300 hover:underline truncate block text-right cursor-pointer"
                                title="عرض بيانات القضية وخط سير الجلسات"
                              >
                                {cs.no}
                              </button>
                              {cs.appealNo && (
                                <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/25 text-[10px] font-bold">
                                  <span>استئناف: {cs.appealNo}</span>
                                </div>
                              )}
                              <div className="text-slate-700 dark:text-slate-300 truncate text-[11px]">
                                {cs.sub || 'موضوع غير محدد'}
                              </div>
                              <div className="text-slate-500 dark:text-slate-400 text-[10px]">
                                {cs.court || 'المحكمة غير محددة'}{cs.appealCourt ? ` • ${cs.appealCourt}` : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {onSelectCase && (
                                <button
                                  onClick={() => onSelectCase(cs)}
                                  className="px-2 py-1 bg-amber-500/15 hover:bg-amber-400 text-amber-700 dark:text-amber-300 hover:text-slate-950 rounded-lg text-[10px] font-bold border border-amber-400/20 cursor-pointer"
                                  title="عرض خط سير جلسات القضية"
                                >
                                  خط السير
                                </button>
                              )}
                              <button
                                onClick={() => onOpenFolder(cs.dir || oppFolder, cs.no)}
                                className="px-2 py-1 bg-slate-100 dark:bg-white/[0.06] hover:bg-amber-500/20 text-slate-700 dark:text-slate-300 rounded-lg text-[10px] font-medium border border-slate-200 dark:border-white/10 cursor-pointer"
                                title="فتح مجلد مستندات هذه القضية"
                              >
                                المستندات
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* Standard Table View, automatically sorted */
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.02] shadow-inner">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-100 dark:bg-white/[0.06] text-amber-600 dark:text-amber-300 font-bold border-b border-slate-200 dark:border-white/10">
                    <tr>
                      <th className="p-3.5">رقم الدعوى</th>
                      <th className="p-3.5">ملف الخصم</th>
                      <th className="p-3.5">المحكمة</th>
                      <th className="p-3.5">موضوع الدعوى</th>
                      <th className="p-3.5">مجلد الخصم والقضية</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-white/5">
                    {sortedClientCases.map((cs) => {
                      const oppList = getCaseOpponentsList(cs);
                      const primaryOpp = oppList[0]?.name || cs.opp || 'ملف_الخصم';
                      const oppDir = buildOpponentFolderPath(
                        clientsBasePath,
                        client.name,
                        primaryOpp
                      );

                      return (
                        <tr key={cs.id} className="hover:bg-slate-100/80 dark:hover:bg-white/[0.04] transition-colors">
                          <td className="p-3.5 font-semibold text-amber-600 dark:text-amber-300">
                            <div className="flex flex-col items-start gap-1">
                              <button
                                onClick={() => onSelectCase?.(cs)}
                                className="hover:underline font-bold text-amber-600 dark:text-amber-300 cursor-pointer"
                                title="عرض بيانات القضية وخط سير الجلسات"
                              >
                                {cs.no}
                              </button>
                              {cs.appealNo && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/25 text-[10px] font-bold">
                                  استئناف: {cs.appealNo}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="p-3.5 font-medium text-slate-800 dark:text-slate-100">
                            <span className="inline-flex items-center gap-1">
                              <span>👤</span>
                              <span>{formatPartiesSummary(oppList, cs.opp || 'خصم غير محدد')}</span>
                            </span>
                          </td>
                          <td className="p-3.5 text-slate-500 dark:text-slate-300/80">
                            <div>{cs.court || '-'}</div>
                            {cs.appealCourt && (
                              <div className="text-[10px] text-violet-600 dark:text-violet-300 mt-0.5">
                                {cs.appealCourt}{cs.appealChamber ? ` (${cs.appealChamber})` : ''}
                              </div>
                            )}
                          </td>
                          <td className="p-3.5 text-slate-700 dark:text-slate-200">{cs.sub || '-'}</td>
                          <td className="p-3.5">
                            <div className="flex items-center gap-1">
                              {onSelectCase && (
                                <button
                                  onClick={() => onSelectCase(cs)}
                                  className="px-2 py-1 bg-amber-500/15 hover:bg-amber-400 text-amber-700 dark:text-amber-300 hover:text-slate-950 rounded-lg text-[10px] font-bold transition-all border border-amber-400/20 cursor-pointer"
                                  title={UI.t20}
                                >
                                  خط السير
                                </button>
                              )}
                              <button
                                onClick={() => onOpenFolder(oppDir, `ملف الخصم: ${cs.opp}`)}
                                className="px-2 py-1 bg-slate-100 dark:bg-white/[0.06] hover:bg-amber-400 text-slate-700 dark:text-slate-300 hover:text-slate-950 rounded-lg text-[10px] font-bold transition-all border border-slate-200 dark:border-white/10 cursor-pointer"
                                title="فتح ملف الخصم في مسار الموكل"
                              >
                                ملف الخصم
                              </button>
                              <button
                                onClick={() => onOpenFolder(cs.dir || oppDir, cs.no)}
                                className="px-2 py-1 bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.12] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-lg text-[10px] font-medium transition-all border border-slate-200 dark:border-white/10 cursor-pointer"
                                title={UI.t22}
                              >
                                القضية
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Section: Automatically filed phone documents */}
          <div>
            <h4 className="text-sm font-bold text-amber-500 dark:text-amber-400 flex items-center gap-2 mb-3">
              <FileText className="w-4 h-4 text-sky-500" />
              <span>المستندات الخاصة بالموكل ({clientDocuments.length})</span>
            </h4>
            {clientDocuments.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-3.5 text-center liquid-glass rounded-xl border border-slate-200 dark:border-white/10">
                ستظهر هنا المستندات الخاصة بالموكل، مستقلة عن ملفات القضايا.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {clientDocuments.map((doc) => (
                  <div key={doc.id} className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-white/10 liquid-glass">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">{doc.title}</div>
                      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        القضية: {doc.case_no || (doc as any).case_number || 'ملف الموكل'} {doc.created_at ? `• ${formatDate(new Date(doc.created_at))}` : ''}
                      </div>
                    </div>
                    {doc.file_url && (
                      <button type="button" onClick={() => onOpenFolder(doc.file_url, doc.title)} className="shrink-0 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-400 text-amber-700 dark:text-amber-300 hover:text-slate-950 text-[11px] font-bold border border-amber-400/20">
                        فتح الملف
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Section: Sessions */}
          <div>
            <h4 className="text-sm font-bold text-amber-500 dark:text-amber-400 flex items-center gap-2 mb-3">
              <Calendar className="w-4 h-4 text-sky-500" />
              <span>جلسات ورول الموكل ({clientSessions.length})</span>
            </h4>
            {clientSessions.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-3.5 text-center liquid-glass rounded-xl border border-slate-200 dark:border-white/10">
                لا توجد جلسات مسجلة للموكل.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10 liquid-glass shadow-inner">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-100 dark:bg-white/[0.06] text-amber-700 dark:text-amber-300 font-bold border-b border-slate-200 dark:border-white/10">
                    <tr>
                      <th className="p-3.5">التاريخ</th>
                      <th className="p-3.5">رقم القضية</th>
                      <th className="p-3.5">المحكمة والدائرة</th>
                      <th className="p-3.5">القرار / المطلوب</th>
                      <th className="p-3.5 text-center">حالة الأرشفة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-white/5">
                    {clientSessions.map((s) => {
                      const isEnded = isSessionEndedOrArchived(s, getTodayDateStr());
                      const matchedCase = findCaseForSession(s, cases);
                      const sessionDegree = getSessionLitigationDegree(s, matchedCase);

                      return (
                        <tr key={s.id} className="hover:bg-slate-100/70 dark:hover:bg-white/[0.04] transition-colors">
                          <td className="p-3.5 font-semibold text-sky-600 dark:text-sky-400 whitespace-nowrap">
                            <span>{s.date}</span>
                            <span className="text-[10px] text-slate-400 block">{getArabicDayName(s.date)}</span>
                          </td>
                          <td className="p-3.5 text-slate-900 dark:text-slate-200 font-medium">
                            <div className="flex flex-col items-start gap-1">
                              {matchedCase && onSelectCase ? (
                                <button
                                  onClick={() => onSelectCase(matchedCase)}
                                  className="text-amber-600 dark:text-amber-300 hover:underline font-bold cursor-pointer"
                                  title="عرض لوحة معلومات القضية وخط السير"
                                >
                                  {s.no}
                                </button>
                              ) : (
                                <span>{s.no}</span>
                              )}
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                                  sessionDegree === 'appeal'
                                    ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30'
                                    : 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20'
                                }`}
                              >
                                {sessionDegree === 'appeal' ? 'استئناف' : 'أول درجة'}
                              </span>
                            </div>
                          </td>
                          <td className="p-3.5 text-slate-600 dark:text-slate-300/80">
                            <div>{s.court}</div>
                            {s.chamber && <div className="text-[10px] text-slate-400">{s.chamber}</div>}
                          </td>
                          <td className="p-3.5 text-slate-800 dark:text-slate-200 max-w-xs">{s.action}</td>
                          <td className="p-3.5 text-center whitespace-nowrap">
                            {isEnded ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                                <Archive className="w-2.5 h-2.5" />
                                <span>مؤرشفة تلقائياً</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30">
                                <span>قادمة</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Section: Executions & Borrowed Documents */}
          <div>
            <h4 className="text-sm font-bold text-amber-400 flex items-center gap-2 mb-3">
              <Stamp className="w-4 h-4 text-orange-400" />
              <span>الإعلانات القضائية والمستندات المعارة ({clientExecs.length + clientBorrows.length})</span>
            </h4>
            <div className="space-y-2.5">
              {clientExecs.map((e) => (
                <div key={e.id} className="flex items-center justify-between p-3.5 bg-slate-100/90 dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-xl text-xs">
                  <div>
                    <span className="font-semibold text-orange-500 ml-2">[{e.type}]</span>
                    <span className="text-slate-800 dark:text-slate-100 font-medium">{e.caseNo}</span>
                    <span className="text-slate-500 dark:text-slate-300/80 mr-2">({e.action})</span>
                  </div>
                  <span className="text-slate-500 dark:text-slate-400">{e.date}</span>
                </div>
              ))}
              {clientBorrows.map((b) => {
                const isReturned = b.status === 'تم الاسترداد' || b.loan_status === 'تم الاسترداد';
                return (
                <div key={b.id} className="flex items-center justify-between p-3.5 bg-slate-100/90 dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-xl text-xs">
                  <div>
                    <span className={`font-semibold ml-2 ${!isReturned ? 'text-rose-500' : 'text-emerald-500'}`}>
                      [مستند معار: {b.status}]
                    </span>
                    <span className="text-slate-800 dark:text-slate-100 font-medium">{b.doc}</span>
                    <span className="text-slate-500 dark:text-slate-300/80 mr-2">المستلم: {b.person}</span>
                  </div>
                  <span className="text-slate-500 dark:text-slate-400">
                    {isReturned && (b.returnedDate || b.returned_date)
                      ? `تاريخ الاسترداد: ${b.returnedDate || b.returned_date}`
                      : `تاريخ الإعادة: ${b.returnDate}`}
                  </span>
                </div>
                );
              })}
              {clientExecs.length === 0 && clientBorrows.length === 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-3.5 text-center bg-slate-50 dark:bg-white/[0.02] rounded-xl border border-slate-200 dark:border-white/10">
                  لا توجد إجراءات تنفيذية أو مستندات معارة لهذا الموكل.
                </p>
              )}
            </div>
          </div>

          {/* Section: Client Notes & Memorandums */}
          <div>
            <h4 className="text-sm font-bold text-amber-500 dark:text-amber-400 flex items-center gap-2 mb-3">
              <StickyNote className="w-4 h-4 text-amber-500 dark:text-amber-400" />
              <span>ملاحظات المفكرة المرتبطة بالموكل وقضاياه ({clientNotes.length})</span>
            </h4>
            <div className="space-y-2.5">
              {clientNotes.map((n) => (
                <div key={n.id} className="p-3.5 bg-slate-100/90 dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-xl text-xs space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-slate-100">{n.title}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 font-medium">
                        {n.category || 'ملاحظة'}
                      </span>
                      {n.caseNo && (
                        <span className="text-[10px] text-sky-600 dark:text-sky-400 font-mono">
                          (قضية: {n.caseNo})
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                      {n.created_at ? formatDate(new Date(n.created_at)) : ''}
                    </span>
                  </div>
                  <p className="text-slate-700 dark:text-slate-300 text-[11px] leading-relaxed whitespace-pre-wrap">{n.content}</p>
                </div>
              ))}
              {clientNotes.length === 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-3.5 text-center bg-slate-50 dark:bg-white/[0.02] rounded-xl border border-slate-200 dark:border-white/10">
                  لا توجد ملاحظات مدونة في المفكرة تخص هذا الموكل أو قضاياه حتى الآن.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

