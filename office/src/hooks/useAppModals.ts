import { resolveCaseFolder } from '../lib/caseFolder';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { isNativeShell } from '../lib/hubEndpoint';
import {
  Client,
  Session,
  CaseItem,
  ReviewCaseItem,
  ExecutionItem,
  BorrowItem,
  NoteItem,
  DocumentItem,
  FinanceTransaction,
  ClientSettlementRecord,
  LawyerProfile,
  TabId,
  TransactionType,
} from '../types';
import { JudicialCategory } from '../components/JudicialAIStudio';
import { openWhatsApp } from '../lib/whatsappUtils';
import {
  printClientInfoPdf,
  printClientsRegisterPdf,
  printCasesRegisterPdf,
  printCaseSummaryPdf,
  printSessionsRollPdf,
  printReviewCasesReportPdf,
} from '../lib/printPdfUtils';
import {
  getTodayDateStr,
  getTomorrowDateStr,
  isSessionEndedOrArchived,
} from '../lib/sessionUtils';

interface UseAppModalsOptions {
  activeTab: TabId;
  setActiveTab: React.Dispatch<React.SetStateAction<TabId>>;
  profile: LawyerProfile;
  clients: Client[];
  cases: CaseItem[];
  sessions: Session[];
  executions: ExecutionItem[];
  borrowings: BorrowItem[];
  notes: NoteItem[];
  reviewCasesRef: React.MutableRefObject<ReviewCaseItem[]>;
  financeTransactions: FinanceTransaction[];
  clientAgreedFees: Record<string, number>;
  clientSettlements: Record<string, ClientSettlementRecord>;
  phoneDocuments: DocumentItem[];
  scannedCaseDocuments: DocumentItem[];
  showToast: (msg: string) => void;
}

