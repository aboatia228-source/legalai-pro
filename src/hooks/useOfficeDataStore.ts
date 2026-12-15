import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { isOfficeHostEdition } from '../lib/hubEndpoint';
import {
  Client,
  Session,
  CaseItem,
  ReviewCaseItem,
  ExecutionItem,
  BorrowItem,
  NoteItem,
  LawyerProfile,
  DeviceRecord,
  DocumentItem,
  AudioNoteItem,
  FinanceTransaction,
  ClientSettlementRecord,
  Palette,
  ThemeMode,
  DEFAULT_UI_ZOOM,
  MIN_UI_ZOOM,
  MAX_UI_ZOOM,
} from '../types';
import {
  DEFAULT_CLIENTS,
  DEFAULT_SESSIONS,
  DEFAULT_CASES,
  DEFAULT_EXECUTION,
  DEFAULT_BORROWING,
  DEFAULT_FINANCE_TRANSACTIONS,
} from '../data/defaultData';
import { FollowUpSessionInput } from '../components/Modals/SessionModal';
import { evaluateSessionApproaching, ApproachingSessionInfo } from '../components/PushNotificationSystem';
import {
  formatPartiesSummary,
  getCaseClientsList,
  getCaseOpponentsList,
} from '../lib/folderUtils';
import { getTomorrowDateStr } from '../lib/sessionUtils';
import { recordLocalDeletion, getLocalTombstones, clearLocalTombstonesForIds } from '../renderer/core/syncCore';
import { isDemoMode } from '../demo/demoMode';
import { hubResetOfficeStore } from '../auth/hubClient';
import { clearOfficeVersions } from '../lib/officeVersions';
import {
  toEpochMs,
  normalizeCaseRecord,
  normalizeAudioNoteRecord,
  normalizeDocumentRecord,
  sortByUpdatedDesc,
  sortSessionsByDateDesc,
} from '../utils/syncNormalizer';
import { clearAllLocalPdfBlobs, deleteLocalPdfBlob } from '../utils/documentScanner/localPdfStore';

export interface SnapshotOverride {
  cases?: CaseItem[];
  sessions?: Session[];
  clients?: Client[];
  executions?: ExecutionItem[];
  borrowings?: BorrowItem[];
  notes?: NoteItem[];
  audioNotes?: AudioNoteItem[];
  documents?: DocumentItem[];
  reviewCases?: ReviewCaseItem[];
  financeTransactions?: FinanceTransaction[];
}

interface UseOfficeDataStoreOptions {
  basePath: string;
  clientsBasePath: string;
  welcomeUser: string;
  welcomeRole?: string;
  profile: LawyerProfile;
  themeMode: ThemeMode;
  palette: Palette;
  opacity: number;
  uiZoom?: number;
  clientAgreedFees: Record<string, number>;
  clientSettlements: Record<string, ClientSettlementRecord>;
  rendererSettingsRef: React.MutableRefObject<any>;
  desktopStorageHydratedRef: React.MutableRefObject<boolean>;
  onSnapshotPushRef: React.MutableRefObject<((override?: SnapshotOverride, options?: { strict?: boolean }) => Promise<void>) | null>;
  onCaseUpdatedRef: React.MutableRefObject<((updatedCase: CaseItem) => void) | null>;
  onApplyImportedSettings: (data: any) => void;
  onResetProfileAndWelcome: () => void;
  showToast: (msg: string) => void;
  /** Branch of the signed-in user: every new record is stamped with it. */
  branchId?: string;
  /** uid of the signed-in user, stamped on new records for the audit trail. */
  actorUid?: string;
}