export function useAppModals({
  activeTab,
  setActiveTab,
  profile,
  clients,
  cases,
  sessions,
  executions,
  borrowings,
  notes,
  reviewCasesRef,
  financeTransactions,
  clientAgreedFees,
  clientSettlements,
  phoneDocuments,
  scannedCaseDocuments,
  showToast,
}: UseAppModalsOptions) {
  const [showDesignerSignature, setShowDesignerSignature] = useState(false);
  const [aiStudioInitialCategory, setAiStudioInitialCategory] = useState<JudicialCategory>('notices');
  const [aiStudioInitialType, setAiStudioInitialType] = useState<string>('');

  const [isClientModalOpen, setIsClientModalOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);

  const [isSessionModalOpen, setIsSessionModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<Session | null>(null);
  const [sessionInitialDate, setSessionInitialDate] = useState<string | undefined>(undefined);
  const [sessionInitialCaseNo, setSessionInitialCaseNo] = useState<string | undefined>(undefined);
  const [sessionInitialClient, setSessionInitialClient] = useState<string | undefined>(undefined);
  const [sessionInitialCourt, setSessionInitialCourt] = useState<string | undefined>(undefined);
  const [sessionInitialChamber, setSessionInitialChamber] = useState<string | undefined>(undefined);
  const [sessionInitialDegree, setSessionInitialDegree] = useState<'first_instance' | 'appeal' | undefined>(undefined);
  const [sessionInitialCaseId, setSessionInitialCaseId] = useState<string | undefined>(undefined);

  const [isCaseModalOpen, setIsCaseModalOpen] = useState(false);
  const [editingCase, setEditingCase] = useState<CaseItem | null>(null);
  const [selectedCaseForDetails, setSelectedCaseForDetails] = useState<CaseItem | null>(null);

  const [scannerInitialCase, setScannerInitialCase] = useState<CaseItem | null>(null);
  const [scannerInitialClient, setScannerInitialClient] = useState<Client | null>(null);

  const [isExecutionModalOpen, setIsExecutionModalOpen] = useState(false);
  const [editingExecution, setEditingExecution] = useState<ExecutionItem | null>(null);
  const [executionInitialDate, setExecutionInitialDate] = useState<string | undefined>(undefined);

  const [isBorrowModalOpen, setIsBorrowModalOpen] = useState(false);
  const [editingBorrow, setEditingBorrow] = useState<BorrowItem | null>(null);

  const [isNoteModalOpen, setIsNoteModalOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<NoteItem | null>(null);
  const [noteInitialCaseId, setNoteInitialCaseId] = useState<string | undefined>(undefined);

  const [selectedDossierClient, setSelectedDossierClient] = useState<Client | null>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const [isTransactionModalOpen, setIsTransactionModalOpen] = useState(false);
  const [transactionInitialType, setTransactionInitialType] = useState<TransactionType>('income');
  const [transactionInitialClientId, setTransactionInitialClientId] = useState<string | undefined>(undefined);
  const [editingTransaction, setEditingTransaction] = useState<FinanceTransaction | null>(null);

  const [isStatementModalOpen, setIsStatementModalOpen] = useState(false);
  const [statementClient, setStatementClient] = useState<Client | null>(null);
  const [statementReceiptTx, setStatementReceiptTx] = useState<FinanceTransaction | null>(null);

  const [isPhoneFilesOpen, setIsPhoneFilesOpen] = useState(false);
  const [calendarTargetDate, setCalendarTargetDate] = useState<string | undefined>(undefined);
  const [calendarTargetSessionId, setCalendarTargetSessionId] = useState<string | undefined>(undefined);

  const triggerSimulationRef = useRef<(() => void) | null>(null);
  const ctrlPrintHandlerRef = useRef<(() => void) | null>(null);
  const lastOpenedFolderRef = useRef<{ dir: string; ts: number }>({ dir: '', ts: 0 });

  const handleOpenCaseDetails = useCallback((caseItem: CaseItem) => {
    setSelectedCaseForDetails(caseItem);
  }, []);

  const handleStartCaseDocumentScan = useCallback((caseItem?: CaseItem | null) => {
    setScannerInitialCase(caseItem || null);
    setScannerInitialClient(null);
    setSelectedCaseForDetails(null);
    setActiveTab('case-document-scanner');
  }, [setActiveTab]);

  const handleStartClientDocumentScan = useCallback((client: Client) => {
    setScannerInitialCase(null);
    setScannerInitialClient(client);
    setSelectedDossierClient(null);
    setActiveTab('case-document-scanner');
  }, [setActiveTab]);

  const handleOpenAddNoteForCase = useCallback((caseItem: CaseItem) => {
    setEditingNote(null);
    setNoteInitialCaseId(caseItem.id);
    setIsNoteModalOpen(true);
  }, []);

  const handleNavigateToSession = useCallback((date: string, sessionId?: string) => {
    setCalendarTargetDate(date);
    setCalendarTargetSessionId(sessionId);
    setActiveTab('calendar-sessions');
  }, [setActiveTab]);

  const handleOpenFolder = useCallback((dir: string, _title?: string) => {
    const cleanDir = String(dir || '').trim();
    if (!cleanDir) return;

    // PHONE_NO_DESKTOP_FOLDER: الهاتف لا يفتح مجلدات على جهاز المكتب إطلاقاً.
    if (isNativeShell()) {
      showToast('هذا المجلد على جهاز المكتب. الملفات تُفتح من التطبيق على الهاتف.');
      return;
    }

    const now = Date.now();
    if (
      lastOpenedFolderRef.current.dir === cleanDir &&
      now - lastOpenedFolderRef.current.ts < 700
    ) {
      return;
    }
    lastOpenedFolderRef.current = { dir: cleanDir, ts: now };

    try {
      navigator.clipboard.writeText(cleanDir);
    } catch {}

    if ((window as any).electronAPI?.openFolder) {
      (window as any).electronAPI.openFolder(cleanDir);
      return;
    }
    if ((window as any).nativeAPI?.openFolder) {
      (window as any).nativeAPI.openFolder(cleanDir);
      return;
    }

    if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
      try {
        fetch('/api/open-folder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ folderPath: cleanDir }),
        }).catch(() => {});
      } catch {}
    }
  }, []);

  /**
   * فتح مجلد القضية من أي شاشة: المسار بيتجاب من سجل القضية نفسه.
   * لو المجلد مش موجود بنقول للمستخدم، وبنعمله من جديد ونفتحه — بدل ما
   * يفضل واقف قدام «مفيش مجلد» أو يفتح مكان غلط.
   */
  const openCaseFolder = useCallback(
    async (target: { id?: string; no?: string; client?: string }) => {
      const first = await resolveCaseFolder(target);
      if (!first.ok) {
        showToast(first.message || 'مش قادر أفتح مجلد القضية');
        return;
      }
      if (!first.exists) {
        showToast('مجلد القضية مش موجود — بعمل واحد جديد في نفس المكان…');
        const rebuilt = await resolveCaseFolder(target, { recreate: true });
        if (!rebuilt.ok || !rebuilt.exists) {
          showToast(rebuilt.message || 'ما قدرتش أعمل مجلد القضية');
          return;
        }
        handleOpenFolder(rebuilt.folderPath, target.no);
        return;
      }
      handleOpenFolder(first.folderPath, target.no);
    },
    [handleOpenFolder, showToast]
  );

  const handleSendWhatsAppSummary = useCallback(() => {
    const tomStr = getTomorrowDateStr();
    const tomSessions = sessions.filter((s) => s.date === tomStr);
    const tomExecs = executions.filter((e) => e.date === tomStr);

    if (tomSessions.length === 0 && tomExecs.length === 0) {
      showToast('لا توجد أي جلسات أو مواعيد مسجلة ليوم الغد.');
      return;
    }

    let msg = `⚖️ *جدول ورول مواعيد الغد (${tomStr})*\n`;
    msg += `مكتب: *${profile.name}*\n\n`;

    if (tomSessions.length > 0) {
      msg += `🏛 *جلسات المحاكم:*\n`;
      tomSessions.forEach((s, idx) => {
        msg += `🔹 (${idx + 1}) دعوى: ${s.no} | محكمة: ${s.court}\n   الموكل: ${s.client} | المطلوب: ${s.action}\n`;
      });
      msg += '\n';
    }

    if (tomExecs.length > 0) {
      msg += `📜 *مواعيد الخبراء والإعلانات والتنفيذ:*\n`;
      tomExecs.forEach((e, idx) => {
        msg += `🔸 (${idx + 1}) [${e.type}]: قضية ${e.caseNo} | ${e.expertName ? 'الخبير: ' + e.expertName : e.court}\n   الموكل: ${e.client} | المطلوب: ${e.action}\n`;
      });
    }

    openWhatsApp({
      phone: profile.phone,
      message: msg,
      onNotify: showToast,
    });
  }, [executions, profile.name, profile.phone, sessions, showToast]);

  // Keep Ctrl+P dynamic print handler fresh
  ctrlPrintHandlerRef.current = () => {
    if (selectedDossierClient) {
      void printClientInfoPdf({
        client: selectedDossierClient,
        cases,
        sessions,
        executions,
        borrowings,
        notes,
        documents: [...phoneDocuments, ...scannedCaseDocuments],
        financeTransactions,
        clientAgreedFee: clientAgreedFees[selectedDossierClient.id] || 0,
        settlement: clientSettlements[selectedDossierClient.id],
        profile,
        onNotify: showToast,
      });
      return;
    }

    if (selectedCaseForDetails) {
      void printCaseSummaryPdf({
        caseItem: selectedCaseForDetails,
        sessions,
        notes,
        documents: [...phoneDocuments, ...scannedCaseDocuments],
        executions,
        borrowings,
        financeTransactions,
        profile,
        onNotify: showToast,
      });
      return;
    }

    if (activeTab === 'review-cases') {
      void printReviewCasesReportPdf({
        items: reviewCasesRef.current,
        profile,
        onNotify: showToast,
      });
      return;
    }

    if (activeTab === 'clients') {
      void printClientsRegisterPdf({ clients, cases, profile, onNotify: showToast });
      return;
    }

    if (activeTab === 'cases') {
      void printCasesRegisterPdf({ cases, profile, onNotify: showToast });
      return;
    }

    const todayStr = getTodayDateStr();
    const tomStr = getTomorrowDateStr();
    const tomSessions = sessions.filter((s) => s.date === tomStr);
    const tomExecs = executions.filter((e) => e.date === tomStr);

    if (tomSessions.length > 0 || tomExecs.length > 0) {
      void printSessionsRollPdf({
        title: 'رول جلسات ومواعيد الغد',
        targetDateLabel: tomStr,
        sessions: tomSessions,
        executions: tomExecs,
        cases,
        profile,
        fileName: `رول_الغد_${tomStr}`,
        onNotify: showToast,
      });
      return;
    }

    const activeUpcoming = sessions
      .filter((s) => !isSessionEndedOrArchived(s, todayStr))
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

    if (activeUpcoming.length > 0) {
      void printSessionsRollPdf({
        title: 'رول الجلسات القادمة',
        targetDateLabel: todayStr,
        sessions: activeUpcoming,
        executions: [],
        cases,
        profile,
        fileName: `رول_الجلسات_${todayStr}`,
        onNotify: showToast,
      });
      return;
    }

    showToast('ℹ️ افتح بطاقة موكل أو ملخص قضية أو قائمة جلسات لمعاينة التقرير وطباعته');
  };

  // Global keyboard shortcuts (Ctrl+F, Ctrl+N, Ctrl+P, F1-F4)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F' || e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        const searchInput = document.querySelector('input[placeholder*="بحث سريع"]') as HTMLInputElement;
        if (searchInput) {
          searchInput.focus();
          searchInput.select();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && (e.key === 'n' || e.key === 'N')) {
        e.preventDefault();
        setEditingClient(null);
        setIsClientModalOpen(true);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && (e.key === 'p' || e.key === 'P')) {
        e.preventDefault();
        ctrlPrintHandlerRef.current?.();
        return;
      }

      if (!isInput) {
        if (e.key === 'F1') {
          e.preventDefault();
          setActiveTab('dashboard');
        } else if (e.key === 'F2') {
          e.preventDefault();
          setActiveTab('calendar-sessions');
        } else if (e.key === 'F3') {
          e.preventDefault();
          setActiveTab('cases');
        } else if (e.key === 'F4') {
          e.preventDefault();
          setActiveTab('clients');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setActiveTab]);

  return {
    showDesignerSignature,
    setShowDesignerSignature,
    aiStudioInitialCategory,
    setAiStudioInitialCategory,
    aiStudioInitialType,
    setAiStudioInitialType,
    isClientModalOpen,
    setIsClientModalOpen,
    editingClient,
    setEditingClient,
    isSessionModalOpen,
    setIsSessionModalOpen,
    editingSession,
    setEditingSession,
    sessionInitialDate,
    setSessionInitialDate,
    sessionInitialCaseNo,
    setSessionInitialCaseNo,
    sessionInitialClient,
    setSessionInitialClient,
    sessionInitialCourt,
    setSessionInitialCourt,
    sessionInitialChamber,
    setSessionInitialChamber,
    sessionInitialDegree,
    setSessionInitialDegree,
    sessionInitialCaseId,
    setSessionInitialCaseId,
    isCaseModalOpen,
    setIsCaseModalOpen,
    editingCase,
    setEditingCase,
    selectedCaseForDetails,
    setSelectedCaseForDetails,
    scannerInitialCase,
    scannerInitialClient,
    isExecutionModalOpen,
    setIsExecutionModalOpen,
    editingExecution,
    setEditingExecution,
    executionInitialDate,
    setExecutionInitialDate,
    isBorrowModalOpen,
    setIsBorrowModalOpen,
    editingBorrow,
    setEditingBorrow,
    isNoteModalOpen,
    setIsNoteModalOpen,
    editingNote,
    setEditingNote,
    noteInitialCaseId,
    setNoteInitialCaseId,
    selectedDossierClient,
    setSelectedDossierClient,
    isMobileMenuOpen,
    setIsMobileMenuOpen,
    isTransactionModalOpen,
    setIsTransactionModalOpen,
    transactionInitialType,
    setTransactionInitialType,
    transactionInitialClientId,
    setTransactionInitialClientId,
    editingTransaction,
    setEditingTransaction,
    isStatementModalOpen,
    setIsStatementModalOpen,
    statementClient,
    setStatementClient,
    statementReceiptTx,
    setStatementReceiptTx,
    isPhoneFilesOpen,
    setIsPhoneFilesOpen,
    calendarTargetDate,
    calendarTargetSessionId,
    triggerSimulationRef,
    handleOpenCaseDetails,
    handleStartCaseDocumentScan,
    handleStartClientDocumentScan,
    handleOpenAddNoteForCase,
    handleNavigateToSession,
    handleOpenFolder,
    openCaseFolder,
    handleSendWhatsAppSummary,
  };
}