export function useOfficeDataStore({
  basePath,
  clientsBasePath,
  welcomeUser,
  welcomeRole = '',
  profile,
  themeMode,
  palette,
  opacity,
  uiZoom = DEFAULT_UI_ZOOM,
  clientAgreedFees,
  clientSettlements,
  rendererSettingsRef,
  desktopStorageHydratedRef,
  onSnapshotPushRef,
  onCaseUpdatedRef,
  onApplyImportedSettings,
  onResetProfileAndWelcome,
  showToast,
  branchId = '',
  actorUid = '',
}: UseOfficeDataStoreOptions) {

  // Branch + author stamped on every record created by this device. Records
  // created before the branch field existed are handled by the hub migration.
  const branchFields = React.useCallback(
    (recordBranch?: string | null) => ({
      ...(recordBranch || branchId ? { branchId: recordBranch || branchId } : {}),
      ...(actorUid ? { created_by_uid: actorUid } : {}),
    }),
    [branchId, actorUid]
  );

  const [clients, setClients] = useState<Client[]>(() => {
    try {
      const saved = isOfficeHostEdition() ? null : localStorage.getItem('pro_clients');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const tombstones = getLocalTombstones();
          return parsed.filter((c: any) => !c?.isDeleted && !c?.is_deleted && !tombstones[c.id]);
        }
      }
      return isDemoMode() ? DEFAULT_CLIENTS : [];
    } catch {
      return isDemoMode() ? DEFAULT_CLIENTS : [];
    }
  });

  const [sessions, setSessions] = useState<Session[]>(() => {
    try {
      const saved = isOfficeHostEdition() ? null : localStorage.getItem('pro_sessions');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const tombstones = getLocalTombstones();
          return parsed.filter((s: any) => !s?.isDeleted && !s?.is_deleted && !tombstones[s.id]);
        }
      }
      return isDemoMode() ? DEFAULT_SESSIONS : [];
    } catch {
      return isDemoMode() ? DEFAULT_SESSIONS : [];
    }
  });

  const [cases, setCases] = useState<CaseItem[]>(() => {
    try {
      const saved = isOfficeHostEdition() ? null : localStorage.getItem('pro_cases');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const tombstones = getLocalTombstones();
          return parsed.filter((c: any) => !c?.isDeleted && !c?.is_deleted && !tombstones[c.id]);
        }
      }
      return isDemoMode() ? DEFAULT_CASES : [];
    } catch {
      return isDemoMode() ? DEFAULT_CASES : [];
    }
  });

  const [executions, setExecutions] = useState<ExecutionItem[]>(() => {
    try {
      const saved = isOfficeHostEdition() ? null : localStorage.getItem('pro_execution');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const tombstones = getLocalTombstones();
          return parsed.filter((e: any) => !e?.isDeleted && !e?.is_deleted && !tombstones[e.id]);
        }
      }
      return isDemoMode() ? DEFAULT_EXECUTION : [];
    } catch {
      return isDemoMode() ? DEFAULT_EXECUTION : [];
    }
  });

  const [borrowings, setBorrowings] = useState<BorrowItem[]>(() => {
    try {
      const saved = isOfficeHostEdition() ? null : localStorage.getItem('pro_borrowing');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const tombstones = getLocalTombstones();
          return parsed.filter((b: any) => !b?.isDeleted && !b?.is_deleted && !tombstones[b.id]);
        }
      }
      return isDemoMode() ? DEFAULT_BORROWING : [];
    } catch {
      return isDemoMode() ? DEFAULT_BORROWING : [];
    }
  });

  const [notes, setNotes] = useState<NoteItem[]>(() => {
    try {
      const saved = isOfficeHostEdition() ? null : localStorage.getItem('pro_notes');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const tombstones = getLocalTombstones();
          return parsed.filter((n: any) => !n?.isDeleted && !n?.is_deleted && !tombstones[n.id]);
        }
      }
      return [];
    } catch {
      return [];
    }
  });

  const [reviewCases, setReviewCases] = useState<ReviewCaseItem[]>(() => {
    try {
      const saved = isOfficeHostEdition() ? null : localStorage.getItem('pro_review_cases');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const tombstones = getLocalTombstones();
          return parsed.filter((r: any) => !r?.isDeleted && !r?.is_deleted && !tombstones[r.id]);
        }
      }
      return [];
    } catch {
      return [];
    }
  });

  const [financeTransactions, setFinanceTransactions] = useState<FinanceTransaction[]>(() => {
    try {
      const saved = isOfficeHostEdition() ? null : localStorage.getItem('pro_finance_transactions');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const tombstones = getLocalTombstones();
          return parsed.filter((t: any) => !t?.isDeleted && !t?.is_deleted && !tombstones[t?.id]);
        }
      }
      return isDemoMode() ? DEFAULT_FINANCE_TRANSACTIONS : [];
    } catch {
      return isDemoMode() ? DEFAULT_FINANCE_TRANSACTIONS : [];
    }
  });

  const [audioNotes, setAudioNotes] = useState<AudioNoteItem[]>(() => {
    try {
      const saved = isOfficeHostEdition() ? null : localStorage.getItem('pro_audio_notes');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const tombstones = getLocalTombstones();
          return parsed.filter((a: any) => !a?.isDeleted && !a?.is_deleted && !tombstones[a?.id]);
        }
      }
      return [];
    } catch {
      return [];
    }
  });

  const [phoneDocuments, setPhoneDocuments] = useState<DocumentItem[]>(() => {
    try {
      const saved = isOfficeHostEdition() ? null : localStorage.getItem('pro_phone_documents');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const tombstones = getLocalTombstones();
          return parsed.filter((d: any) => !d?.isDeleted && !d?.is_deleted && !tombstones[d?.id]);
        }
      }
      return [];
    } catch {
      return [];
    }
  });
  const [scannedCaseDocuments, setScannedCaseDocuments] = useState<DocumentItem[]>(() => {
    try {
      const raw = localStorage.getItem('legalai_scanned_case_documents');
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      const tombstones = getLocalTombstones();
      return parsed.filter((d: any) => !d?.isDeleted && !d?.is_deleted && !tombstones[d?.id]);
    } catch {
      return [];
    }
  });

  const casesRef = useRef<CaseItem[]>(cases);
  const clientsRef = useRef<Client[]>(clients);
  const sessionsRef = useRef<Session[]>(sessions);
  const executionsRef = useRef<ExecutionItem[]>(executions);
  const borrowingsRef = useRef<BorrowItem[]>(borrowings);
  const notesRef = useRef<NoteItem[]>(notes);
  const audioNotesRef = useRef<AudioNoteItem[]>(audioNotes);
  const reviewCasesRef = useRef<ReviewCaseItem[]>(reviewCases);
  const financeRef = useRef<FinanceTransaction[]>(financeTransactions);
  const phoneDocumentsRef = useRef<DocumentItem[]>(phoneDocuments);
  const scannedCaseDocumentsRef = useRef<DocumentItem[]>(scannedCaseDocuments);
  const reviewCasesSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { casesRef.current = cases; }, [cases]);
  useEffect(() => { clientsRef.current = clients; }, [clients]);
  useEffect(() => { sessionsRef.current = sessions; }, [sessions]);
  useEffect(() => { executionsRef.current = executions; }, [executions]);
  useEffect(() => { borrowingsRef.current = borrowings; }, [borrowings]);
  useEffect(() => { notesRef.current = notes; }, [notes]);
  useEffect(() => { audioNotesRef.current = audioNotes; }, [audioNotes]);
  useEffect(() => { reviewCasesRef.current = reviewCases; }, [reviewCases]);
  useEffect(() => { financeRef.current = financeTransactions; }, [financeTransactions]);
  useEffect(() => { phoneDocumentsRef.current = phoneDocuments; }, [phoneDocuments]);
  useEffect(() => { scannedCaseDocumentsRef.current = scannedCaseDocuments; }, [scannedCaseDocuments]);

  useEffect(() => { localStorage.setItem('pro_clients', JSON.stringify(clients)); }, [clients]);
  useEffect(() => { localStorage.setItem('pro_sessions', JSON.stringify(sessions)); }, [sessions]);
  useEffect(() => { localStorage.setItem('pro_cases', JSON.stringify(cases)); }, [cases]);
  useEffect(() => { localStorage.setItem('pro_execution', JSON.stringify(executions)); }, [executions]);
  useEffect(() => { localStorage.setItem('pro_borrowing', JSON.stringify(borrowings)); }, [borrowings]);
  useEffect(() => { localStorage.setItem('pro_notes', JSON.stringify(notes)); }, [notes]);
  useEffect(() => { localStorage.setItem('pro_audio_notes', JSON.stringify(audioNotes)); }, [audioNotes]);
  useEffect(() => { localStorage.setItem('pro_phone_documents', JSON.stringify(phoneDocuments)); }, [phoneDocuments]);
  useEffect(() => { localStorage.setItem('legalai_scanned_case_documents', JSON.stringify(scannedCaseDocuments)); }, [scannedCaseDocuments]);
  useEffect(() => { localStorage.setItem('pro_review_cases', JSON.stringify(reviewCases)); }, [reviewCases]);
  // المكتب مابيكتبش نسخة كاش من ماليته في المتصفح: مخزنه هو الأصل، والكاش
  // ده كان بيلفّ ويرجّع أرقام قديمة قبل ما المخزن يتقرأ.
  useEffect(() => {
    if (isOfficeHostEdition()) return;
    localStorage.setItem('pro_finance_transactions', JSON.stringify(financeTransactions));
  }, [financeTransactions]);

  const currentDeviceType: 'desktop' | 'mobile' = 'desktop';
  const currentDeviceName: string = welcomeUser || 'كمبيوتر المكتب الرئيسي';

  const collectSyncedDocumentsList = useCallback(
    (scannedList: DocumentItem[], phoneList: DocumentItem[]) => {
      const byId = new Map<string, DocumentItem>();
      [...phoneList, ...scannedList].forEach((doc) => {
        if (!doc || !doc.id || doc.isDeleted) return;
        if (doc.syncWithMobile === false) return;
        byId.set(doc.id, doc);
      });
      return Array.from(byId.values());
    },
    []
  );

  const handleSaveScannedCaseDocument = useCallback(
    (document: DocumentItem) => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const normalized =
        normalizeDocumentRecord(
          {
            ...document,
            ...branchFields(document.branchId),
            syncWithMobile: document.syncWithMobile !== false,
            created_by: document.created_by || currentDeviceName,
            device_type: document.device_type || currentDeviceType,
            device_name: document.device_name || currentDeviceName,
            isDeleted: false,
            updatedAt: nowMs,
            updated_at: nowIso,
          },
          'desktop'
        ) || {
          ...document,
          syncWithMobile: document.syncWithMobile !== false,
          isDeleted: false,
          updatedAt: nowMs,
          updated_at: nowIso,
        };

      const nextScanned = [
        normalized,
        ...scannedCaseDocumentsRef.current.filter((item) => item.id !== normalized.id),
      ];
      scannedCaseDocumentsRef.current = nextScanned;
      setScannedCaseDocuments(nextScanned);
      localStorage.setItem('legalai_scanned_case_documents', JSON.stringify(nextScanned));

      if (normalized.syncWithMobile !== false) {
        const syncedDocs = collectSyncedDocumentsList(nextScanned, phoneDocumentsRef.current);
        void onSnapshotPushRef.current?.({ documents: syncedDocs });
      }
    },
    [branchFields, collectSyncedDocumentsList, currentDeviceName, onSnapshotPushRef]
  );

  const handleDeleteScannedCaseDocument = useCallback(
    (id: string) => {
      recordLocalDeletion(id, 'document');
      const nextScanned = scannedCaseDocumentsRef.current.filter((item) => item.id !== id);
      const nextPhone = phoneDocumentsRef.current.filter((item) => item.id !== id);
      scannedCaseDocumentsRef.current = nextScanned;
      phoneDocumentsRef.current = nextPhone;
      setScannedCaseDocuments(nextScanned);
      setPhoneDocuments(nextPhone);
      localStorage.setItem('legalai_scanned_case_documents', JSON.stringify(nextScanned));
      localStorage.setItem('pro_phone_documents', JSON.stringify(nextPhone));
      void deleteLocalPdfBlob(id);
      const syncedDocs = collectSyncedDocumentsList(nextScanned, nextPhone);
      void onSnapshotPushRef.current?.({ documents: syncedDocs });
      showToast('🗑️ تم حذف المستند الممسوح ومزامنة الحذف');
    },
    [collectSyncedDocumentsList, onSnapshotPushRef, showToast]
  );

  const handleSaveAudioNote = useCallback(
    (audioData: Partial<AudioNoteItem>, editId?: string) => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      if (editId) {
        const next = audioNotesRef.current.map((a) =>
          a.id === editId
            ? normalizeAudioNoteRecord(
                { ...a, ...audioData, isDeleted: false, updatedAt: nowMs, updated_at: nowIso },
                'desktop'
              ) || { ...a, ...audioData, isDeleted: false, updatedAt: nowMs, updated_at: nowIso }
            : a
        );
        audioNotesRef.current = next;
        setAudioNotes(next);
        localStorage.setItem('pro_audio_notes', JSON.stringify(next));
        const edited = next.find((a) => a.id === editId);
        if (edited && typeof window !== 'undefined' && (window as any).electronAPI?.saveAudioNote) {
          (window as any).electronAPI.saveAudioNote(edited).catch(() => {});
        }
        void onSnapshotPushRef.current?.({ audioNotes: next });
        showToast('✅ تم تعديل الملاحظة الصوتية بنجاح');
      } else {
        const rawNote: Partial<AudioNoteItem> = {
          ...audioData,
          ...branchFields(audioData.branchId),
          id: audioData.id || `aud-${nowMs}`,
          title: audioData.title || 'تسجيل صوتي',
          created_by: audioData.created_by || currentDeviceName,
          device_type: audioData.device_type || currentDeviceType,
          device_name: audioData.device_name || currentDeviceName,
          recordedAt: audioData.recordedAt || audioData.recorded_at || nowIso,
          recorded_at: audioData.recorded_at || audioData.recordedAt || nowIso,
          isDeleted: false,
          created_at: nowIso,
          updated_at: nowIso,
          updatedAt: nowMs,
        };
        const created = normalizeAudioNoteRecord(rawNote, 'desktop') || (rawNote as AudioNoteItem);
        const next = sortByUpdatedDesc([created, ...audioNotesRef.current.filter((a) => a.id !== created.id)]);
        audioNotesRef.current = next;
        setAudioNotes(next);
        localStorage.setItem('pro_audio_notes', JSON.stringify(next));
        if (typeof window !== 'undefined' && (window as any).electronAPI?.saveAudioNote) {
          (window as any).electronAPI.saveAudioNote(created).catch(() => {});
        }
        void onSnapshotPushRef.current?.({ audioNotes: next });
        showToast('🎙️ تم حفظ الملاحظة الصوتية بنجاح');
      }
    },
    [branchFields, currentDeviceName, onSnapshotPushRef, showToast]
  );

  const handleDeleteAudioNote = useCallback(
    (id: string) => {
      recordLocalDeletion(id, 'audio_note');
      const next = audioNotesRef.current.filter((a) => a.id !== id);
      audioNotesRef.current = next;
      setAudioNotes(next);
      localStorage.setItem('pro_audio_notes', JSON.stringify(next));
      void onSnapshotPushRef.current?.({ audioNotes: next });
      showToast('🗑️ تم حذف الملاحظة الصوتية ومزامنتها');
    },
    [onSnapshotPushRef, showToast]
  );

  const handleSaveClient = useCallback((clientData: Omit<Client, 'id'>, editId?: string) => {
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    if (editId) {
      const next = sortByUpdatedDesc(
        clientsRef.current.map((c) => (c.id === editId ? { ...c, ...clientData, isDeleted: false, updatedAt: nowMs, updated_at: now } : c))
      );
      clientsRef.current = next;
      setClients(next);
      localStorage.setItem('pro_clients', JSON.stringify(next));
      void onSnapshotPushRef.current?.({ clients: next });
      if (typeof window !== 'undefined' && (window as any).electronAPI?.updateClient) {
        (window as any).electronAPI.updateClient({ id: editId, updates: { ...clientData, isDeleted: false, updatedAt: nowMs, updated_at: now } }).catch(() => {});
      }
      showToast('✅ تم تعديل بيانات الموكل وحفظها في قاعدة البيانات');
    } else {
      const targetFolder = clientData.folder_path || `${clientsBasePath}\\${clientData.name}`;
      const newClient: Client = {
        ...clientData,
        folder_path: targetFolder,
        id: 'cl-' + nowMs,
        ...branchFields(clientData.branchId),
        created_by: currentDeviceName,
        device_type: currentDeviceType,
        isDeleted: false,
        updatedAt: nowMs,
        updated_at: now,
      };
      const next = sortByUpdatedDesc([newClient, ...clientsRef.current]);
      clientsRef.current = next;
      setClients(next);
      localStorage.setItem('pro_clients', JSON.stringify(next));
      void onSnapshotPushRef.current?.({ clients: next });
      if (typeof window !== 'undefined' && (window as any).electronAPI?.saveClient) {
        (window as any).electronAPI.saveClient(newClient).catch(() => {});
      }
      showToast('✅ تم إنشاء ملف الموكل وتخصيص مجلده وحفظه في قاعدة البيانات');
    }
  }, [clientsBasePath, currentDeviceName, onSnapshotPushRef, showToast, branchFields]);

  const handleDeleteClient = useCallback((id: string) => {
    recordLocalDeletion(id, 'client');
    const next = clientsRef.current.filter((c) => c.id !== id);
    clientsRef.current = next;
    setClients(next);
    localStorage.setItem('pro_clients', JSON.stringify(next));
    void onSnapshotPushRef.current?.({ clients: next });
    showToast('✅ تم وضع علامة الحذف على الموكل ومزامنتها');
  }, [onSnapshotPushRef, showToast]);

  const handleSaveSession = useCallback((
    sessionData: Omit<Session, 'id'>,
    editId?: string,
    followUpSessionsInput?: FollowUpSessionInput[] | string
  ) => {
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();

    let updatedList: Session[];
    if (editId) {
      updatedList = sessionsRef.current.map((s) =>
        s.id === editId
          ? { ...s, ...sessionData, isDeleted: false, updatedAt: nowMs, updated_at: now }
          : s
      );
      if (typeof window !== 'undefined' && (window as any).electronAPI?.updateSession) {
        (window as any).electronAPI
          .updateSession({
            id: editId,
            updates: { ...sessionData, isDeleted: false, updatedAt: nowMs, updated_at: now },
          })
          .catch(() => {});
      }
    } else {
      const newSession: Session = {
        ...sessionData,
        id: 'sess-' + nowMs,
        ...branchFields(sessionData.branchId),
        created_by: currentDeviceName,
        device_type: currentDeviceType,
        isDeleted: false,
        updatedAt: nowMs,
        updated_at: now,
      };
      updatedList = [newSession, ...sessionsRef.current];
      if (typeof window !== 'undefined' && (window as any).electronAPI?.saveSession) {
        (window as any).electronAPI.saveSession(newSession).catch(() => {});
      }
    }

    const followUpList: FollowUpSessionInput[] =
      typeof followUpSessionsInput === 'string'
        ? followUpSessionsInput.trim()
          ? [{ date: followUpSessionsInput.trim(), action: sessionData.action, status: 'متداولة' }]
          : []
        : Array.isArray(followUpSessionsInput)
        ? followUpSessionsInput.filter((item) => item && String(item.date || '').trim())
        : [];

    const createdRolloverDates: string[] = [];
    followUpList.forEach((item, index) => {
      const cleanNextDate = String(item.date || '').trim();
      if (!cleanNextDate) return;

      const targetNoNorm = sessionData.no.trim().toLowerCase();
      const targetDegree = sessionData.litigationDegree || 'first_instance';
      const alreadyExists = updatedList.some(
        (s) =>
          !s.isDeleted &&
          s.date === cleanNextDate &&
          s.no.trim().toLowerCase() === targetNoNorm &&
          (s.litigationDegree || 'first_instance') === targetDegree
      );

      if (!alreadyExists) {
        const rolloverMs = nowMs + index + 1;
        const rolloverIso = new Date(rolloverMs).toISOString();
        const resolvedAction = String(item.action || '').trim() || sessionData.action;
        const resolvedStatus =
          String(item.status || '').trim() ||
          (index < followUpList.length - 1 ? 'تأجيل' : 'متداولة');

        const nextSession: Session = {
          ...sessionData,
          id: `sess-${rolloverMs}-${index + 1}`,
          date: cleanNextDate,
          action: resolvedAction,
          status: resolvedStatus,
          created_by: currentDeviceName,
          device_type: currentDeviceType,
          isDeleted: false,
          updatedAt: rolloverMs,
          updated_at: rolloverIso,
        };
        updatedList = [nextSession, ...updatedList];
        createdRolloverDates.push(cleanNextDate);
        if (typeof window !== 'undefined' && (window as any).electronAPI?.saveSession) {
          (window as any).electronAPI.saveSession(nextSession).catch(() => {});
        }
      }
    });

    const next = sortSessionsByDateDesc(updatedList);
    sessionsRef.current = next;
    setSessions(next);
    localStorage.setItem('pro_sessions', JSON.stringify(next));
    void onSnapshotPushRef.current?.({ sessions: next });

    if (createdRolloverDates.length > 1) {
      showToast(`✅ تم حفظ التأجيل وقيد (${createdRolloverDates.length}) جلسات متتالية بقراراتها في الرول وأجندة التقويم`);
    } else if (createdRolloverDates.length === 1) {
      showToast(`✅ تم حفظ التأجيل وقيد الجلسة الجديدة تلقائياً في التقويم بتاريخ ${createdRolloverDates[0]}`);
    } else if (editId) {
      showToast('✅ تم تعديل وحفظ بيانات الجلسة بنجاح');
    } else {
      showToast('✅ تم قيد وحفظ الجلسة في قاعدة البيانات');
    }
  }, [currentDeviceName, onSnapshotPushRef, showToast, branchFields]);

  const handleDeleteSession = useCallback((id: string) => {
    recordLocalDeletion(id, 'session');
    const next = sessionsRef.current.filter((s) => s.id !== id);
    sessionsRef.current = next;
    setSessions(next);
    localStorage.setItem('pro_sessions', JSON.stringify(next));
    void onSnapshotPushRef.current?.({ sessions: next });
    showToast('✅ تم وضع علامة الحذف على الجلسة ومزامنتها');
  }, [onSnapshotPushRef, showToast]);

  const handleSaveCase = useCallback((caseData: Omit<CaseItem, 'id'>, editId?: string) => {
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    if (editId) {
      let updatedCaseRecord: CaseItem | null = null;
      const next = sortByUpdatedDesc(
        casesRef.current.map((cs) => {
          if (cs.id === editId) {
            updatedCaseRecord = normalizeCaseRecord({ ...cs, ...caseData, isDeleted: false, updatedAt: nowMs, updated_at: now });
            return updatedCaseRecord;
          }
          return cs;
        })
      );
      casesRef.current = next;
      setCases(next);
      if (updatedCaseRecord) {
        onCaseUpdatedRef.current?.(updatedCaseRecord);
      }
      localStorage.setItem('pro_cases', JSON.stringify(next));
      void onSnapshotPushRef.current?.({ cases: next });
      if (typeof window !== 'undefined' && (window as any).electronAPI?.updateCase) {
        (window as any).electronAPI.updateCase({ id: editId, updates: { ...caseData, isDeleted: false, updatedAt: nowMs, updated_at: now } }).catch(() => {});
      }
      showToast('✅ تم تعديل وحفظ بيانات القضية في قاعدة البيانات');
    } else {
      const newCase: CaseItem = {
        ...caseData,
        id: 'cs-' + nowMs + '-' + Math.random().toString(36).slice(2, 6),
        ...branchFields(caseData.branchId),
        created_by: currentDeviceName,
        device_type: currentDeviceType,
        isDeleted: false,
        updatedAt: nowMs,
        updated_at: now,
      };
      const next = sortByUpdatedDesc([newCase, ...casesRef.current]);
      casesRef.current = next;
      setCases(next);
      localStorage.setItem('pro_cases', JSON.stringify(next));
      void onSnapshotPushRef.current?.({ cases: next });
      if (typeof window !== 'undefined' && (window as any).electronAPI?.saveCase) {
        (window as any).electronAPI.saveCase(newCase).catch(() => {});
      }
      showToast('✅ تم فتح وحفظ ملف القضية في قاعدة البيانات');
    }
  }, [currentDeviceName, onCaseUpdatedRef, onSnapshotPushRef, showToast]);

  const handleDeleteCase = useCallback((id: string) => {
    recordLocalDeletion(id, 'case');
    const next = casesRef.current.filter((cs) => cs.id !== id);
    casesRef.current = next;
    setCases(next);
    localStorage.setItem('pro_cases', JSON.stringify(next));
    void onSnapshotPushRef.current?.({ cases: next });
    showToast('✅ تم وضع علامة الحذف على القضية ومزامنتها');
  }, [onSnapshotPushRef, showToast]);

  const handleAddCaseFromAI = useCallback((newCase: Partial<CaseItem>) => {
    handleSaveCase({
      no: newCase.no || `دعوى قيد ${new Date().getFullYear()}`,
      client: newCase.client || 'موكل جديد',
      opp: newCase.opp || 'الخصم',
      sub: newCase.sub || 'دعوى قضائية جديدة',
      court: newCase.court || 'المحكمة المختصة',
      dir: newCase.dir || `${basePath}\\قضايا المكتب`,
      status: newCase.status || 'قيد الإجراء والإعلان',
      chamber: newCase.chamber,
    } as Omit<CaseItem, 'id'>);
  }, [basePath, handleSaveCase]);

  const handleSaveExecution = useCallback((execData: Omit<ExecutionItem, 'id'>, editId?: string) => {
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    if (editId) {
      const next = executionsRef.current.map((e) => (e.id === editId ? { ...e, ...execData, isDeleted: false, updatedAt: nowMs, updated_at: now } : e));
      executionsRef.current = next;
      setExecutions(next);
      localStorage.setItem('pro_execution', JSON.stringify(next));
      void onSnapshotPushRef.current?.({ executions: next });
      showToast('✅ تم تعديل بيانات الإجراء بنجاح');
    } else {
      const newExec: ExecutionItem = {
        ...execData,
        ...branchFields(execData.branchId),
        id: 'ex-' + nowMs,
        created_by: currentDeviceName,
        device_type: currentDeviceType,
        isDeleted: false,
        updatedAt: nowMs,
        updated_at: now,
      };
      const next = [newExec, ...executionsRef.current];
      executionsRef.current = next;
      setExecutions(next);
      localStorage.setItem('pro_execution', JSON.stringify(next));
      void onSnapshotPushRef.current?.({ executions: next });
      showToast('✅ تم تسجيل الإجراء بنجاح');
    }
  }, [currentDeviceName, onSnapshotPushRef, showToast, branchFields]);

  const handleDeleteExecution = useCallback((id: string) => {
    recordLocalDeletion(id, 'execution');
    const next = executionsRef.current.filter((e) => e.id !== id);
    executionsRef.current = next;
    setExecutions(next);
    localStorage.setItem('pro_execution', JSON.stringify(next));
    void onSnapshotPushRef.current?.({ executions: next });
    showToast('✅ تم حذف الإجراء بنجاح');
  }, [onSnapshotPushRef, showToast]);

  const handleSaveBorrow = useCallback((borrowData: Omit<BorrowItem, 'id'>, editId?: string) => {
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    if (editId) {
      const next = borrowingsRef.current.map((b) => (b.id === editId ? { ...b, ...borrowData, isDeleted: false, updatedAt: nowMs, updated_at: now } : b));
      borrowingsRef.current = next;
      setBorrowings(next);
      localStorage.setItem('pro_borrowing', JSON.stringify(next));
      void onSnapshotPushRef.current?.({ borrowings: next });
      showToast('✅ تم تعديل بيانات الإعارة بنجاح');
    } else {
      const newBorrow: BorrowItem = {
        ...borrowData,
        id: 'borr-' + nowMs,
        ...branchFields(borrowData.branchId),
        created_by: currentDeviceName,
        device_type: currentDeviceType,
        isDeleted: false,
        updatedAt: nowMs,
        updated_at: now,
      };
      const next = [newBorrow, ...borrowingsRef.current];
      borrowingsRef.current = next;
      setBorrowings(next);
      localStorage.setItem('pro_borrowing', JSON.stringify(next));
      void onSnapshotPushRef.current?.({ borrowings: next });
      showToast('✅ تم تسجيل الإعارة بنجاح');
    }
  }, [currentDeviceName, onSnapshotPushRef, showToast, branchFields]);

  const handleDeleteBorrow = useCallback((id: string) => {
    recordLocalDeletion(id, 'borrow');
    const next = borrowingsRef.current.filter((b) => b.id !== id);
    borrowingsRef.current = next;
    setBorrowings(next);
    localStorage.setItem('pro_borrowing', JSON.stringify(next));
    void onSnapshotPushRef.current?.({ borrowings: next });
    showToast('✅ تم حذف سجل الإعارة بنجاح');
  }, [onSnapshotPushRef, showToast]);

  const handleToggleBorrowStatus = useCallback((id: string) => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const todayIso = nowIso.slice(0, 10);
    const next = borrowingsRef.current.map((b) => {
      if (b.id !== id) return b;
      const isCurrentlyReturned = b.status === 'تم الاسترداد' || b.loan_status === 'تم الاسترداد';
      const nextStatus = isCurrentlyReturned ? ('قيد الإعارة' as const) : ('تم الاسترداد' as const);
      const nextLoanStatus = isCurrentlyReturned ? 'معار حالياً' : 'تم الاسترداد';
      const nextReturnedDate = isCurrentlyReturned ? '' : todayIso;
      return {
        ...b,
        status: nextStatus,
        loan_status: nextLoanStatus,
        returnedDate: nextReturnedDate,
        returned_date: nextReturnedDate,
        isDeleted: false,
        updatedAt: nowMs,
        updated_at: nowIso,
      };
    });
    borrowingsRef.current = next;
    setBorrowings(next);
    localStorage.setItem('pro_borrowing', JSON.stringify(next));
    void onSnapshotPushRef.current?.({ borrowings: next });
    showToast('✅ تم تحديث حالة المستند');
  }, [onSnapshotPushRef, showToast]);

  const handleSaveNote = useCallback((noteData: Omit<NoteItem, 'id'>, editId?: string) => {
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    if (editId) {
      const next = notesRef.current.map((n) => (n.id === editId ? { ...n, ...noteData, isDeleted: false, updatedAt: nowMs, updated_at: now } : n));
      notesRef.current = next;
      setNotes(next);
      localStorage.setItem('pro_notes', JSON.stringify(next));
      void onSnapshotPushRef.current?.({ notes: next });
      showToast('✅ تم تعديل الملاحظة بنجاح');
    } else {
      const newNote: NoteItem = {
        ...noteData,
        id: 'note-' + nowMs,
        ...branchFields(noteData.branchId),
        isDeleted: false,
        created_at: now,
        updatedAt: nowMs,
        updated_at: now,
      };
      const next = [newNote, ...notesRef.current];
      notesRef.current = next;
      setNotes(next);
      localStorage.setItem('pro_notes', JSON.stringify(next));
      void onSnapshotPushRef.current?.({ notes: next });
      showToast('✅ تم تدوين الملاحظة بنجاح في المفكرة');
    }
  }, [onSnapshotPushRef, showToast]);

  const handleDeleteNote = useCallback((id: string) => {
    recordLocalDeletion(id, 'note');
    const next = notesRef.current.filter((n) => n.id !== id);
    notesRef.current = next;
    setNotes(next);
    localStorage.setItem('pro_notes', JSON.stringify(next));
    void onSnapshotPushRef.current?.({ notes: next });
    showToast('🗑️ تم حذف الملاحظة من المفكرة');
  }, [onSnapshotPushRef, showToast]);

  const handleTogglePinNote = useCallback((id: string) => {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const next = notesRef.current.map((n) =>
      n.id === id
        ? { ...n, isPinned: !n.isPinned, isDeleted: false, updatedAt: nowMs, updated_at: nowIso }
        : n
    );
    notesRef.current = next;
    setNotes(next);
    localStorage.setItem('pro_notes', JSON.stringify(next));
    void onSnapshotPushRef.current?.({ notes: next });
  }, [onSnapshotPushRef]);

  const handleAddReviewCases = useCallback(
    (selectedCases: CaseItem[], options?: { prefillFromSessions?: boolean }): number => {
      if (!Array.isArray(selectedCases) || selectedCases.length === 0) return 0;
      const shouldPrefill = options?.prefillFromSessions !== false;
      const existingCaseIds = new Set(
        reviewCasesRef.current.map((item) => String(item.caseId || '').trim()).filter(Boolean)
      );
      const existingCaseNos = new Set(
        reviewCasesRef.current
          .map((item) => String(item.caseNo || '').trim().toLowerCase())
          .filter(Boolean)
      );

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const newItems: ReviewCaseItem[] = [];

      selectedCases.forEach((cs, idx) => {
        if (!cs) return;
        const caseIdKey = String(cs.id || '').trim();
        const caseNoKey = String(cs.no || '').trim().toLowerCase();
        if ((caseIdKey && existingCaseIds.has(caseIdKey)) || (caseNoKey && existingCaseNos.has(caseNoKey))) {
          return;
        }
        if (caseIdKey) existingCaseIds.add(caseIdKey);
        if (caseNoKey) existingCaseNos.add(caseNoKey);

        let initialAction = '';
        let initialDecision = '';
        if (shouldPrefill) {
          const matchedSessions = caseNoKey
            ? sessionsRef.current
                .filter((s) => String(s.no || '').trim().toLowerCase() === caseNoKey)
                .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
            : [];
          const latestSession = matchedSessions[0];
          initialAction = String(latestSession?.action || '').trim();
          initialDecision = String(latestSession?.decision || cs.finalRuling || '').trim();
        }

        const formattedClients = formatPartiesSummary(
          getCaseClientsList(cs),
          cs.client || 'غير محدد'
        );

        newItems.push({
          ...branchFields(cs.branchId),
          id: `rev-${nowMs}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          caseId: cs.id,
          caseNo: cs.no || '',
          clientName: formattedClients,
          court: cs.court || '',
          caseType: cs.sub || '',
          requiredAction: initialAction,
          decision: initialDecision,
          created_by: currentDeviceName,
          device_type: currentDeviceType,
          isDeleted: false,
          created_at: nowIso,
          updated_at: nowIso,
          updatedAt: nowMs + idx,
        });
      });

      if (newItems.length === 0) {
        showToast('ℹ️ القضايا المحددة مضافة بالفعل إلى قائمة قيد الاطلاع');
        return 0;
      }

      const next = [...newItems, ...reviewCasesRef.current];
      reviewCasesRef.current = next;
      setReviewCases(next);
      localStorage.setItem('pro_review_cases', JSON.stringify(next));
      void onSnapshotPushRef.current?.({ reviewCases: next });
      showToast(
        newItems.length === 1
          ? '✅ تمت إضافة القضية إلى قائمة قضايا قيد الاطلاع'
          : `✅ تمت إضافة ${newItems.length} قضايا إلى قائمة قضايا قيد الاطلاع`
      );
      return newItems.length;
    },
    [branchFields, currentDeviceName, onSnapshotPushRef, showToast]
  );

  const handleUpdateReviewCase = useCallback(
    (
      id: string,
      updates: Partial<Pick<ReviewCaseItem, 'requiredAction' | 'decision'>>
    ) => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const next = reviewCasesRef.current.map((item) =>
        item.id === id
          ? { ...item, ...updates, isDeleted: false, updatedAt: nowMs, updated_at: nowIso }
          : item
      );
      reviewCasesRef.current = next;
      setReviewCases(next);
      localStorage.setItem('pro_review_cases', JSON.stringify(next));

      if (reviewCasesSyncTimerRef.current) {
        clearTimeout(reviewCasesSyncTimerRef.current);
      }
      reviewCasesSyncTimerRef.current = setTimeout(() => {
        void onSnapshotPushRef.current?.({ reviewCases: reviewCasesRef.current });
      }, 450);
    },
    [onSnapshotPushRef]
  );

  const handleDeleteReviewCase = useCallback(
    (id: string) => {
      recordLocalDeletion(id, 'review_case');
      const next = reviewCasesRef.current.filter((item) => item.id !== id);
      reviewCasesRef.current = next;
      setReviewCases(next);
      localStorage.setItem('pro_review_cases', JSON.stringify(next));
      void onSnapshotPushRef.current?.({ reviewCases: next });
      showToast('🗑️ تم إزالة القضية من قائمة قيد الاطلاع');
    },
    [onSnapshotPushRef, showToast]
  );

  const handleClearReviewCases = useCallback(() => {
    reviewCasesRef.current.forEach((item) => {
      if (item?.id) recordLocalDeletion(item.id, 'review_case');
    });
    reviewCasesRef.current = [];
    setReviewCases([]);
    localStorage.setItem('pro_review_cases', JSON.stringify([]));
    void onSnapshotPushRef.current?.({ reviewCases: [] });
    showToast('🧹 تم تفريغ قائمة قضايا قيد الاطلاع');
  }, [onSnapshotPushRef, showToast]);

  const handleSaveTransaction = useCallback((tx: FinanceTransaction) => {
    const nowMs = Date.now();
    const stampedTx = {
      ...tx,
      ...branchFields(tx.branchId),
      scope: tx.scope || 'office',
      isDeleted: false,
      updatedAt: tx.updatedAt ?? nowMs,
      updated_at: tx.updated_at || new Date(nowMs).toISOString(),
    };
    const idx = financeRef.current.findIndex((t) => t.id === stampedTx.id);
    const next =
      idx >= 0
        ? financeRef.current.map((t, i) => (i === idx ? stampedTx : t))
        : [stampedTx, ...financeRef.current];
    financeRef.current = next;
    setFinanceTransactions(next);
    localStorage.setItem('pro_finance_transactions', JSON.stringify(next));
    void onSnapshotPushRef.current?.({ financeTransactions: next });

    if (typeof window !== 'undefined' && (window as any).electronAPI?.saveExpense) {
      (window as any).electronAPI.saveExpense({
        ...stampedTx,
        id: stampedTx.id,
        case_id: stampedTx.caseId || null,
        amount: Number(stampedTx.amount) || 0,
        category: stampedTx.category || (stampedTx.type === 'income' ? 'أتعاب محصلة' : 'مصروفات مكتب عمومية'),
        date: stampedTx.date || new Date().toISOString().slice(0, 10),
        description: stampedTx.description || '',
      }).catch(() => {});
    }

    showToast(stampedTx.type === 'income' ? '✅ تم حفظ سند القبض وقيد الأتعاب في قاعدة البيانات' : '✅ تم حفظ سند الصرف والمصروفات في قاعدة البيانات');
  }, [onSnapshotPushRef, showToast]);

  const handleDeleteTransaction = useCallback((id: string) => {
    recordLocalDeletion(id, 'finance');
    const next = financeRef.current.filter((t) => t.id !== id);
    financeRef.current = next;
    setFinanceTransactions(next);
    localStorage.setItem('pro_finance_transactions', JSON.stringify(next));
    void onSnapshotPushRef.current?.({ financeTransactions: next });

    if (typeof window !== 'undefined' && (window as any).electronAPI?.deleteExpense) {
      (window as any).electronAPI.deleteExpense(id).catch(() => {});
    }

    showToast('تم حذف السند المالي من قاعدة البيانات');
  }, [onSnapshotPushRef, showToast]);

  const handleExportBackup = useCallback(() => {
    const backupData = {
      app: 'LegalAIPro',
      exported_at: new Date().toISOString(),
      welcomeUser,
      welcomeRole,
      profile,
      clients,
      sessions,
      cases,
      executions,
      borrowings,
      notes,
      audioNotes,
      documents: collectSyncedDocumentsList(scannedCaseDocuments, phoneDocuments),
      reviewCases,
      financeTransactions,
      clientAgreedFees,
      clientSettlements,
      basePath,
      clientsBasePath,
      themeMode,
      palette,
      opacity,
      uiZoom,
    };

    const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Legal_Office_Backup_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('✅ تم تصدير النسخة الاحتياطية بنجاح');
  }, [
    audioNotes,
    basePath,
    borrowings,
    cases,
    clientAgreedFees,
    clientSettlements,
    clients,
    clientsBasePath,
    collectSyncedDocumentsList,
    executions,
    financeTransactions,
    notes,
    opacity,
    palette,
    phoneDocuments,
    profile,
    reviewCases,
    scannedCaseDocuments,
    sessions,
    showToast,
    themeMode,
    uiZoom,
    welcomeRole,
    welcomeUser,
  ]);

  const handleImportBackup = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const data = JSON.parse(event.target?.result as string);
        if (!data || typeof data !== 'object' || Array.isArray(data) || (data.app && data.app !== 'LegalAIPro')) {
          throw new Error('INVALID_BACKUP_HEADER');
        }
        for (const key of ['clients', 'sessions', 'cases', 'executions', 'borrowings', 'notes', 'audioNotes', 'documents', 'reviewCases', 'financeTransactions']) {
          if (data[key] !== undefined && !Array.isArray(data[key])) throw new Error(`INVALID_BACKUP_COLLECTION:${key}`);
        }
        for (const key of ['profile', 'clientAgreedFees', 'clientSettlements']) {
          if (data[key] !== undefined && (!data[key] || typeof data[key] !== 'object' || Array.isArray(data[key]))) {
            throw new Error(`INVALID_BACKUP_COLLECTION:${key}`);
          }
        }
        if (data.basePath !== undefined && typeof data.basePath !== 'string') throw new Error('INVALID_BACKUP_PATH');
        if (data.clientsBasePath !== undefined && typeof data.clientsBasePath !== 'string') throw new Error('INVALID_BACKUP_PATH');

        const desktopApi = typeof window !== 'undefined' ? (window as any).electronAPI : null;

        // Create a non-pruning safety snapshot in desktop mode before replacing live data
        if (desktopApi?.mesh?.createBackup) {
          try {
            await desktopApi.mesh.createBackup('pre_restore');
          } catch {}
        }

        const nowMs = Date.now();
        const existingTombstones = getLocalTombstones();
        const restoredIds: string[] = [];

        const prepareImportedList = <T extends Record<string, any>>(items: T[] | undefined): T[] | undefined => {
          if (!Array.isArray(items)) return undefined;
          return items
            .filter((item) => item && typeof item === 'object' && item.id)
            .map((item) => {
              const id = String(item.id);
              restoredIds.push(id);
              const tomb = existingTombstones[id];
              const tombMs = tomb ? toEpochMs(tomb.deletedAt, 0) : 0;
              const recMs = toEpochMs(item.updatedAt ?? item.updated_at, 0);
              const safeMs = Math.max(recMs, nowMs, tombMs + 1);
              return {
                ...item,
                isDeleted: false,
                is_deleted: false,
                updatedAt: safeMs,
                updated_at: new Date(safeMs).toISOString(),
              };
            });
        };

        const nextClients = prepareImportedList(data.clients);
        const nextSessions = prepareImportedList(data.sessions);
        const nextCases = prepareImportedList(data.cases);
        const nextExecutions = prepareImportedList(data.executions);
        const nextBorrowings = prepareImportedList(data.borrowings);
        const nextNotes = prepareImportedList(data.notes);
        const nextAudioNotes = prepareImportedList(data.audioNotes);
        const nextDocuments = prepareImportedList(data.documents);
        const nextReviewCases = prepareImportedList(data.reviewCases);
        const nextFinanceTransactions = prepareImportedList(data.financeTransactions);

        const remainingTombstones = clearLocalTombstonesForIds(restoredIds);

        if (nextClients) { clientsRef.current = nextClients; setClients(nextClients); }
        if (nextSessions) { sessionsRef.current = nextSessions; setSessions(nextSessions); }
        if (nextCases) { casesRef.current = nextCases; setCases(nextCases); }
        if (nextExecutions) { executionsRef.current = nextExecutions; setExecutions(nextExecutions); }
        if (nextBorrowings) { borrowingsRef.current = nextBorrowings; setBorrowings(nextBorrowings); }
        if (nextNotes) { notesRef.current = nextNotes; setNotes(nextNotes); }
        if (nextAudioNotes) { audioNotesRef.current = nextAudioNotes; setAudioNotes(nextAudioNotes); }
        if (nextDocuments) {
          const importedDocIds = new Set(nextDocuments.map((d: any) => String(d.id)));
          const remainingScanned = scannedCaseDocumentsRef.current.filter((d) => !importedDocIds.has(String(d.id)));
          scannedCaseDocumentsRef.current = remainingScanned;
          setScannedCaseDocuments(remainingScanned);
          phoneDocumentsRef.current = nextDocuments;
          setPhoneDocuments(nextDocuments);
        }
        if (nextReviewCases) { reviewCasesRef.current = nextReviewCases; setReviewCases(nextReviewCases); }
        if (nextFinanceTransactions) { financeRef.current = nextFinanceTransactions; setFinanceTransactions(nextFinanceTransactions); }

        const importedSettings = {
          ...rendererSettingsRef.current,
          profile: data.profile || rendererSettingsRef.current.profile,
          clientAgreedFees: data.clientAgreedFees || rendererSettingsRef.current.clientAgreedFees,
          clientSettlements: data.clientSettlements || rendererSettingsRef.current.clientSettlements,
          basePath: typeof data.basePath === 'string' && data.basePath ? data.basePath : rendererSettingsRef.current.basePath,
          clientsBasePath:
            typeof data.clientsBasePath === 'string' && data.clientsBasePath
              ? data.clientsBasePath
              : rendererSettingsRef.current.clientsBasePath,
          themeMode: data.themeMode === 'light' || data.themeMode === 'dark' ? data.themeMode : rendererSettingsRef.current.themeMode,
          palette: ['gold', 'blue', 'emerald', 'crimson'].includes(data.palette)
            ? data.palette
            : rendererSettingsRef.current.palette,
          opacity: Number.isFinite(Number(data.opacity))
            ? Math.max(0, Math.min(1, Number(data.opacity)))
            : rendererSettingsRef.current.opacity,
          uiZoom: Number.isFinite(Number(data.uiZoom))
            ? Math.max(MIN_UI_ZOOM, Math.min(MAX_UI_ZOOM, Math.round(Number(data.uiZoom) * 100) / 100))
            : rendererSettingsRef.current.uiZoom,
          welcomeUser: typeof data.welcomeUser === 'string' ? data.welcomeUser : rendererSettingsRef.current.welcomeUser,
          welcomeRole: typeof data.welcomeRole === 'string' ? data.welcomeRole : rendererSettingsRef.current.welcomeRole,
          updatedAt: nowMs,
        };
        // Keep synchronous ref aligned before DB save & sync push to prevent stale settings overwrite
        rendererSettingsRef.current = importedSettings;
        onApplyImportedSettings(data);

        const mergedDocuments = collectSyncedDocumentsList(
          scannedCaseDocumentsRef.current,
          nextDocuments ?? phoneDocumentsRef.current
        );

        if (desktopApi?.saveAllData) {
          await desktopApi.saveAllData({
            clients: nextClients ?? clientsRef.current,
            sessions: nextSessions ?? sessionsRef.current,
            cases: nextCases ?? casesRef.current,
            executions: nextExecutions ?? executionsRef.current,
            borrowings: nextBorrowings ?? borrowingsRef.current,
            notes: nextNotes ?? notesRef.current,
            audioNotes: nextAudioNotes ?? audioNotesRef.current,
            documents: mergedDocuments,
            reviewCases: nextReviewCases ?? reviewCasesRef.current,
            financeTransactions: nextFinanceTransactions ?? financeRef.current,
            applicationSettings: importedSettings,
            deletedIds: remainingTombstones,
          }).catch(() => {});
        }
        await onSnapshotPushRef.current?.({
          clients: nextClients ?? clientsRef.current,
          sessions: nextSessions ?? sessionsRef.current,
          cases: nextCases ?? casesRef.current,
          executions: nextExecutions ?? executionsRef.current,
          borrowings: nextBorrowings ?? borrowingsRef.current,
          notes: nextNotes ?? notesRef.current,
          audioNotes: nextAudioNotes ?? audioNotesRef.current,
          documents: mergedDocuments,
          reviewCases: nextReviewCases ?? reviewCasesRef.current,
          financeTransactions: nextFinanceTransactions ?? financeRef.current,
        });
        showToast('✅ تم استرجاع النسخة الاحتياطية بنجاح');
      } catch {
        showToast('❌ حدث خطأ أثناء قراءة ملف النسخة الاحتياطية.');
      }
    };
    reader.readAsText(file);
  }, [collectSyncedDocumentsList, onApplyImportedSettings, onSnapshotPushRef, rendererSettingsRef, showToast]);

  const handleResetAllData = useCallback(async () => {
    // الترتيب مهم: المكتب الأول. لو المكتب ما اتفرّغش، ما نمسحش الشاشة —
    // وإلا الشاشة تبقى فاضية والمخزن مليان، وأول سحب يرجّع كل حاجة.
    const report = await hubResetOfficeStore();
    if (!report) {
      showToast('❌ متعذر الوصول للمكتب، فما اتشال أي سجل. اتأكد إن المكتب شغال وجرب تاني.');
      return;
    }
    if (!report.success) {
      const which = report.failed.length ? report.failed.join('، ') : 'غير معروف';
      showToast(
        `⚠️ المكتب اتمسح منه جزء وتعذر مسح: ${which}. النسخة المحفوظة قبل المسح: ${report.snapshotPath}`
      );
      return;
    }

    clientsRef.current = [];
    sessionsRef.current = [];
    casesRef.current = [];
    executionsRef.current = [];
    borrowingsRef.current = [];
    notesRef.current = [];
    audioNotesRef.current = [];
    phoneDocumentsRef.current = [];
    scannedCaseDocumentsRef.current = [];
    reviewCasesRef.current = [];
    financeRef.current = [];
    setClients([]);
    setSessions([]);
    setCases([]);
    setExecutions([]);
    setBorrowings([]);
    setNotes([]);
    setAudioNotes([]);
    setPhoneDocuments([]);
    setScannedCaseDocuments([]);
    setReviewCases([]);
    setFinanceTransactions([]);
    onResetProfileAndWelcome();
    // كل نسخة محلية، ومعاها كتاب نسخ المكتب والمالية والاتفاقيات —
    // اللي كان ناقص قبل كده، فالمالية كانت بتفضل موجودة.
    for (const key of [
      'pro_clients',
      'pro_sessions',
      'pro_cases',
      'pro_execution',
      'pro_borrowing',
      'pro_notes',
      'pro_audio_notes',
      'pro_phone_documents',
      'legalai_scanned_case_documents',
      'pro_review_cases',
      'pro_finance_transactions',
      'pro_client_agreed_fees',
      'pro_client_settlements',
      'app_lawyer_profile',
      'app_welcome_user',
      'legalai_last_sync_time',
      'legalai_last_sync_error',
    ]) {
      localStorage.removeItem(key);
    }
    clearOfficeVersions();
    void clearAllLocalPdfBlobs();
    let desktopReport: any = null;
    try {
      const desktopApi = typeof window !== 'undefined' ? (window as any).electronAPI : null;
      if (desktopApi?.clearAllData) {
        // saveAllData دمج مش استبدال: تمرير قوائم فاضية كان بيعدي من غير ما
        // يمسح أي سجل، فأول تشغيل تاني كان بيرجّع كل حاجة من قاعدة بيانات
        // سطح المكتب. clearAllData هي اللي بتفضّي فعلاً، وبتاخد نسخة الأول.
        const res = await desktopApi.clearAllData();
        if (!res || res.success !== true) {
          showToast(
            `⚠️ المكتب اتفضّى، لكن قاعدة بيانات سطح المكتب ما اتمسحتش (${res?.error || 'سبب غير معروف'}). ` +
              'السجل هيرجع لما تقفل البرنامج وتفتحه. ابعتلي الرسالة دي.'
          );
          return;
        }
        desktopReport = res;
      } else if (desktopApi?.saveAllData) {
        showToast(
          '⚠️ المكتب اتفضّى، لكن النسخة دي من برنامج الكمبيوتر ما بتعرفش تمسح قاعدة بياناته. ' +
            'حدّث برنامج الكمبيوتر لآخر إصدار قبل ما تعتمد على التفريغ.'
        );
        return;
      }
    } catch (err: any) {
      showToast(
        `⚠️ المكتب اتفضّى، لكن قاعدة بيانات سطح المكتب ما اتمسحتش (${String(err?.message || err)}). السجل هيرجع بعد إعادة التشغيل.`
      );
      return;
    }
    const parts: string[] = [];
    const labels: Record<string, string> = {
      clients: 'موكل',
      cases: 'قضية',
      sessions: 'جلسة',
      financeTransactions: 'سند مالي',
      documents: 'مستند',
      notes: 'ملاحظة',
      executions: 'تنفيذ',
      borrowings: 'إعارة',
      reviewCases: 'قيد الاطلاع',
      audioNotes: 'ملاحظة صوتية',
      archive: 'أرشيف',
    };
    for (const [key, label] of Object.entries(labels)) {
      const n = Number(report.cleared?.[key] || 0);
      if (n > 0) parts.push(`${n} ${label}`);
    }
    const desktopNote = desktopReport
      ? ` وقاعدة بيانات الكمبيوتر: ${Number(desktopReport.total || 0)} سجل.`
      : ' (مفيش قاعدة بيانات سطح مكتب على الجهاز ده).';
    const desktopSnapshot = desktopReport?.snapshotPath ? ` نسخة قاعدة البيانات: ${desktopReport.snapshotPath}.` : '';
    showToast(
      `✅ تم تفريغ سجل المكتب: ${report.total} سجل${parts.length ? ` (${parts.join('، ')})` : ''}.${desktopNote} ` +
        `نسخة المخزن قبل المسح: ${report.snapshotPath}.${desktopSnapshot}`
    );
  }, [onResetProfileAndWelcome, showToast]);

  const totalFinanceIncome = useMemo(() => {
    return financeTransactions
      .filter((t) => t.type === 'income')
      .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  }, [financeTransactions]);

  const totalFinanceOutstanding = useMemo(() => {
    return clients.reduce((sum, c) => {
      const agreed = clientAgreedFees[c.id] || 0;
      const isSettled = clientSettlements[c.id]?.isSettled;
      if (isSettled || agreed <= 0) return sum;
      const paid = financeTransactions
        .filter((t) => (t.clientId === c.id || t.clientName === c.name) && t.type === 'income')
        .reduce((s, t) => s + (Number(t.amount) || 0), 0);
      return sum + Math.max(0, agreed - paid);
    }, 0);
  }, [clients, clientAgreedFees, clientSettlements, financeTransactions]);

  const tomorrowCount = useMemo(() => {
    const tomStr = getTomorrowDateStr();
    return sessions.filter((s) => s.date === tomStr).length;
  }, [sessions]);

  const approachingSessions = useMemo((): ApproachingSessionInfo[] => {
    const now = new Date();
    const results: ApproachingSessionInfo[] = [];
    sessions.forEach((s) => {
      const info = evaluateSessionApproaching(s, now);
      if (info) results.push(info);
    });
    return results.sort((a, b) => a.hoursLeft - b.hoursLeft);
  }, [sessions]);

  const deviceRecords = useMemo((): DeviceRecord[] => {
    const map = new Map<string, { type: 'desktop' | 'mobile'; last: string; count: number }>();
    const all = [...sessions, ...cases, ...executions, ...borrowings];

    all.forEach((item) => {
      const name = item.created_by || 'كمبيوتر المكتب الرئيسي';
      const type = item.device_type === 'mobile' ? 'mobile' : 'desktop';
      const time = item.updated_at || '';

      if (!map.has(name)) {
        map.set(name, { type, last: time, count: 1 });
      } else {
        const rec = map.get(name)!;
        rec.count += 1;
        if (time && (!rec.last || new Date(time) > new Date(rec.last))) {
          rec.last = time;
        }
      }
    });

    if (!map.has('كمبيوتر المكتب الرئيسي')) {
      map.set('كمبيوتر المكتب الرئيسي', { type: 'desktop', last: new Date().toISOString(), count: 0 });
    }

    return Array.from(map.entries()).map(([name, val]) => ({
      name,
      type: val.type,
      lastActivity: val.last ? new Date(val.last).toLocaleDateString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : 'الآن',
      count: val.count,
    }));
  }, [sessions, cases, executions, borrowings]);

  return {
    clients,
    setClients,
    sessions,
    setSessions,
    cases,
    setCases,
    executions,
    setExecutions,
    borrowings,
    setBorrowings,
    notes,
    setNotes,
    audioNotes,
    setAudioNotes,
    reviewCases,
    setReviewCases,
    financeTransactions,
    setFinanceTransactions,
    phoneDocuments,
    setPhoneDocuments,
    scannedCaseDocuments,
    setScannedCaseDocuments,
    casesRef,
    clientsRef,
    sessionsRef,
    executionsRef,
    borrowingsRef,
    notesRef,
    audioNotesRef,
    reviewCasesRef,
    financeRef,
    phoneDocumentsRef,
    scannedCaseDocumentsRef,
    handleSaveScannedCaseDocument,
    handleDeleteScannedCaseDocument,
    handleSaveAudioNote,
    handleDeleteAudioNote,
    handleSaveClient,
    handleDeleteClient,
    handleSaveSession,
    handleDeleteSession,
    handleSaveCase,
    handleDeleteCase,
    handleAddCaseFromAI,
    handleSaveExecution,
    handleDeleteExecution,
    handleSaveBorrow,
    handleDeleteBorrow,
    handleToggleBorrowStatus,
    handleSaveNote,
    handleDeleteNote,
    handleTogglePinNote,
    handleAddReviewCases,
    handleUpdateReviewCase,
    handleDeleteReviewCase,
    handleClearReviewCases,
    handleSaveTransaction,
    handleDeleteTransaction,
    handleExportBackup,
    handleImportBackup,
    handleResetAllData,
    totalFinanceIncome,
    totalFinanceOutstanding,
    tomorrowCount,
    approachingSessions,
    deviceRecords,
  };
}
