import React, { useState, useEffect, useCallback, useRef } from 'react';
import { wipeDeviceStorage } from '../auth/syncScope';
import { dropLocallyPurged } from '../lib/fieldExpenseRetention';
import { formatTime } from '../lib/format';
import { bootLog } from '../lib/bootLog';
import { readOfficeCache, writeOfficeCache, removeOfficeCache } from '../renderer/core/officeCache';
import { resolveFinanceForPush } from '../lib/financePushScope';
import { decideDirection } from '../core/authority/merge';
import { filterSyncPayloadForProfile, recordScopeAudit } from '../auth/syncScope';
import { readLiveProfile } from '../auth/session';
import { canAccessModule } from '../auth/roles';
import {
  Client,
  Session,
  CaseItem,
  ReviewCaseItem,
  ExecutionItem,
  BorrowItem,
  NoteItem,
  AudioNoteItem,
  DocumentItem,
  FinanceTransaction,
  PendingApprovalItem,
  TabId,
} from '../types';
import {
  listPendingApprovals,
  approvePendingSubmission,
  rejectPendingSubmission,
} from '../lib/meshLinkClient';
import { channelCorrectionFrom, clearHubIdentityToken, deviceChannelHeaders, hubHeaders, readHubIdentity, rememberDeviceChannel } from '../auth/hubClient';
import { getHubBaseUrl, isNativeShell, isOfficeHostEdition } from '../lib/hubEndpoint';
import {
  saveSyncDiagnostic,
  financeApplyTrace,
  resetFinanceApplyTrace,
  type SyncDiagnostic,
} from '../lib/syncDiagnostics';
import { probeHubReachability, readHubReachability } from '../lib/hubReachability';
import { recordOfficeVersions, withBumpedVersion } from '../lib/officeVersions';
import { countRecordRows, decideBootstrap } from '../lib/officeBootstrap';
import { classifySyncFailure, describeSyncFailure, OfficeSyncError, requestOfficeSync, type SyncFailureKind } from '../lib/officeSyncFailure';
import {
  recordRemoteTombstones,
  replaceLocalTombstones,
  getLocalTombstones,
  mergeWithOptimisticLocking,
} from '../renderer/core/syncCore';
import { STORAGE_KEYS } from '../lib/storageKeys';
import { westernizeDeep } from '../lib/format';
import {
  toEpochMs,
  normalizeClientRecord,
  normalizeCaseRecord,
  normalizeSessionRecord,
  normalizeDocumentRecord,
  normalizeArchiveRecord,
  normalizeExecutionRecord,
  normalizeBorrowRecord,
  normalizeNoteRecord,
  normalizeAudioNoteRecord,
  normalizeFieldExpenseRecord,
  normalizeReviewCaseRecord,
  sortByUpdatedDesc,
  sortSessionsByDateDesc,
  mergeSortedLists,
} from '../utils/syncNormalizer';
import type { SnapshotOverride } from './useOfficeDataStore';

/**
 * مزامنة تفاضلية: المكتب بيدعم ?since= من زمان، بس الواجهة كانت بتسحب النسخة
 * الكاملة كل مرة — وكل 10 ثواني كمان. على بيانات الموبايل ده كان بطيء جدًا
 * لأن كل سحبة بتنزّل نفس الحجم. المؤشر بيتقدّم بعد كل سحبة ناجحة، مع تأخير
 * 5 دقايق (المكتب نفسه بيوسّع النافذة) عشان ما نضيّعش تعديل بسبب فرق ساعة.
 */
const SYNC_CURSOR_KEY = STORAGE_KEYS.syncCursor;

// صفوف عدّلها المستخدم على الجهاز ومستنية اعتماد المكتب (بالمعرّف).
// بتتشال لما المكتب يرجّع نسخة مختلفة عن اللي معانا — يعني حسمها.
const PENDING_ROWS_KEY = 'legalai_pending_rows';

function readPendingRows(): Set<string> {
  try {
    const raw = readOfficeCache(PENDING_ROWS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.map(String) : []);
  } catch (err) {
    // قائمة المنتظر مش مقروءة: بنكمل بلا حماية وبنقولها، مش بنسكت.
    console.warn('[sync] pending rows unreadable:', String(err));
    return new Set();
  }
}

function writePendingRows(ids: Set<string>): void {
  try {
    writeOfficeCache(PENDING_ROWS_KEY, JSON.stringify([...ids]));
  } catch (err) {
    console.warn('[sync] could not record pending rows:', String(err));
  }
}
// مؤشر السحب بيتأخر ثواني بس (كان 5 دقايق): التأخير الكبير كان بيخلّي كل
// دورة تعيد سحب كل اللي اتحرك في آخر 5 دقايق، فالمزامنة تاخد 9 ثواني كل مرة.
const SYNC_CURSOR_LAG_MS = 30 * 1000;

function syncPullUrl(forceFull = false): string {
  if (forceFull) return '/api/sync';
  try {
    const cursor = localStorage.getItem(SYNC_CURSOR_KEY) || '';
    if (!cursor) return '/api/sync';
    return `/api/sync?since=${encodeURIComponent(cursor)}`;
  } catch {
    return '/api/sync';
  }
}

function advanceSyncCursor(): void {
  try {
    localStorage.setItem(SYNC_CURSOR_KEY, new Date(Date.now() - SYNC_CURSOR_LAG_MS).toISOString());
  } catch {
    /* التخزين مش متاح: نفضل على السحب الكامل */
  }
}


/**
 * تحويل آمن لـJSON: بيمنع اللف على مراجع داخلية (circular) اللي بيخلّي
 * JSON.stringify يرمي «Maximum call stack size exceeded» في نص المزامنة.
 */
/**
 * مؤشر مرحلة المزامنة: بيتحدّث قبل كل خطوة، ولو حصل خطأ (حتى تعمّق مكدس)
 * الرسالة بتقول المرحلة ونوع السجل اللي وقعنا فيه — مش «فشلت المزامنة» وبس.
 */
let currentSyncStage = 'بدء المزامنة';
function markSyncStage(stage: string): void {
  currentSyncStage = stage;
  currentSyncRecordId = '';
}
function readSyncStage(): string {
  return currentSyncStage;
}

/** آخر سجل بنشتغل عليه — بيظهر في رسالة الفشل لو وقعنا جوّه سجل معيّن. */
let currentSyncRecordId = '';
function markSyncRecord(id: unknown): void {
  currentSyncRecordId = id ? String(id) : '';
}
function readSyncRecord(): string {
  return currentSyncRecordId;
}

const SYNC_JSON_MAX_DEPTH = 6;

/** تحويل آمن لحمولة المزامنة: بيشيل المراجع الدائرية تمامًا. */
function toWireJson(value: any): string {
  const seen = new WeakSet<object>();
  const stack: any[] = [];
  try {
    return JSON.stringify(value, function (this: any, _key, val) {
      if (val && typeof val === 'object') {
        // مرجع مكرر (دائري) → يتشال
        if (seen.has(val as object)) return undefined;
        seen.add(val as object);
        // عمق الشجرة: بنحتفظ بسلسلة الحاويات الحالية، وأي فرع أعمق من الحد بيتشال.
        while (stack.length > 0 && stack[stack.length - 1] !== this) stack.pop();
        stack.push(val);
        if (stack.length > SYNC_JSON_MAX_DEPTH) {
          stack.pop();
          return undefined;
        }
      }
      return val;
    });
  } catch {
    // آخر خط دفاع: لو التحويل فشل بأي شكل، منبعتش حاجة بتكسر المزامنة.
    return '{}';
  }
}

/** ملخص لكل نوع سجل في رد المكتب: عشان المزامنة تقول إيه اللي وصل وإيه اللي لأ. */
const ENTITY_LABELS: Record<string, string> = {
  clients: 'موكلين',
  cases: 'قضايا',
  sessions: 'جلسات',
  hearings: 'جلسات',
  notes: 'ملاحظات',
  documents: 'مستندات',
  executions: 'إعلانات',
  borrowings: 'إعارة',
  reviewCases: 'قيد الاطلاع',
  financeTransactions: 'مالية',
  archive: 'أرشيف',
  audio_notes: 'ملاحظات صوتية',
};

function summarizePayload(payload: any): { text: string; total: number } {
  if (!payload || typeof payload !== 'object') return { text: '', total: 0 };
  const parts: string[] = [];
  let total = 0;
  for (const [key, label] of Object.entries(ENTITY_LABELS)) {
    const list = (payload as any)[key];
    if (Array.isArray(list) && list.length > 0) {
      parts.push(`${label} ${list.length}`);
      total += list.length;
    }
  }
  return { text: parts.join('، '), total };
}

interface UseOfficeSyncEngineOptions {
  clientsBasePath?: string;
  applyRendererSettings: (value: any, options?: { forceReplace?: boolean }) => boolean;
  desktopStorageHydratedRef: React.MutableRefObject<boolean>;
  rendererSettingsRef: React.MutableRefObject<any>;
  casesRef: React.MutableRefObject<CaseItem[]>;
  clientsRef: React.MutableRefObject<Client[]>;
  sessionsRef: React.MutableRefObject<Session[]>;
  executionsRef: React.MutableRefObject<ExecutionItem[]>;
  borrowingsRef: React.MutableRefObject<BorrowItem[]>;
  notesRef: React.MutableRefObject<NoteItem[]>;
  audioNotesRef?: React.MutableRefObject<AudioNoteItem[]>;
  reviewCasesRef: React.MutableRefObject<ReviewCaseItem[]>;
  financeRef: React.MutableRefObject<FinanceTransaction[]>;
  phoneDocumentsRef?: React.MutableRefObject<DocumentItem[]>;
  scannedCaseDocumentsRef?: React.MutableRefObject<DocumentItem[]>;
  setCases: React.Dispatch<React.SetStateAction<CaseItem[]>>;
  setClients: React.Dispatch<React.SetStateAction<Client[]>>;
  setSessions: React.Dispatch<React.SetStateAction<Session[]>>;
  setExecutions: React.Dispatch<React.SetStateAction<ExecutionItem[]>>;
  setBorrowings: React.Dispatch<React.SetStateAction<BorrowItem[]>>;
  setNotes: React.Dispatch<React.SetStateAction<NoteItem[]>>;
  setAudioNotes?: React.Dispatch<React.SetStateAction<AudioNoteItem[]>>;
  setReviewCases: React.Dispatch<React.SetStateAction<ReviewCaseItem[]>>;
  setFinanceTransactions: React.Dispatch<React.SetStateAction<FinanceTransaction[]>>;
  setPhoneDocuments?: React.Dispatch<React.SetStateAction<DocumentItem[]>>;
  setScannedCaseDocuments?: React.Dispatch<React.SetStateAction<DocumentItem[]>>;
  setActiveTab: React.Dispatch<React.SetStateAction<TabId>>;
  onSnapshotPushRef: React.MutableRefObject<((override?: SnapshotOverride, options?: { strict?: boolean }) => Promise<void>) | null>;
  showToast: (msg: string) => void;
}

/** كل نداء مزامنة يحمل هوية هذا الجهاز، فيعرف المكتب من هو ومن أي فرع. */
function syncAuthHeaders(): Record<string, string> {
  // الهوية + قناة الفرز بتاعة دور الجهاز. المكتب هو اللي بيتحقق منها.
  return { ...hubHeaders(readHubIdentity()), ...deviceChannelHeaders() };
}

/**
 * جهاز موبايل غير مربوط: يعمل محلياً فقط. لا نداءات للمكتب ولا رسائل خطأ —
 * أول ما يتربط يصبح عنده توكن ويبدأ التزامن بهويته.
 */
function isUnpairedNativeDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const isElectronDesktop = Boolean((window as any).electronAPI?.isElectron || (window as any).electronAPI?.getAllData);
  if (isElectronDesktop) return false;
  if (!isNativeShell()) return false;
  return !readHubIdentity()?.token;
}

export interface OfficeSyncStep {
  at: string;
  ms: number;
  status: number;
  ok: boolean;
  detail: string;
}
export type OfficeSyncReport = Partial<Record<'read' | 'write', OfficeSyncStep>>;

export function useOfficeSyncEngine({
  applyRendererSettings,
  desktopStorageHydratedRef,
  rendererSettingsRef,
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
  setCases,
  setClients,
  setSessions,
  setExecutions,
  setBorrowings,
  setNotes,
  setAudioNotes,
  setReviewCases,
  setFinanceTransactions,
  setPhoneDocuments,
  setScannedCaseDocuments,
  setActiveTab,
  onSnapshotPushRef,
  showToast,
}: UseOfficeSyncEngineOptions) {
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'offline' | 'error'>('idle');
  // حالة الرفع منفصلة عن حالة السحب: بيانات نزلت صح مايصحّش تتعرض كفشل مزامنة.
  const [pushPending, setPushPending] = useState(false);
  // صفوف رفضها المكتب: بترجع لقيمة المكتب أول سحب بعد الرفض، مش تفضل بقيمة مرفوضة.
  const forcedOfficeIdsRef = useRef<Set<string>>(new Set());
  const [pushPendingMessage, setPushPendingMessage] = useState('');
  // عدد السجلات اللي مستنية تطلع للمكتب — بيظهر للجهاز بدل حالة مبهمة.
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  // حارس ضد تكرار الفشل: بعد 3 محاولات فاشلة متتالية بنوقف المحاولة التلقائية
  // 5 دقايق بدل ما نلف في حلقة، والرسالة بتقول السبب الحقيقي.
  const syncFailureStreakRef = React.useRef(0);
  const syncPausedUntilRef = React.useRef(0);
  // لسه ما وصلناش سجلات من المكتب في الجلسة دي: الشاشة بتقول «بيجهّز» بدل ما تبان
  // مكتب فاضي (الفرق بين «بيحمّل» و«بياناتك ضاعت»).
  const [firstLoadPending, setFirstLoadPending] = React.useState(true);
  // سبب آخر فشل مزامنة — بيظهر للمستخدم بدل ما يشوف «مشكلة في المزامنة» وبس.
  const [syncErrorDetail, setSyncErrorDetail] = useState<string>(() => {
    try {
      return readOfficeCache(STORAGE_KEYS.lastSyncError) || '';
    } catch {
      return '';
    }
  });
  // نوع العطل: عشان الرسالة تقول السبب الحقيقي (نت مقطوع/المكتب مقفول/ربط مرفوض/خطأ سيرفر)
  // بدل بار أحمر عام واقف من غير تفسير.
  const [syncErrorKind, setSyncErrorKind] = useState<SyncFailureKind | null>(null);
  const rememberSyncError = React.useCallback((message: string) => {
    const text = String(message || '').trim();
    setSyncErrorDetail(text);
    try {
      if (text) localStorage.setItem(STORAGE_KEYS.lastSyncError, text);
      else removeOfficeCache(STORAGE_KEYS.lastSyncError);
    } catch {
      /* التخزين مش متاح */
    }
  }, []);
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(() => {
    return readOfficeCache(STORAGE_KEYS.lastSyncTime) || null;
  });
  const uploadKey = () => {
    const deviceId = readHubIdentity()?.deviceId;
    const uid = readLiveProfile()?.uid;
    return deviceId && uid ? `legalai_last_successful_upload:${deviceId}:${uid}` : '';
  };
  const [officeSyncReport, setOfficeSyncReport] = useState<OfficeSyncReport>({});
  const recordOfficeStep = useCallback((step: 'read' | 'write', start: number, status: number, ok: boolean, detail: string) => {
    setOfficeSyncReport(prev => ({ ...prev, [step]: { at: new Date().toISOString(), ms: Date.now() - start, status, ok, detail } }));
  }, []);
  const readOfficeSnapshot = useCallback(async () => {
    const started = Date.now();
    let status = 0;
    try {
      const body = await requestOfficeSync('/api/sync', { headers: syncAuthHeaders() }, fetch, meta => { status = meta.status; });
      const rows = (key: string) => Array.isArray(body[key]) ? body[key].length : 0;
      recordOfficeStep('read', started, status, true, `الموكلون: ${rows('clients')}، القضايا: ${rows('cases')}، الجلسات: ${rows('sessions')}، المالية: ${rows('financeTransactions')}`);
      return body;
    } catch (error) {
      recordOfficeStep('read', started, error instanceof OfficeSyncError ? error.status : status, false, 'قراءة مخزن المكتب ما كملتش.');
      throw error;
    }
  }, [recordOfficeStep]);
  const [lastUpload, setLastUpload] = useState<{ key: string; at: string } | null>(null);
  const activeUploadKey = uploadKey();
  const lastSuccessfulUploadAt = activeUploadKey
    ? (lastUpload?.key === activeUploadKey ? lastUpload.at : readOfficeCache(activeUploadKey))
    : null;
  const [autoPullSecondsLeft, setAutoPullSecondsLeft] = useState<number>(20);
  // فترة السحب التلقائي بتتباعد لما مفيش جديد: 20 → 40 → 80 → 120 ثانية كحد أقصى.
  // كل دورة بترجع 20 تاني أول ما يوصل أي سجل أو المستخدم يعمل مزامنة يدوية.
  // السبب: دورة كل 20 ثانية بلا توقف بتاكل بطارية التليفون على الفاضي.
  const autoPullIntervalRef = useRef<number>(20);
  const [isPullingNow, setIsPullingNow] = useState(false);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApprovalItem[]>([]);
  const pendingMeshApprovalsCount = pendingApprovals.length;

  const isSyncInFlightRef = useRef(false);

  const ingestIncomingOfficeData = useCallback(
    (rawPayload: any, options?: { notifyOnNew?: boolean; sourceHint?: 'mobile' | 'desktop' }) => {
    // صف عدّله المستخدم على الجهاز ولسه المكتب مااعتمدهوش: بنحتفظ بنسخته قبل
    // الدمج، ونرجّعه بعد الدمج — السحب مايغطّيش شغل لسه مستني اعتماد.
    const pendingRows = readPendingRows();
    const pendingSnapshot = new Map<string, any>();
    if (pendingRows.size > 0) {
      for (const ref of [casesRef, clientsRef, sessionsRef, executionsRef, borrowingsRef, notesRef, financeRef, reviewCasesRef]) {
        for (const row of (ref?.current as any[]) || []) {
          if (row && pendingRows.has(String(row.id))) pendingSnapshot.set(String(row.id), row);
        }
      }
    }
      if (!rawPayload || typeof rawPayload !== 'object') return 0;
      markSyncStage('قراءة البيانات الواردة');
      let d = rawPayload.payload || rawPayload.data || rawPayload.serverData || rawPayload;
      if (!d || typeof d !== 'object') return 0;

      // السحب محكوم بالصلاحيات الحيّة: نوع سجل شاشته مقفولة ما بينزلش الجهاز.
      try {
        const scope = filterSyncPayloadForProfile(d, readLiveProfile());
        d = scope.payload;
        recordScopeAudit('pull', scope);
      } catch {
        /* لو تعذّر قراءة الصلاحيات: نكمّل بالـpayload زي ما هو */
      }

      const rawIncomingDeletes: Record<string, any> = {
        ...(typeof (d.deletedIds || rawPayload.deletedIds || d.tombstones || rawPayload.tombstones) === 'object'
          ? (d.deletedIds || rawPayload.deletedIds || d.tombstones || rawPayload.tombstones)
          : {}),
      };

      const collectFlagDeletes = (items: any, entityType: string) => {
        if (!Array.isArray(items)) return;
        for (const item of items) {
          if (item && item.id && (item.isDeleted === true || item.is_deleted === true)) {
            const ms = toEpochMs(item.deletedAt ?? item.deleted_at ?? item.updatedAt ?? item.updated_at, Date.now());
            rawIncomingDeletes[String(item.id)] = {
              id: String(item.id),
              type: entityType,
              deletedAt: new Date(ms).toISOString(),
            };
          }
        }
      };

      const collectDeletedArrays = (arr: any, entityType: string) => {
        if (!Array.isArray(arr)) return;
        for (const entry of arr) {
          const id = typeof entry === 'string' ? entry : String(entry?.id || entry?.uuid || '');
          if (!id) continue;
          const ms =
            typeof entry === 'object' && entry !== null
              ? toEpochMs(entry.deletedAt ?? entry.deleted_at ?? entry.updatedAt ?? entry.updated_at, Date.now())
              : Date.now();
          rawIncomingDeletes[id] = {
            id,
            type: entityType,
            deletedAt: new Date(ms).toISOString(),
          };
        }
      };

      collectFlagDeletes(d.cases, 'case');
      collectFlagDeletes(d.clients, 'client');
      collectFlagDeletes(d.sessions || d.hearings, 'session');
      collectFlagDeletes(d.documents, 'document');
      collectFlagDeletes(d.archive || d.archive_list, 'archive');
      collectFlagDeletes(d.executions || d.legal_actions || d.legalActions, 'execution');
      collectFlagDeletes(d.borrowings || d.document_loans || d.documentLoans, 'borrow');
      collectFlagDeletes(d.notes || d.notebook_notes || d.notebookNotes, 'note');
      collectFlagDeletes(d.audio_notes || d.audioNotes, 'audio_note');
      collectFlagDeletes(d.reviewCases || d.review_cases, 'review_case');
      collectFlagDeletes(d.expenses || d.financeTransactions || d.field_expenses || d.fieldExpenses, 'finance');

      collectDeletedArrays(d.deleted_cases || d.deletedCases, 'case');
      collectDeletedArrays(d.deleted_clients || d.deletedClients, 'client');
      collectDeletedArrays(d.deleted_hearings || d.deletedHearings || d.deleted_sessions || d.deletedSessions, 'session');
      collectDeletedArrays(d.deleted_documents || d.deletedDocuments, 'document');
      collectDeletedArrays(d.deleted_archive || d.deletedArchive, 'archive');
      collectDeletedArrays(d.deleted_legal_actions || d.deletedLegalActions || d.deleted_executions || d.deletedExecutions, 'execution');
      collectDeletedArrays(d.deleted_document_loans || d.deletedDocumentLoans || d.deleted_borrowings || d.deletedBorrowings, 'borrow');
      collectDeletedArrays(d.deleted_notebook_notes || d.deletedNotebookNotes || d.deleted_notes || d.deletedNotes, 'note');
      collectDeletedArrays(d.deleted_audio_notes || d.deletedAudioNotes, 'audio_note');
      collectDeletedArrays(d.deleted_field_expenses || d.deletedFieldExpenses, 'field_expense');

      const isRestoredSnapshot = Boolean(rawPayload.restored);
      const incomingDeletedIds = rawIncomingDeletes;
      markSyncStage('تطبيق الحذف');
      const tombRes = isRestoredSnapshot
        ? { tombstones: replaceLocalTombstones(incomingDeletedIds), addedOrUpdatedCount: Object.keys(incomingDeletedIds).length }
        : recordRemoteTombstones(incomingDeletedIds);
      const tombstones = tombRes.tombstones;
      const sourceHint = options?.sourceHint;

      const isShadowedByTombstone = (item: any, expectedType?: string) => {
        if (!item || !item.id) return false;
        if (item.isDeleted === true || item.is_deleted === true) return true;
        const tomb = tombstones[item.id];
        if (!tomb) return false;
        const tombType = String(tomb.type || '').toLowerCase();
        if (expectedType && tombType && tombType !== 'record') {
          const aliases: Record<string, string[]> = {
            session: ['session', 'hearing'], hearing: ['session', 'hearing'],
            execution: ['execution', 'legal_action'], legal_action: ['execution', 'legal_action'],
            borrow: ['borrow', 'document_loan'], document_loan: ['borrow', 'document_loan'],
            note: ['note', 'notebook_note'], notebook_note: ['note', 'notebook_note'],
            expense: ['expense', 'finance', 'field_expense', 'field_expenses'],
            finance: ['expense', 'finance', 'field_expense', 'field_expenses'],
            field_expense: ['expense', 'finance', 'field_expense', 'field_expenses'],
          };
          if (!(aliases[expectedType] || [expectedType]).includes(tombType)) return false;
        }
        return toEpochMs(tomb.deletedAt, 0) >= toEpochMs(item.updatedAt ?? item.updated_at, 0);
      };

      const filterAllowed = (items: any[], expectedType?: string) =>
        items.filter((item) => {
          if (!item || !item.id) return false;
          if (item.isDeleted === true || item.is_deleted === true) return false;
          if (item.approval_status === 'pending_review' || item.approval_status === 'rejected') return false;
          return !isShadowedByTombstone(item, expectedType);
        });

      const rawExecutionsArr = Array.isArray(d.executions)
        ? d.executions
        : Array.isArray(d.legal_actions)
        ? d.legal_actions
        : Array.isArray(d.legalActions)
        ? d.legalActions
        : undefined;

      const rawBorrowsArr = Array.isArray(d.borrowings)
        ? d.borrowings
        : Array.isArray(d.document_loans)
        ? d.document_loans
        : Array.isArray(d.documentLoans)
        ? d.documentLoans
        : undefined;

      const rawNotesArr = Array.isArray(d.notes)
        ? d.notes
        : Array.isArray(d.notebook_notes)
        ? d.notebook_notes
        : Array.isArray(d.notebookNotes)
        ? d.notebookNotes
        : undefined;

      const rawAudioNotesArr = Array.isArray(d.audio_notes)
        ? d.audio_notes
        : Array.isArray(d.audioNotes)
        ? d.audioNotes
        : undefined;

      const rawDocumentsArr = Array.isArray(d.documents) ? d.documents : undefined;
      const rawArchiveArr = Array.isArray(d.archive)
        ? d.archive
        : Array.isArray(d.archive_list)
        ? d.archive_list
        : undefined;

      const rawFieldExpensesArr = Array.isArray(d.field_expenses)
        ? d.field_expenses
        : Array.isArray(d.fieldExpenses)
        ? d.fieldExpenses
        : undefined;

      let changedCount = 0;
      const rawIncomingRendererSettings = d.settings?.renderer_state || d.applicationSettings || {
        profile: d.profile,
        clientAgreedFees: d.clientAgreedFees,
        clientSettlements: d.clientSettlements,
      };
      const incomingRendererSettings = isRestoredSnapshot
        ? rawIncomingRendererSettings
        : (() => {
            if (!rawIncomingRendererSettings || typeof rawIncomingRendererSettings !== 'object') return rawIncomingRendererSettings;
            const syncableSettings = { ...rawIncomingRendererSettings };
            delete syncableSettings.clientAgreedFees;
            delete syncableSettings.clientSettlements;
            return syncableSettings;
          })();
      if (applyRendererSettings(incomingRendererSettings, { forceReplace: isRestoredSnapshot })) changedCount += 1;

      if (isRestoredSnapshot) {
        const nextCases = sortByUpdatedDesc(
          filterAllowed(Array.isArray(d.cases) ? d.cases : [], 'case').map((raw) => normalizeCaseRecord(raw))
        );
        casesRef.current = nextCases;
        setCases(nextCases);
        writeOfficeCache('pro_cases', nextCases);

        const nextClients = sortByUpdatedDesc(
          filterAllowed(Array.isArray(d.clients) ? d.clients : [], 'client').map((raw) => normalizeClientRecord(raw))
        );
        clientsRef.current = nextClients;
        setClients(nextClients);
        writeOfficeCache('pro_clients', nextClients);

        const incomingSessionsArr = Array.isArray(d.sessions)
          ? d.sessions
          : Array.isArray(d.hearings)
          ? d.hearings
          : [];
        const nextSessions = sortSessionsByDateDesc(
          filterAllowed(incomingSessionsArr, 'session').map((raw) => normalizeSessionRecord(raw, nextCases))
        );
        sessionsRef.current = nextSessions;
        setSessions(nextSessions);
        writeOfficeCache('pro_sessions', nextSessions);

        const restoredDocs = sortByUpdatedDesc([
          ...filterAllowed(rawDocumentsArr || [], 'document')
            .map((raw) => normalizeDocumentRecord(raw, sourceHint))
            .filter((x): x is DocumentItem => Boolean(x)),
          ...filterAllowed(rawArchiveArr || [], 'archive')
            .map((raw) => normalizeArchiveRecord(raw, sourceHint))
            .filter((x): x is DocumentItem => Boolean(x)),
        ]);
        if (phoneDocumentsRef && setPhoneDocuments) {
          phoneDocumentsRef.current = restoredDocs;
          setPhoneDocuments(restoredDocs);
          writeOfficeCache('pro_phone_documents', restoredDocs);
        }

        const nextExecs = sortByUpdatedDesc(
          filterAllowed(rawExecutionsArr || [], 'execution')
            .map((raw) => normalizeExecutionRecord(raw, sourceHint))
            .filter((x): x is ExecutionItem => Boolean(x))
        );
        executionsRef.current = nextExecs;
        setExecutions(nextExecs);
        writeOfficeCache('pro_execution', nextExecs);

        const nextBorrows = sortByUpdatedDesc(
          filterAllowed(rawBorrowsArr || [], 'borrow')
            .map((raw) => normalizeBorrowRecord(raw, sourceHint))
            .filter((x): x is BorrowItem => Boolean(x))
        );
        borrowingsRef.current = nextBorrows;
        setBorrowings(nextBorrows);
        writeOfficeCache('pro_borrowing', nextBorrows);

        const nextNotes = sortByUpdatedDesc(
          filterAllowed(rawNotesArr || [], 'note')
            .filter((raw) => raw?.attach_to_desktop_notebook !== false && raw?.attachToDesktopNotebook !== false)
            .map((raw) => normalizeNoteRecord(raw, sourceHint))
            .filter((x): x is NoteItem => Boolean(x))
        );
        notesRef.current = nextNotes;
        setNotes(nextNotes);
        writeOfficeCache('pro_notes', nextNotes);

        const nextAudioNotes = sortByUpdatedDesc(
          filterAllowed(rawAudioNotesArr || [], 'audio_note')
            .map((raw) => normalizeAudioNoteRecord(raw, sourceHint))
            .filter((x): x is AudioNoteItem => Boolean(x))
        );
        if (audioNotesRef && setAudioNotes) {
          audioNotesRef.current = nextAudioNotes;
          setAudioNotes(nextAudioNotes);
          writeOfficeCache('pro_audio_notes', nextAudioNotes);
        }

        const rawRestoredReview = Array.isArray(d.reviewCases)
          ? d.reviewCases
          : Array.isArray(d.review_cases)
          ? d.review_cases
          : [];
        const nextReviewCases = sortByUpdatedDesc(
          filterAllowed(rawRestoredReview, 'review_case')
            .map((raw) => normalizeReviewCaseRecord(raw, sourceHint))
            .filter((x): x is ReviewCaseItem => Boolean(x))
        );
        reviewCasesRef.current = nextReviewCases;
        setReviewCases(nextReviewCases);
        writeOfficeCache('pro_review_cases', nextReviewCases);

        const rawRestoredFinance = Array.isArray(d.financeTransactions)
          ? d.financeTransactions
          : Array.isArray(d.finance_transactions)
          ? d.finance_transactions
          : Array.isArray(d.expenses)
          ? d.expenses
          : [];
        const restoredFieldExpenses = filterAllowed(rawFieldExpensesArr || [], 'expense')
          .map((raw) => normalizeFieldExpenseRecord(raw, 'mobile'))
          .filter((x): x is FinanceTransaction => Boolean(x));
        // نفس حارس الاتجاه اللي بيتطبق على الوارد من المكتب، بيتطبق هنا كمان
        // على اللي جاي من قاعدة بيانات الجهاز — عشان ما تظهرش لحظة واحدة
        // بأرقام غلط (كل حاجة مصروف ونقص في الخزنة) قبل ما تتصحح.
        const previousFinanceById = new Map(
          (Array.isArray(financeRef.current) ? financeRef.current : []).map((row: any) => [String(row?.id || ''), row])
        );
        const guardFinanceDirection = (rows: any[]) =>
          rows.map((row: any) => {
            if (!row || typeof row !== 'object') return row;
            const prev = previousFinanceById.get(String(row.id || ''));
            const prevType = String((prev as any)?.type || '');
            const rowType = String(row.type || '');
            if ((prevType === 'income' || prevType === 'expense') && rowType !== prevType) {
              return { ...row, type: prevType };
            }
            if (String(row.scope || '') === 'field' && rowType !== 'expense') {
              return { ...row, type: 'expense' };
            }
            return row;
          });
        const nextFinance = sortByUpdatedDesc([
          ...guardFinanceDirection(filterAllowed(rawRestoredFinance, 'expense')),
          ...guardFinanceDirection(restoredFieldExpenses),
        ]);
        financeRef.current = nextFinance;
        setFinanceTransactions(nextFinance);
        writeOfficeCache('pro_finance_transactions', nextFinance);

        const nowStr = formatTime(Date.now());
        setLastSyncTime(nowStr);
        localStorage.setItem(STORAGE_KEYS.lastSyncTime, nowStr);
        return nextCases.length + nextClients.length + nextSessions.length + nextFinance.length + nextAudioNotes.length + 1;
      }

      // 1. Cases
      markSyncStage('دمج القضايا');
      const incomingCasesRaw = Array.isArray(d.cases) ? d.cases : [];
      let latestCasesSnapshot = casesRef.current;
      if (incomingCasesRaw.length > 0) {
        const res = mergeSortedLists(
          casesRef.current.map((c) => normalizeCaseRecord(c)),
          filterAllowed(incomingCasesRaw, 'case'),
          (raw) => normalizeCaseRecord(raw, sourceHint),
          sortByUpdatedDesc
        );
        const pruned = res.merged.filter((item) => !isShadowedByTombstone(item, 'case'));
        const prunedAny = pruned.length !== res.merged.length;
        if (res.hasChanges || prunedAny) {
          latestCasesSnapshot = pruned;
          casesRef.current = pruned;
          setCases(pruned);
          writeOfficeCache('pro_cases', pruned);
          changedCount += res.addedCount + res.updatedCount + (prunedAny ? res.merged.length - pruned.length : 0);
        }
      } else if (tombRes.addedOrUpdatedCount > 0 || (incomingDeletedIds && Object.keys(incomingDeletedIds).length > 0)) {
        const pruned = casesRef.current.filter((item) => !isShadowedByTombstone(item, 'case'));
        if (pruned.length !== casesRef.current.length) {
          changedCount += casesRef.current.length - pruned.length;
          latestCasesSnapshot = pruned;
          casesRef.current = pruned;
          setCases(pruned);
          writeOfficeCache('pro_cases', pruned);
        }
      }

      // 2. Clients
      markSyncStage('دمج الموكلين');
      const incomingClientsRaw = Array.isArray(d.clients) ? d.clients : [];
      if (incomingClientsRaw.length > 0) {
        const res = mergeSortedLists(
          clientsRef.current.map((c) => normalizeClientRecord(c)),
          filterAllowed(incomingClientsRaw, 'client'),
          (raw) => normalizeClientRecord(raw, sourceHint),
          sortByUpdatedDesc
        );
        const pruned = res.merged.filter((item) => !isShadowedByTombstone(item, 'client'));
        const prunedAny = pruned.length !== res.merged.length;
        if (res.hasChanges || prunedAny) {
          clientsRef.current = pruned;
          setClients(pruned);
          writeOfficeCache('pro_clients', pruned);
          changedCount += res.addedCount + res.updatedCount + (prunedAny ? res.merged.length - pruned.length : 0);
        }
      } else if (tombRes.addedOrUpdatedCount > 0 || (incomingDeletedIds && Object.keys(incomingDeletedIds).length > 0)) {
        const pruned = clientsRef.current.filter((item) => !isShadowedByTombstone(item, 'client'));
        if (pruned.length !== clientsRef.current.length) {
          changedCount += clientsRef.current.length - pruned.length;
          clientsRef.current = pruned;
          setClients(pruned);
          writeOfficeCache('pro_clients', pruned);
        }
      }

      // 3. Sessions
      markSyncStage('دمج الجلسات');
      const incomingSessionsRaw = Array.isArray(d.sessions)
        ? d.sessions
        : Array.isArray(d.hearings)
        ? d.hearings
        : [];
      if (incomingSessionsRaw.length > 0) {
        const res = mergeSortedLists(
          sessionsRef.current.map((s) => normalizeSessionRecord(s, latestCasesSnapshot)),
          filterAllowed(incomingSessionsRaw, 'session'),
          (raw) => normalizeSessionRecord(raw, latestCasesSnapshot, sourceHint),
          sortSessionsByDateDesc
        );
        const pruned = res.merged.filter((item) => !isShadowedByTombstone(item, 'session'));
        const prunedAny = pruned.length !== res.merged.length;
        if (res.hasChanges || prunedAny) {
          sessionsRef.current = pruned;
          setSessions(pruned);
          writeOfficeCache('pro_sessions', pruned);
          changedCount += res.addedCount + res.updatedCount + (prunedAny ? res.merged.length - pruned.length : 0);
        }
      } else if (tombRes.addedOrUpdatedCount > 0 || (incomingDeletedIds && Object.keys(incomingDeletedIds).length > 0)) {
        const pruned = sessionsRef.current.filter((item) => !isShadowedByTombstone(item, 'session'));
        if (pruned.length !== sessionsRef.current.length) {
          changedCount += sessionsRef.current.length - pruned.length;
          sessionsRef.current = pruned;
          setSessions(pruned);
          writeOfficeCache('pro_sessions', pruned);
        }
      }

      // 4. Synced Documents & Archive
      if (phoneDocumentsRef && setPhoneDocuments) {
        markSyncStage('دمج المستندات');
      // حارس: مستند واحد بايظ مايوقفش المزامنة كلها ولا يمنع باقي الأنواع.
      try {
      const normalizedIncomingDocs = [
          ...filterAllowed(rawDocumentsArr || [], 'document')
            .map((raw) => normalizeDocumentRecord(raw, sourceHint))
            .filter((x): x is DocumentItem => Boolean(x)),
          ...filterAllowed(rawArchiveArr || [], 'archive')
            .map((raw) => normalizeArchiveRecord(raw, sourceHint))
            .filter((x): x is DocumentItem => Boolean(x)),
        ];
        if (normalizedIncomingDocs.length > 0 || tombRes.addedOrUpdatedCount > 0) {
          const prevLen = phoneDocumentsRef.current.length;
          const resDocs = mergeWithOptimisticLocking(
            phoneDocumentsRef.current,
            normalizedIncomingDocs.length > 0 ? normalizedIncomingDocs : undefined,
            'document'
          );
          if (resDocs.hasChanges) {
            const sortedDocs = sortByUpdatedDesc(resDocs.merged);
            phoneDocumentsRef.current = sortedDocs;
            setPhoneDocuments(sortedDocs);
            writeOfficeCache('pro_phone_documents', sortedDocs);
            changedCount += Math.max(1, Math.abs(sortedDocs.length - prevLen));
          }
        }
      } catch (docError) {
        console.warn('Document merge failed, continuing with the rest:', docError);
      }
      }
      if (scannedCaseDocumentsRef && setScannedCaseDocuments && tombRes.addedOrUpdatedCount > 0) {
        const prunedScanned = scannedCaseDocumentsRef.current.filter((item) => !isShadowedByTombstone(item, 'document'));
        if (prunedScanned.length !== scannedCaseDocumentsRef.current.length) {
          scannedCaseDocumentsRef.current = prunedScanned;
          setScannedCaseDocuments(prunedScanned);
          writeOfficeCache(STORAGE_KEYS.scannedCaseDocuments, prunedScanned);
          changedCount += 1;
        }
      }

      // 5. Executions, Borrowings, Notes, Audio Notes, Review Cases, Finance / Field Expenses
      markSyncStage('دمج الإعلانات والتنفيذ');
      const incomingExecsRaw = rawExecutionsArr
        ? filterAllowed(rawExecutionsArr, 'execution')
            .map((raw) => normalizeExecutionRecord(raw, sourceHint))
            .filter((x): x is ExecutionItem => Boolean(x))
        : undefined;
      if ((incomingExecsRaw && incomingExecsRaw.length > 0) || tombRes.addedOrUpdatedCount > 0) {
        const prevLen = executionsRef.current.length;
        const resExec = mergeWithOptimisticLocking(executionsRef.current, incomingExecsRaw, 'execution');
        if (resExec.hasChanges) {
          executionsRef.current = resExec.merged;
          setExecutions(resExec.merged);
          writeOfficeCache('pro_execution', resExec.merged);
          changedCount += Math.max(1, Math.abs(resExec.merged.length - prevLen));
        }
      }

      const incomingBorrowsRaw = rawBorrowsArr
        ? filterAllowed(rawBorrowsArr, 'borrow')
            .map((raw) => normalizeBorrowRecord(raw, sourceHint))
            .filter((x): x is BorrowItem => Boolean(x))
        : undefined;
      if ((incomingBorrowsRaw && incomingBorrowsRaw.length > 0) || tombRes.addedOrUpdatedCount > 0) {
        const prevLen = borrowingsRef.current.length;
        const resBorrow = mergeWithOptimisticLocking(borrowingsRef.current, incomingBorrowsRaw, 'borrow');
        if (resBorrow.hasChanges) {
          borrowingsRef.current = resBorrow.merged;
          setBorrowings(resBorrow.merged);
          writeOfficeCache('pro_borrowing', resBorrow.merged);
          changedCount += Math.max(1, Math.abs(resBorrow.merged.length - prevLen));
        }
      }

      markSyncStage('دمج الملاحظات');
      const incomingNotesRaw = rawNotesArr
        ? filterAllowed(rawNotesArr, 'note')
            .filter((raw) => raw?.attach_to_desktop_notebook !== false && raw?.attachToDesktopNotebook !== false)
            .map((raw) => normalizeNoteRecord(raw, sourceHint))
            .filter((x): x is NoteItem => Boolean(x))
        : undefined;
      if ((incomingNotesRaw && incomingNotesRaw.length > 0) || tombRes.addedOrUpdatedCount > 0) {
        const prevLen = notesRef.current.length;
        const resNotes = mergeWithOptimisticLocking(notesRef.current, incomingNotesRaw, 'note');
        if (resNotes.hasChanges) {
          notesRef.current = resNotes.merged;
          setNotes(resNotes.merged);
          writeOfficeCache('pro_notes', resNotes.merged);
          changedCount += Math.max(1, Math.abs(resNotes.merged.length - prevLen));
        }
      }

      if (audioNotesRef && setAudioNotes) {
        const incomingAudioRaw = rawAudioNotesArr
          ? filterAllowed(rawAudioNotesArr, 'audio_note')
              .map((raw) => normalizeAudioNoteRecord(raw, sourceHint))
              .filter((x): x is AudioNoteItem => Boolean(x))
          : undefined;
        if ((incomingAudioRaw && incomingAudioRaw.length > 0) || tombRes.addedOrUpdatedCount > 0) {
          const prevLen = audioNotesRef.current.length;
          const resAudio = mergeWithOptimisticLocking(audioNotesRef.current, incomingAudioRaw, 'audio_note');
          if (resAudio.hasChanges) {
            const sortedAudio = sortByUpdatedDesc(resAudio.merged);
            audioNotesRef.current = sortedAudio;
            setAudioNotes(sortedAudio);
            writeOfficeCache('pro_audio_notes', sortedAudio);
            changedCount += Math.max(1, Math.abs(sortedAudio.length - prevLen));
          }
        }
      }

      const rawReviewInput = Array.isArray(d.reviewCases)
        ? d.reviewCases
        : Array.isArray(d.review_cases)
        ? d.review_cases
        : undefined;
      markSyncStage('دمج قيد الاطلاع');
      const incomingReviewCasesRaw = rawReviewInput
        ? filterAllowed(rawReviewInput, 'review_case')
            .map((raw) => normalizeReviewCaseRecord(raw, sourceHint))
            .filter((x): x is ReviewCaseItem => Boolean(x))
        : undefined;
      if ((incomingReviewCasesRaw && incomingReviewCasesRaw.length > 0) || tombRes.addedOrUpdatedCount > 0) {
        const prevLen = reviewCasesRef.current.length;
        const resReview = mergeWithOptimisticLocking(
          reviewCasesRef.current,
          incomingReviewCasesRaw,
          'review_case'
        );
        if (resReview.hasChanges) {
          reviewCasesRef.current = resReview.merged;
          setReviewCases(resReview.merged);
          writeOfficeCache('pro_review_cases', resReview.merged);
          changedCount += Math.max(1, Math.abs(resReview.merged.length - prevLen));
        }
      }

      // مصروفات الميدان تفضل اتجاه واحد: من الجهاز للمكتب.
      const incomingFieldExpenses = sourceHint === 'mobile' && rawFieldExpensesArr
        ? filterAllowed(rawFieldExpensesArr, 'expense')
            .map((raw) => normalizeFieldExpenseRecord(raw, 'mobile', { forceExpense: true }))
            .filter((x): x is FinanceTransaction => Boolean(x))
        : [];
      // أما مالية المكتب وحسابات الموكلين فبتنزل للجهاز المربوط اللي حسابه بيفتح
      // شاشة المالية. قبل كده كان السحب مقفول تمامًا، فالتليفون (حتى لو مدير عام)
      // ما كانش بيشوف أي حركة مالية من المكتب.
      const rawFinanceSnapshot = Array.isArray(d.financeTransactions)
        ? d.financeTransactions
        : Array.isArray(d.finance_transactions)
        ? d.finance_transactions
        : Array.isArray(d.expenses)
        ? d.expenses
        : undefined;
      const canUseFinance = canAccessModule(readLiveProfile(), 'finance');
      const normalizeIncomingFinance = (raw: any) => {
        markSyncRecord(raw?.id || raw?.uuid);
        const normalized = normalizeFieldExpenseRecord(raw, sourceHint);
        if (!normalized) return null;
        // النوع مايتفرضش هنا: القرار كله في applyDirection بعد كده، عشان
        // يبقى فيه مكان واحد بيقرر اتجاه السجل.
        return normalized;
      };
      const incomingSnapshotFinance =
        canUseFinance && rawFinanceSnapshot
          ? filterAllowed(rawFinanceSnapshot, 'finance')
              .map(normalizeIncomingFinance)
              .filter((x): x is FinanceTransaction => Boolean(x))
          : [];
      markSyncStage('دمج المالية');
      // الاتجاه بيتقرر في مكان واحد (src/core/authority/merge.ts) — نفس القاعدة
      // اللي المكتب بيطبّقها: التصنيف هو الحقيقة، والمصروف الميداني مصروف دايمًا.
      // قبل كده كان فيه نسخة رابعة هنا بتخلّي نوع المكتب يكسب، فكان الجهاز
      // والمكتب ممكن يقرروا نفس السجل بطريقتين.
      const applyDirection = <T extends Record<string, any>>(rows: T[]): T[] =>
        (Array.isArray(rows) ? rows : []).map((row) => decideDirection(row) as T);
      // المصروفات اللي اتمسحت محليًا في المسحة الأسبوعية ما ترجعش تاني من السحب
      const mergedIncomingFinance = applyDirection(
        dropLocallyPurged([...incomingSnapshotFinance, ...incomingFieldExpenses]) as any[]
      );
      const localFinanceBeforeMerge = applyDirection(financeRef.current as any[]);
      financeApplyTrace.canUseFinance = canUseFinance;
      financeApplyTrace.payloadCount = incomingSnapshotFinance.length;
      financeApplyTrace.repairRan = incomingSnapshotFinance.length > 0;
      financeApplyTrace.repairedCount = localFinanceBeforeMerge.reduce(
        (count, row, index) => (row !== financeRef.current[index] ? count + 1 : count),
        0
      );
      if (mergedIncomingFinance.length > 0 || tombRes.addedOrUpdatedCount > 0) {
        // حارس: صف مالي واحد بايظ مايوقفش باقي المزامنة.
        try {
        const resFin = mergeWithOptimisticLocking(
          localFinanceBeforeMerge,
          mergedIncomingFinance.length > 0 ? mergedIncomingFinance : undefined,
          'finance'
        );
        const repairedTypes = localFinanceBeforeMerge.some((row, i) => row !== financeRef.current[i]);
        if (resFin.hasChanges || repairedTypes) {
          financeRef.current = resFin.merged;
          setFinanceTransactions(resFin.merged);
          writeOfficeCache('pro_finance_transactions', resFin.merged);
          changedCount += 1;
        }
        // حارس الاتجاه: المكتب عنده قبض والتليفون استلمه مصروف — الحالة اللي
        // حصلت فعلًا. الفحص على النوع اللي المكتب بعته، مش على عدد الصفوف،
        // عشان «استلم 13 صف» مش معناها إنه استلمهم صح.
        try {
          const directionOf = (row: any) => {
            const decided = decideDirection(row) as any;
            return String(decided?.type || '');
          };
          const officeIncome = incomingSnapshotFinance.filter((row) => directionOf(row) === 'income').length;
          const officeExpense = incomingSnapshotFinance.filter((row) => directionOf(row) === 'expense').length;
          const appliedIncome = resFin.merged.filter((row: any) => String(row?.type || '') === 'income').length;
          const appliedExpense = resFin.merged.filter((row: any) => String(row?.type || '') === 'expense').length;
          const unclassified = resFin.merged
            .filter((row: any) => row?.direction_unclassified === true)
            .map((row: any) => ({ id: String(row?.id || ''), category: String(row?.category || '') }));
          const parts: string[] = [];
          if (officeIncome > 0 && appliedIncome === 0) {
            parts.push(`المكتب فيه ${officeIncome} سند قبض والتليفون مسجلش ولا واحد منهم قبض`);
          } else if (officeIncome > appliedIncome) {
            parts.push(`المكتب فيه ${officeIncome} سند قبض والتليفون سجل ${appliedIncome} منهم بس`);
          }
          if (unclassified.length > 0) {
            const sample = unclassified.slice(0, 3).map((item) => `${item.id} (${item.category || 'بدون تصنيف'})`).join('، ');
            parts.push(`${unclassified.length} سجل مالي وصل من غير نوع ولا تصنيف معروف: ${sample}`);
          }
          financeApplyTrace.directionReport = {
            officeIncome, officeExpense, appliedIncome, appliedExpense, unclassified,
            problem: parts.join(' — '),
          };
          if (parts.length > 0) console.warn('[finance-direction]', financeApplyTrace.directionReport.problem);
        } catch (directionError) {
          financeApplyTrace.directionReport = {
            ...financeApplyTrace.directionReport,
            problem: `تعذر فحص اتجاه المالية: ${String((directionError as Error)?.message || directionError)}`,
          };
        }
        // نموذج واحد من الرد ومن الجهاز لنفس المعرّف: بيوضح لو النوع أو
        // وقت التحديث اختلفوا بين الاتنين.
        try {
          financeApplyTrace.mergedCount = resFin.merged.length;
          const samplePayload = incomingSnapshotFinance.find((r) => String((r as any)?.type || '') === 'income') ||
            incomingSnapshotFinance[0];
          if (samplePayload) {
            const sampleId = String((samplePayload as any)?.id || '');
            const localRow = resFin.merged.find((r) => String((r as any)?.id || '') === sampleId) as any;
            financeApplyTrace.sampleId = sampleId;
            financeApplyTrace.samplePayloadType = String((samplePayload as any)?.type || '');
            financeApplyTrace.sampleLocalType = String(localRow?.type || '');
            financeApplyTrace.samplePayloadUpdatedAt = String(
              (samplePayload as any)?.updated_at || (samplePayload as any)?.updatedAt || ''
            );
            financeApplyTrace.sampleLocalUpdatedAt = String(localRow?.updated_at || localRow?.updatedAt || '');
          }
        } catch {
          /* trace only */
        }
        } catch (financeError) {
          console.warn('Finance merge failed, continuing:', financeError);
        }
      }

      // الصفوف اللي المكتب رفضها: قيمة المكتب هي الصح، بنستبدلها في أول سحب.
      if (forcedOfficeIdsRef.current.size > 0) {
        const incomingById = new Map<string, any>();
        for (const list of [d.cases, d.clients, d.sessions, d.hearings, d.reviewCases]) {
          if (!Array.isArray(list)) continue;
          for (const row of list) if (row && row.id) incomingById.set(String(row.id), row);
        }
        const applyForced = (ref: any, setter: any, cacheKey: string) => {
          const current = (ref?.current as any[]) || [];
          if (!current.length) return;
          let touched = false;
          const next = current.map((row) => {
            const rowId = String(row?.id || '');
            if (!forcedOfficeIdsRef.current.has(rowId)) return row;
            const officeRow = incomingById.get(rowId);
            if (!officeRow) return row;
            forcedOfficeIdsRef.current.delete(rowId);
            touched = true;
            return { ...officeRow };
          });
          if (touched) {
            ref.current = next;
            setter(next);
            writeOfficeCache(cacheKey, next);
            changedCount += 1;
          }
        };
        applyForced(reviewCasesRef, setReviewCases, 'pro_review_cases');
        applyForced(sessionsRef, setSessions, 'pro_sessions');
        applyForced(clientsRef, setClients, 'pro_clients');
        applyForced(casesRef, setCases, 'pro_cases');
      }

      if (changedCount > 0) {
        const nowStr = formatTime(Date.now());
        setLastSyncTime(nowStr);
        localStorage.setItem(STORAGE_KEYS.lastSyncTime, nowStr);
        if (options?.notifyOnNew) {
          showToast(`📲 تم تطبيق ${changedCount} تحديث من المكتب على القوائم`);
        }
      }

      return changedCount;
    
      // ترجيع الصفوف اللي لسه مستنية اعتماد: السحب مايغطّيش تعديل المستخدم،
      // ولو المكتب رجّع نفس الصف بمحتوى مختلف يبقى حسمه — بنشيله من المنتظر.
      if (pendingRows.size > 0) {
        const incomingById = new Map<string, any>();
        for (const list of [d.cases, d.clients, d.sessions, d.hearings, d.executions, d.borrowings, d.notes, d.financeTransactions, d.reviewCases]) {
          if (!Array.isArray(list)) continue;
          for (const row of list) if (row && row.id) incomingById.set(String(row.id), row);
        }
        let changedPending = false;
        const restore = (ref: any, setter: any, cacheKey: string) => {
          const current = (ref?.current as any[]) || [];
          if (!current.length) return;
          let touched = false;
          const next = current.map((row) => {
            const id = String(row?.id || '');
            if (!pendingRows.has(id)) return row;
            const snapshot = pendingSnapshot.get(id);
            const incoming = incomingById.get(id);
            const incomingVersion = Number((incoming as any)?.version) || 0;
            const snapshotVersion = Number((snapshot as any)?.version) || 0;
            const officeMoved = incoming && snapshot && (
              JSON.stringify(incoming) !== JSON.stringify(snapshot) || incomingVersion > snapshotVersion
            );
            if (officeMoved) {
              pendingRows.delete(id);
              changedPending = true;
              return row;
            }
            if (snapshot && JSON.stringify(snapshot) !== JSON.stringify(row)) {
              touched = true;
              return snapshot;
            }
            return row;
          });
          if (touched) {
            ref.current = next;
            if (setter) setter(next);
            writeOfficeCache(cacheKey, next);
          }
        };
        restore(casesRef, setCases, 'pro_cases');
        restore(clientsRef, setClients, 'pro_clients');
        restore(sessionsRef, setSessions, 'pro_sessions');
        restore(executionsRef, setExecutions, 'pro_execution');
        restore(borrowingsRef, setBorrowings, 'pro_borrowing');
        restore(notesRef, setNotes, 'pro_notes');
        restore(financeRef, setFinanceTransactions, 'pro_finance_transactions');
        restore(reviewCasesRef, setReviewCases, 'pro_review_cases');
        if (changedPending) writePendingRows(pendingRows);
      }
},
    [
      applyRendererSettings,
      audioNotesRef,
      borrowingsRef,
      casesRef,
      clientsRef,
      executionsRef,
      financeRef,
      notesRef,
      phoneDocumentsRef,
      reviewCasesRef,
      scannedCaseDocumentsRef,
      sessionsRef,
      setAudioNotes,
      setBorrowings,
      setCases,
      setClients,
      setExecutions,
      setFinanceTransactions,
      setNotes,
      setPhoneDocuments,
      setReviewCases,
      setScannedCaseDocuments,
      setSessions,
      showToast,
    ]
  );

  const collectSyncedDocsForSnapshot = useCallback((overrideDocs?: DocumentItem[]) => {
    if (Array.isArray(overrideDocs)) {
      return overrideDocs.filter((d) => d && d.id && !d.isDeleted && d.syncWithMobile !== false);
    }
    const map = new Map<string, DocumentItem>();
    [...(phoneDocumentsRef?.current || []), ...(scannedCaseDocumentsRef?.current || [])].forEach((doc) => {
      if (!doc || !doc.id || doc.isDeleted || doc.syncWithMobile === false) return;
      map.set(doc.id, doc);
    });
    return Array.from(map.values());
  }, [phoneDocumentsRef, scannedCaseDocumentsRef]);

  const handleIngestMeshRecords = useCallback(
    (payload: {
      cases?: any[];
      clients?: any[];
      sessions?: any[];
      documents?: any[];
      archive?: any[];
      executions?: any[];
      borrowings?: any[];
      notes?: any[];
      audioNotes?: any[];
      audio_notes?: any[];
      fieldExpenses?: any[];
      field_expenses?: any[];
      reviewCases?: any[];
      financeTransactions?: FinanceTransaction[];
      settings?: any;
      deletedIds?: Record<string, any>;
      restored?: boolean;
    }) => {
      if (!payload) return;
      const changed = ingestIncomingOfficeData(payload, { notifyOnNew: !payload.restored, sourceHint: 'mobile' });
      const api = typeof window !== 'undefined' ? (window as any).electronAPI : null;
      if (api?.saveAllData && desktopStorageHydratedRef.current && changed > 0 && !payload.restored) {
        api.saveAllData({
          cases: casesRef.current,
          sessions: sessionsRef.current,
          clients: clientsRef.current,
          documents: collectSyncedDocsForSnapshot(),
          executions: executionsRef.current,
          borrowings: borrowingsRef.current,
          notes: notesRef.current,
          audioNotes: audioNotesRef?.current || [],
          reviewCases: reviewCasesRef.current,
          financeTransactions: financeRef.current,
          applicationSettings: rendererSettingsRef.current,
          deletedIds: getLocalTombstones(),
        }).catch(() => {});
      }
    },
    [
      audioNotesRef,
      borrowingsRef,
      casesRef,
      clientsRef,
      collectSyncedDocsForSnapshot,
      desktopStorageHydratedRef,
      executionsRef,
      financeRef,
      ingestIncomingOfficeData,
      notesRef,
      rendererSettingsRef,
      reviewCasesRef,
      sessionsRef,
    ]
  );

  const pushSnapshotToLocalApi = useCallback(
    async (override?: SnapshotOverride, options?: { strict?: boolean }) => {
      const requestUploadKey = uploadKey();
      const nextCases = override?.cases ?? casesRef.current;
      const nextSessions = override?.sessions ?? sessionsRef.current;
      const nextClients = override?.clients ?? clientsRef.current;
      const nextExecutions = override?.executions ?? executionsRef.current;
      const nextBorrowings = override?.borrowings ?? borrowingsRef.current;
      const nextNotes = override?.notes ?? notesRef.current;
      const nextAudioNotes = override?.audioNotes ?? audioNotesRef?.current ?? [];
      const nextDocuments = collectSyncedDocsForSnapshot(override?.documents);
      // الدفع للجهاز المربوط مش بيشيل بايتات كل المستندات: المكتب بيرفض أي
      // جسم أكبر من 50 ميجا، وساعتها المزامنة كلها بتفشل حتى لو السحب نجح.
      // بنشيل بايتات أحدث المستندات لحد ميزانية معينة، والباقي ميتاداتا.
      const PUSH_DOC_BUDGET_BYTES = 8 * 1024 * 1024;
      let pushDocBytes = 0;
      const documentsForPush = nextDocuments.map((doc: any) => {
        const payload = String(doc?.compressed_base64 || doc?.compressedBase64 || '');
        const size = Math.floor((payload.length * 3) / 4);
        if (!size) return doc;
        if (pushDocBytes + size <= PUSH_DOC_BUDGET_BYTES) {
          pushDocBytes += size;
          return doc;
        }
        return { ...doc, compressed_base64: '', compressedBase64: '' };
      });
      const nextReviewCases = override?.reviewCases ?? reviewCasesRef.current;
      const nextFinance = override?.financeTransactions ?? financeRef.current;
      const tombstones = getLocalTombstones();
      const syncableTombstones = Object.fromEntries(
        Object.entries(tombstones).filter(([, tomb]) =>
          ['case', 'session', 'client', 'execution', 'borrow', 'note', 'audio_note', 'document', 'archive'].includes(String(tomb?.type || ''))
        )
      );
      const nowIso = new Date().toISOString();

      // جهاز مربوط: مايدفعش نسخته كلها. اللي بيتدفع هو اللي اتغير على الجهاز
      // فعلًا (سجل جديد، أو نسخة أحدث من اللي وصلت من المكتب).
      const pairedDevice = isNativeShell();
      const pushable = <T extends Record<string, any>>(collection: string, rows: T[]): T[] =>
        pairedDevice ? withBumpedVersion(collection, rows) : rows;
      const nextCasesForPush = pushable('cases', nextCases as any[]) as any[];
      const nextClientsForPush = pushable('clients', nextClients as any[]) as any[];
      const nextSessionsForPush = pushable('sessions', nextSessions as any[]) as any[];
      const nextExecutionsForPush = pushable('executions', nextExecutions as any[]) as any[];
      const nextBorrowingsForPush = pushable('borrowings', nextBorrowings as any[]) as any[];
      const nextNotesForPush = pushable('notes', nextNotes as any[]) as any[];
      const nextAudioNotesForPush = pushable('audioNotes', nextAudioNotes as any[]) as any[];
      const nextReviewCasesForPush = pushable('reviewCases', nextReviewCases as any[]) as any[];

      const electronApi = typeof window !== 'undefined' ? (window as any).electronAPI : null;
      if (electronApi?.saveAllData && desktopStorageHydratedRef.current) {
        try {
          const result = await electronApi.saveAllData({
            cases: nextCases,
            sessions: nextSessions,
            clients: nextClients,
            documents: nextDocuments,
            financeTransactions: nextFinance,
            executions: nextExecutions,
            borrowings: nextBorrowings,
            notes: nextNotes,
            audioNotes: nextAudioNotes,
            reviewCases: nextReviewCases,
            applicationSettings: rendererSettingsRef.current,
            deletedIds: tombstones,
          });
          if (options?.strict && result?.success === false) throw new Error(result.error || 'تعذر حفظ البيانات على الجهاز');
        } catch (error) {
          if (options?.strict) throw error;
          console.warn('Local database snapshot failed:', error);
        }
      }

      markSyncStage('فحص بيئة التشغيل');
      const isElectronDesktop =
        typeof window !== 'undefined' &&
        Boolean((window as any).electronAPI?.isElectron || (window as any).electronAPI?.getAllData);
      if (typeof window === 'undefined' || !window.location.protocol.startsWith('http')) {
        return;
      }
      // الأتعاب والدخل للمدير العام فقط (حسب مصفوفة الصلاحيات). المساعد يدفع
      // مصروفاته الميدانية فقط، ولا شيء من الأتعاب أو حسابات الموكلين يطلع من جهازه.
      // الدفع محكوم بالصلاحيات الحيّة كذلك: ما يطلعش من الجهاز نوع شاشته مقفولة.
      const scopeProfile = readLiveProfile();
      const scopedBody = (body: Record<string, any>) => {
        const scope = filterSyncPayloadForProfile(body, scopeProfile);
        recordScopeAudit('push', scope);
        return scope.payload;
      };

      // المالية: القرار في دالة واحدة (src/lib/financePushScope.ts). لو صلاحية
      // الحساب مش مقروءة، مابنخمّنش ومابنبعش مالية — بنقول السبب باسمه، وباقي
      // البيانات بتكمل عادي.
      const financeDecision = resolveFinanceForPush({
        rows: nextFinance,
        isPairedDevice: isNativeShell() || getHubBaseUrl() !== '',
        // المكتب بيتكلم مع مخزنه هو: ماليته كلها بتوصل، من غير أي بوابة.
        isOfficeAuthority: isOfficeHostEdition() && getHubBaseUrl() === '',
        roleCacheRaw: readOfficeCache('app_role_profile_cache'),
      });
      if (financeDecision.mode === 'refuse') {
        rememberSyncError(financeDecision.message);
        console.warn('[sync] finance withheld:', financeDecision.reason);
      }
      const financeForPush = isOfficeHostEdition()
        ? financeDecision.rows.filter(row => row?.scope !== 'field')
        : financeDecision.rows;
      // المكتب هو مصدر الحقيقة: جهاز المكتب نفسه يدفع نسخته للمكتب كذلك.
      if (isUnpairedNativeDevice()) return;
      const officeWrite = isOfficeHostEdition();
      const writeStarted = Date.now();
      try {
        const init: RequestInit = {
          method: 'POST',
          headers: syncAuthHeaders(),
          body: toWireJson(
            scopedBody({
              cases: nextCasesForPush,
              sessions: nextSessionsForPush,
              hearings: nextSessionsForPush,
              clients: nextClientsForPush,
              documents: documentsForPush,
              executions: nextExecutionsForPush,
              borrowings: nextBorrowingsForPush,
              notes: nextNotesForPush,
              audioNotes: nextAudioNotesForPush,
              audio_notes: nextAudioNotesForPush,
              reviewCases: nextReviewCasesForPush,
              ...(financeForPush.length ? { financeTransactions: financeForPush } : {}),
              deletedIds: syncableTombstones,
              updated_at: nowIso,
            })
          ),
        };
        const outgoingCount =
          nextCasesForPush.length +
          nextClientsForPush.length +
          nextSessionsForPush.length +
          nextExecutionsForPush.length +
          nextBorrowingsForPush.length +
          nextNotesForPush.length +
          nextAudioNotesForPush.length +
          nextReviewCasesForPush.length +
          financeForPush.length +
          Object.keys(syncableTombstones || {}).length;
        // تصحيح القناة تلقائياً: لو المكتب رفض بسبب القناة، بيرد بالرقم الصح.
        // بنحفظه ونعيد نفس الدفعة مرة واحدة على القناة الصح — من غير ما
        // المستخدم يعمل حاجة، والطابور زي ما هو لو المحاولة التانية فشلت كمان.
        const sendOnce = async (): Promise<Response> => {
          return fetch('/api/sync', { ...init, signal: AbortSignal.timeout(30_000), headers: { ...(init.headers as Record<string, string>), ...deviceChannelHeaders() } });
        };
        let response = await sendOnce();
        if (!response.ok && response.status === 403) {
          let refusal: any = null;
          try {
            refusal = await response.clone().json();
          } catch {
            refusal = null;
          }
          const corrected = channelCorrectionFrom(refusal);
          if (corrected) {
            rememberDeviceChannel(corrected);
            response = await sendOnce();
          }
        }
        if (!response.ok) {
          // سبب الرفض اللي المكتب كتبه بالعربي بيتقال زي ما هو، مش «HTTP 403»
          // عام. من غير كده الشاشة تقول «مشكلة صلاحيات» والسبب الحقيقي يضيع.
          let replyCode = '';
          let serverMessage = '';
          try {
            const refusalBody = await response.clone().json();
            replyCode = typeof refusalBody?.error === 'string' ? refusalBody.error : '';
            serverMessage = typeof refusalBody?.message === 'string' ? refusalBody.message : '';
          } catch {
            /* رد مش JSON: الرسالة العامة كفاية */
          }
          throw new OfficeSyncError(
            response.status === 401 ? 'auth' : response.status === 403 ? 'permissions' : response.status >= 500 ? 'server' : 'unknown',
            response.status,
            replyCode,
            serverMessage
          );
        }
        // المكتب بيرد بنجاح لكن الحفظ على القرص فشل: ده مش نجاح. بنرمي خطأ
        // بالسبب عشان الشاشة تقول «ما اتحفظش» بدل ما تفتكر إنه اتحفظ.
        const ack = await response.json().catch(() => null);
        if (ack?.success !== true) throw new OfficeSyncError('server');
        // دفعة اترفضت كلها بقاعدة دور: مفيش حاجة اتحفظت، لكن السبب مش فشل حفظ —
        // السبب إن السجلات مرفوضة بالاسم، والرسالة لازم تقول السبب ده.
        const rejectedBeforePersist = Number(ack?.rejected || 0);
        if (ack.persisted === false && rejectedBeforePersist === 0) {
          throw new OfficeSyncError('server', response.status, 'STORE_NOT_PERSISTED', 'المكتب ما قدرش يحفظ الدفعة على القرص');
        }
        {
          // سجلات المكتب رفضها أو اتجاهلت: بتتقال بالاسم والعدد بدل ما تختفي.
          // الرفض الصامت ده هو اللي خلّى «القضية ما وصلتش المكتب» تحتاج ليلة كاملة.
          const rejectedCount = Number(ack?.rejected || 0);
          const droppedByScope = Number(ack?.droppedByScope || 0);
          if (rejectedCount > 0 || droppedByScope > 0) {
            const reasons = Array.isArray(ack?.rejectedReasons) ? ack.rejectedReasons : [];
            // أكواد الرفض بتتقال للمستخدم بالعربي، مش بالكود الإنجليزي.
            const refusalText = (code: string): string => {
              const map: Record<string, string> = {
                CLIENT_MANAGER_ONLY: 'بيانات الموكلين للمدير العام بس',
                CASE_CORE_OFFICE_ONLY: 'بيانات القضية الأساسية بتتعدل من المكتب',
                SESSION_OWNER_ONLY: 'تقدر تعدّل اللي أنت كتبته بس',
                DELETE_REQUIRES_MANAGER: 'الحذف للمدير العام بس',
              };
              return map[code] || code;
            };
            const named = reasons
              .slice(0, 3)
              .map((r: any) => String(r?.reason || r?.error || r?.id || '').trim())
              .filter(Boolean)
              .map(refusalText)
              .join(' — ');
            const refused = (ack?.refused || {}) as { finance?: number; branch?: number; module?: number; managerOnly?: number };
            const parts: string[] = [];
            if (rejectedCount > 0) parts.push(`${rejectedCount} سجل اترفض عند المكتب${named ? `: ${named}` : ''}`);
            if (Number(refused.finance || 0) > 0) parts.push(`${refused.finance} حركة مالية مرفوضة — المالية مش مفتوحة لدورك`);
            if (Number(refused.branch || 0) > 0) parts.push(`${refused.branch} سجل من فرع تاني مرفوض`);
            if (Number(refused.module || 0) > 0) parts.push(`${refused.module} سجل في وحدة مش مفتوحة لدورك`);
            if (Number(refused.managerOnly || 0) > 0) parts.push(`${refused.managerOnly} سجل للمدير فقط`);
            if (droppedByScope > 0 && parts.length === 0) parts.push(`${droppedByScope} سجل اتجاهل عند المكتب`);
            const notice = parts.join('، ');
            for (const r of reasons) {
              const refusedId = String(r?.id || '');
              if (refusedId) forcedOfficeIdsRef.current.add(refusedId);
            }
            const noticeWithRestore = reasons.length
              ? `${notice} — الصف هيرجع لقيمة المكتب في المزامنة الجاية`
              : notice;
            setPushPending(true);
            setPushPendingMessage(noticeWithRestore);
            showToast(`⚠️ ${noticeWithRestore}`);
            console.warn('[sync] office did not take records:', notice, ack?.rejectedReasons || []);
          }
        }
        if (officeWrite) {
          const rejected = Number(ack.rejected || 0) + Number(ack.droppedByScope || 0);
          const conflicts = Number(ack.conflicts || 0);
          const ok = ack.persisted === true && !rejected && !conflicts;
          recordOfficeStep('write', writeStarted, response.status, ok,
            `الحفظ على القرص: ${ack.persisted === true ? 'تم' : 'غير مؤكّد'}، اتطبق: ${Number(ack.applied || 0)}، مفيش تغيير: ${Number(ack.unchanged || 0)}، مرفوض: ${rejected}، تعارض: ${conflicts}`);
        }
        const confirmedAt = new Date().toISOString();
        if (isNativeShell() && requestUploadKey && requestUploadKey === uploadKey() &&
            ack.persisted === true && Number(ack.applied) > 0 &&
            !Number(ack.droppedByScope || 0) && !Number(ack.rejected || 0) &&
            !Number(ack.conflicts || 0) && !ack.underReview?.length && !ack.refusedRevival?.length) {
          writeOfficeCache(requestUploadKey, confirmedAt);
          setLastUpload({ key: requestUploadKey, at: confirmedAt });
        }
        // الصفوف اللي رفعناها بقت مستنية اعتماد المكتب: بنسجّلها، عشان السحب
        // مايغطّيش تعديل المستخدم قبل ما المكتب يحسمه. المكتب نفسه مش محتاجها.
        if (isNativeShell() || getHubBaseUrl() !== '') {
          const pushedIds = readPendingRows();
          for (const list of [nextCasesForPush, nextClientsForPush, nextSessionsForPush, nextExecutionsForPush, nextBorrowingsForPush, nextNotesForPush, nextAudioNotesForPush, financeForPush, nextReviewCasesForPush]) {
            if (!Array.isArray(list)) continue;
            for (const row of list) if (row && row.id) pushedIds.add(String(row.id));
          }
          writePendingRows(pushedIds);
        }
        // المصروفات الميدانية اللي المكتب خدها في الدفعة دي: بنختم عليها محليًا
        // إنها وصلت. المحامي مابيستقبلش رد تأكيد (بيبعت بس)، ومسحة الأسبوع
        // محتاجة تعرف إن المكتب خد الصف عشان تفضّي القائمة والمحاسبة تفضل.
        {
          const fieldIds = new Set(
            (financeForPush || [])
              .filter((row: any) => String(row?.scope || '').toLowerCase().includes('field'))
              .map((row: any) => String(row?.id || ''))
              .filter((id: string) => Array.isArray(ack.savedFieldExpenseIds) && ack.savedFieldExpenseIds.includes(id))
          );
          if (ack.persisted === true && requestUploadKey && requestUploadKey === uploadKey() && fieldIds.size > 0) {
            const marked = (financeRef.current || []).map((row: any) =>
              fieldIds.has(String(row?.id || '')) ? { ...row, office_received_at: confirmedAt } : row
            );
            financeRef.current = marked;
            setFinanceTransactions(marked);
            writeOfficeCache('pro_finance_transactions', marked);
          }
        }
        setPendingSyncCount(0);
      } catch (error) {
        console.warn('Local sync push failed:', error);
        if (officeWrite) {
          const status = error instanceof OfficeSyncError ? error.status : 0;
          const detail = status === 403 ? 'المكتب رفض خطوة الحفظ بسبب الصلاحيات.' : 'خطوة الحفظ في مخزن المكتب ما كملتش.';
          recordOfficeStep('write', writeStarted, status, false, detail);
          setSyncStatus('error');
          setSyncErrorKind(classifySyncFailure(error));
          rememberSyncError(detail);
        }
        // الدفع فشل: السجلات لسه محفوظة محلياً وهتتحاول تاني، والعدد بيظهر
        // للجهاز عشان يعرف فيه كام سجل مستني — مش رسالة «متصل» كدابة.
        try {
          setPendingSyncCount((prev) =>
            prev > 0
              ? prev
              : casesRef.current.length +
                clientsRef.current.length +
                sessionsRef.current.length
          );
        } catch {
          /* best effort */
        }
        if (options?.strict) throw error;
      }
    },
    [
      recordOfficeStep,
      rememberSyncError,
      audioNotesRef,
      borrowingsRef,
      casesRef,
      clientsRef,
      collectSyncedDocsForSnapshot,
      desktopStorageHydratedRef,
      executionsRef,
      financeRef,
      notesRef,
      rendererSettingsRef,
      reviewCasesRef,
      sessionsRef,
    ]
  );

  onSnapshotPushRef.current = pushSnapshotToLocalApi;

  const syncFullSnapshotToDesktopDb = useCallback(async () => {
    const electronApi = typeof window !== 'undefined' ? (window as any).electronAPI : null;
    if (!electronApi?.saveAllData) return;
    let latestPushSound = rendererSettingsRef.current.pushSoundEnabled;
    try {
      latestPushSound = readOfficeCache('pro_push_sound') !== 'disabled';
    } catch {}
    const fullSettings = {
      ...rendererSettingsRef.current,
      pushSoundEnabled: latestPushSound,
      updatedAt: Date.now(),
    };
    rendererSettingsRef.current = fullSettings;
    await electronApi.saveAllData({
      cases: casesRef.current,
      sessions: sessionsRef.current,
      clients: clientsRef.current,
      documents: collectSyncedDocsForSnapshot(),
      financeTransactions: financeRef.current,
      executions: executionsRef.current,
      borrowings: borrowingsRef.current,
      notes: notesRef.current,
      audioNotes: audioNotesRef?.current || [],
      reviewCases: reviewCasesRef.current,
      applicationSettings: fullSettings,
      deletedIds: getLocalTombstones(),
    });
  }, [
    audioNotesRef,
    borrowingsRef,
    casesRef,
    clientsRef,
    collectSyncedDocsForSnapshot,
    executionsRef,
    financeRef,
    notesRef,
    rendererSettingsRef,
    reviewCasesRef,
    sessionsRef,
  ]);

  const syncPendingApprovalsState = useCallback((items: PendingApprovalItem[]) => {
    const validItems = Array.isArray(items)
      ? items.filter((i) => i && i.status === 'pending_review')
      : [];
    setPendingApprovals((prev) => {
      const prevSig = prev.map((x) => `${x.id}:${x.submittedAt || ''}`).join('|');
      const nextSig = validItems.map((x) => `${x.id}:${x.submittedAt || ''}`).join('|');
      return prevSig === nextSig ? prev : validItems;
    });
  }, []);

  const refreshPendingApprovals = useCallback(async (options?: { throwOnError?: boolean }) => {
    try {
      const items = await listPendingApprovals('pending_review');
      syncPendingApprovalsState(items);
      return Array.isArray(items) ? items : [];
    } catch (error) {
      if (options?.throwOnError) throw error;
      return [];
    }
  }, [syncPendingApprovalsState]);

  const runSyncCycle = useCallback(
    async (options?: { isManual?: boolean }) => {
      if (isSyncInFlightRef.current) return;
      const isManual = Boolean(options?.isManual);
      if (!isManual && Date.now() < syncPausedUntilRef.current) return;
      isSyncInFlightRef.current = true;

      if (isUnpairedNativeDevice()) {
        // جهاز محلي بلا ربط: لا مزامنة ولا رسائل خطأ.
        setSyncStatus('idle');
        isSyncInFlightRef.current = false;
        return;
      }

      if (isManual) setSyncStatus('syncing');
      // المزامنة اليدوية بترجّع الإيقاع السريع.
      if (isManual) autoPullIntervalRef.current = 20;
      setIsPullingNow(true);

      const nowStr = formatTime(Date.now());
      let totalReceived = 0;
      // هل السحب خلص والبيانات بقت محدَّثة؟ ساعتها أي فشل بعده هو فشل رفع بس.
      let pullSucceeded = false;
      // إيه اللي وصل فعلاً من المكتب في السحبة دي — بيظهر في الرسالة النهائية
      // عشان المزامنة الجزئية تقول الحقيقة بدل رسالة عامة.
      let pulledSummaryText = '';
      let approvalWarning = '';
      const syncErrors: string[] = [];

      const isElectronDesktop =
        typeof window !== 'undefined' &&
        Boolean((window as any).electronAPI?.isElectron || (window as any).electronAPI?.getAllData);

      // المكتب هو المخزن نفسه: مفيش سحب من نفسه ولا دفع لنفسه في الدورة
      // الدورية. السحب الذاتي ده كان بيعمل حلقة: بيسحب سجله، بيعدّه «وارد»،
      // يدفعه تاني، يتختم له وقت جديد، فيرجع «وارد» كل دورة — وده سبب رسالة
      // «تم تطبيق 1 تحديث» المتكررة والبيانات القديمة اللي بترجع.
      // تعديلات المكتب بتوصل للمخزن وقت الحفظ نفسه.
      const officeHost = isOfficeHostEdition();
      try {
        if (isElectronDesktop) {
          if ((window as any).electronAPI?.getAllData) {
            const localRes = await (window as any).electronAPI.getAllData();
            if (localRes?.success && localRes.data) {
              totalReceived += ingestIncomingOfficeData(localRes.data, { notifyOnNew: !isManual && !officeHost });
            } else {
              syncErrors.push(localRes?.error || 'تعذر قراءة قاعدة البيانات المحلية');
            }
          }
          if (desktopStorageHydratedRef.current) {
            try {
              await syncFullSnapshotToDesktopDb();
            } catch (error: any) {
              syncErrors.push(`حفظ نسخة المكتب المحلية: ${error?.message || error}`);
            }
          }
          // نسحب من المكتب وندفع له. لو المكتب مش متاح: نكمل محلياً بهدوء
          // والنسخة المحلية تفضل زي ما هي، وأول ما يرجع ندفع كل الموجود.
          if (!officeHost && typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
            try {
              const hubPull = await fetch(syncPullUrl(), { headers: syncAuthHeaders() });
              if (hubPull.ok) {
                const hubJson = await hubPull.json();
                totalReceived += ingestIncomingOfficeData(hubJson, {
                  notifyOnNew: !isManual,
                  sourceHint: 'desktop',
                });
                advanceSyncCursor();
              }
            } catch {
              /* المكتب غير متاح الآن: لا رسالة خطأ، العمل مستمر محلياً */
            }
            try {
              await pushSnapshotToLocalApi(undefined, {});
            } catch {
              /* نفس المنطق: الدفع يتأجل للمحاولة القادمة */
            }
          }
          // المكتب بيدفع تعديلاته للمخزن اللي الأجهزة بتسحب منه، لكنه ما بيسحبش
          // من نفسه — الدفع لوحده آمن لأن المحتوى المتطابق بيتحسب «مفيش تغيير».
          if (officeHost && typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
            // المكتب مابيسحبش من نفسه عشان مايتعملش حلقة — لكن لما نسخته
            // المحلية تبقى فاضية (نافذة اتعملت على أصل/origin مختلف بعد ما
            // المنفذ اتغيّر) لازم يقرا مخزنه هو، وإلا الشاشة تفضل فاضية
            // والمخزن على القرص فيه كل حاجة.
            const localRows =
              (casesRef.current?.length || 0) +
              (clientsRef.current?.length || 0) +
              (sessionsRef.current?.length || 0) +
              (notesRef.current?.length || 0) +
              (financeRef.current?.length || 0);
            if (localRows === 0) {
              try {
                markSyncStage('قراءة مخزن المكتب');
                const ownPull = await readOfficeSnapshot();
                totalReceived += ingestIncomingOfficeData(ownPull, { notifyOnNew: false, sourceHint: 'desktop' });
              } catch {
                /* المخزن مش متاح: بنكمل، والدفع هيحاول تاني */
              }
            }
            try {
              await pushSnapshotToLocalApi(undefined, { strict: true });
            } catch (error) {
              syncErrors.push(error instanceof Error ? error.message : String(error));
            }
          }
        } else if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
          markSyncStage('سحب بيانات المكتب');
          if (isNativeShell() && !getHubBaseUrl()) throw new OfficeSyncError('endpoint');
          const localRecordCount = (casesRef.current?.length || 0) + (clientsRef.current?.length || 0) +
            (sessionsRef.current?.length || 0) + (notesRef.current?.length || 0) + (financeRef.current?.length || 0);
          // سبب الوصول للمكتب قبل أي سحب: بيتحفظ ويتعرض في التقرير وشريط الحالة.
          try {
            await probeHubReachability();
          } catch {
            /* probe is diagnostic only */
          }
          resetFinanceApplyTrace();
          const pullUrl = syncPullUrl(localRecordCount === 0);
          const pullKind: 'full' | 'delta' = pullUrl === '/api/sync' ? 'full' : 'delta';
          let pullMeta = { url: pullUrl, status: 0, bytes: 0, ms: 0, aborted: false };
          const pullJson = await requestOfficeSync(pullUrl, { headers: syncAuthHeaders() }, fetch, (meta) => {
            pullMeta = meta;
          });
          pulledSummaryText = summarizePayload(pullJson).text;
          try {
            console.info(
              '[sync] pull url=' + pullUrl + ' status=' + pullMeta.status +
              ' hubCounts=' + JSON.stringify((pullJson as any)?.counts || {}) +
              ' local=' + JSON.stringify({
                clients: clientsRef.current?.length || 0,
                cases: casesRef.current?.length || 0,
                sessions: sessionsRef.current?.length || 0,
              })
            );
          } catch { /* تشخيص بس */ }
          markSyncStage('دمج بيانات المكتب');
          totalReceived += ingestIncomingOfficeData(pullJson, { notifyOnNew: !isManual, sourceHint: 'mobile' });
          try {
            console.info(
              '[sync] after-pull sessions=' + (sessionsRef.current?.length || 0) +
              ' clients=' + (clientsRef.current?.length || 0) +
              ' received=' + totalReceived
            );
          } catch { /* تشخيص بس */ }
          // المكتب بيبعت عدده مع كل رد. لو الجهاز ناقصه أي نوع (سحبة جزئية،
          // أو مقارنة خسرت بسبب نفس الوقت) بنسحب سحبة كاملة في نفس الدورة،
          // بدل ما نستنى المستخدم يعيد الربط كذا مرة.
          const hubCounts = (pullJson as any)?.counts;
          let shortCollections: string[] = [];
          let fullPullDone = false;
          const localCounts: Record<string, number> = {
            clients: clientsRef.current?.length || 0,
            cases: casesRef.current?.length || 0,
            sessions: sessionsRef.current?.length || 0,
            documents: (collectSyncedDocsForSnapshot() || []).length,
            notes: notesRef.current?.length || 0,
            financeTransactions: financeRef.current?.length || 0,
          };
          if (hubCounts && typeof hubCounts === 'object') {
            const short = Object.keys(localCounts).filter(
              (key) => Number(hubCounts[key]) > localCounts[key]
            );
            if (short.length) {
              markSyncStage('سحب كامل (ناقص: ' + short.join(', ') + ')');
              const fullJson = await requestOfficeSync('/api/sync', { headers: syncAuthHeaders() });
              totalReceived += ingestIncomingOfficeData(fullJson, { notifyOnNew: false, sourceHint: 'mobile' });
              shortCollections = short;
              fullPullDone = true;
            }
          }
          // بايتات المستندات بتيجي في طلب منفصل: المزامنة نفسها ميتاداتا صغيرة،
          // وبعدها بنسحب ملفات المستندات اللي لسه من غير بايتات على الجهاز،
          // دفعة كل مرة، عشان جسم واحد كبير ما يفصلش المزامنة.
          try {
            const docsNeedingBytes = (collectSyncedDocsForSnapshot() || [])
              .filter(
                (doc: any) =>
                  doc &&
                  doc.id &&
                  doc.has_file &&
                  !doc.compressed_base64 &&
                  !doc.compressedBase64 &&
                  !String(doc.file_url || '').startsWith('data:')
              )
              .slice(0, 6)
              .map((doc: any) => String(doc.id));
            if (docsNeedingBytes.length) {
              markSyncStage('سحب ملفات المستندات');
              const docsJson = await requestOfficeSync(
                `/api/sync?docs=1&doc_ids=${encodeURIComponent(docsNeedingBytes.join(','))}`,
                { headers: syncAuthHeaders() }
              );
              totalReceived += ingestIncomingOfficeData(docsJson, { notifyOnNew: false, sourceHint: 'mobile' });
            }
          } catch (docsError) {
            console.warn('Document bytes pull failed:', docsError);
          }
          // بنسجّل نسخة المكتب اللي وصلت، عشان الدفع ما يبعتش إلا اللي اتغير هنا.
          try {
            recordOfficeVersions(pullJson);
          } catch {
            /* best effort */
          }
          // تقرير آخر مزامنة: بيتحفظ على الجهاز ويتعرض من شاشة الربط.
          try {
            const financeRows = financeRef.current || [];
            const payloadFinance = Array.isArray((pullJson as any)?.financeTransactions)
              ? ((pullJson as any).financeTransactions as any[])
              : [];
            const sumBy = (rows: any[], type: string) =>
              rows.filter((r) => String(r?.type || '') === type).reduce((total, r) => total + Number(r?.amount || 0), 0);
            const newestIso = (rows: any[]) =>
              rows
                .filter((r) => String(r?.type || '') === 'income')
                .map((r) => String(r?.updated_at || r?.updatedAt || ''))
                .sort()
                .pop() || '';
            const hubInfo = (pullJson as any)?.hub || {};
            const report: SyncDiagnostic = {
              at: new Date().toISOString(),
              url: pullMeta.url,
              kind: pullKind,
              status: pullMeta.status,
              bytes: pullMeta.bytes,
              ms: pullMeta.ms,
              aborted: pullMeta.aborted,
              error: '',
              hubVersion: String(hubInfo.version || ''),
              financeStatus: (() => {
                const status = (pullJson as any)?.financeStatus;
                if (status && typeof status === 'object') {
                  return {
                    included: Boolean(status.included),
                    reason: String(status.reason || ''),
                    role: String(status.role || ''),
                  };
                }
                // رد قديم من مكتب ما بيعلنش الحالة: نستنتج من وجود المفتاح.
                return {
                  included: Object.prototype.hasOwnProperty.call(pullJson || {}, 'financeTransactions'),
                  reason: '',
                  role: '',
                };
              })(),
              hubApiVersion: String(hubInfo.apiVersion ?? ''),
              hubStartedAt: String(hubInfo.startedAt || ''),
              collections: Object.keys(localCounts).reduce((acc, key) => {
                acc[key] = {
                  hub: Number((hubCounts as any)?.[key] ?? 0),
                  local: key === 'financeTransactions' ? financeRows.length : localCounts[key],
                };
                return acc;
              }, {} as SyncDiagnostic['collections']),
              short: shortCollections,
              fullPullTriggered: fullPullDone,
              finance: {
                localIncome: financeRows.filter((r) => String((r as any)?.type || '') === 'income').length,
                localExpense: financeRows.filter((r) => String((r as any)?.type || '') === 'expense').length,
                payloadIncome: payloadFinance.filter((r) => String(r?.type || '') === 'income').length,
                payloadExpense: payloadFinance.filter((r) => String(r?.type || '') === 'expense').length,
                localIncomeTotal: sumBy(financeRows as any[], 'income'),
                localExpenseTotal: sumBy(financeRows as any[], 'expense'),
                payloadIncomeTotal: sumBy(payloadFinance, 'income'),
                payloadExpenseTotal: sumBy(payloadFinance, 'expense'),
                localNewestIncome: newestIso(financeRows as any[]),
                payloadNewestIncome: newestIso(payloadFinance),
              },
              applyTrace: { ...financeApplyTrace },
              reachability: (() => {
                const r = readHubReachability();
                return r ? { ok: r.ok, reason: r.reason, detail: r.detail } : null;
              })(),
              role: String(readLiveProfile()?.role || ''),
            };
            // اللي الشاشة بتقراه فعلاً من التخزين بعد المزامنة.
            try {
              const stored = JSON.parse(readOfficeCache('pro_finance_transactions') || '[]');
              if (Array.isArray(stored)) {
                report.applyTrace.screenStoreCount = stored.length;
                report.applyTrace.screenStoreIncome = stored.filter((r: any) => String(r?.type || '') === 'income').length;
                report.applyTrace.screenStoreExpense = stored.filter((r: any) => String(r?.type || '') === 'expense').length;
              }
            } catch {
              /* ignore */
            }
            saveSyncDiagnostic(report);
          } catch (diagError) {
            console.warn('Sync diagnostic failed:', diagError);
          }
          advanceSyncCursor();
          // من هنا ورايح: السحب والدمج خلصوا، واللي جاي رفع بس.
          pullSucceeded = true;
          // ده البوابة الوحيدة لفتح المكتب: أول قراءة موثّقة رجّعت المخزن.
          // فشل الرفع بعد كده (مالية مرفوضة مثلًا) مش سبب يخلّي المكتب مقفول.
          setFirstLoadPending(false);
          bootLog('first-read-ok');
          markSyncStage('دفع التغييرات للمكتب');
          await pushSnapshotToLocalApi(undefined, { strict: true });
        }

        markSyncStage('طلبات الاعتماد — سحب');
        // قائمة الاعتمادات مش بتوقف المزامنة: البيانات نفسها نزلت خلاص.
        try {
          await refreshPendingApprovals({ throwOnError: true });
        } catch (approvalError: any) {
          // رسالة جزئية واضحة: البيانات نزلت، والقائمة دي بس اللي ما جاتش.
          console.warn('Pending approvals failed:', approvalError);
          const reason = String((approvalError as any)?.message || approvalError || '').trim();
          approvalWarning =
            'قائمة طلبات الاعتماد ما نزلتش — باقي البيانات نزلت عادي، ومفيش حاجة مطلوبة منك.';
          if (reason && /html|صفحة ويب/i.test(reason)) {
            approvalWarning += ' (نسخة المكتب على الكمبيوتر قديمة — تحديثها هيحل الموضوع).';
          }
        }
        markSyncStage('إنهاء المزامنة');

        if (syncErrors.length) {
          const message = syncErrors.map((e) => describeSyncFailure(e)).join('؛ ');
          setSyncStatus('error');
          setSyncErrorKind(classifySyncFailure(syncErrors[0]));
          rememberSyncError(message);
          if (isManual) showToast(`تعذرت بعض خطوات المزامنة: ${message}`);
          console.warn('Partial sync failure:', syncErrors);
          return;
        }

        setSyncStatus('synced');
        // وصل جديد؟ نرجع للإيقاع السريع. مفيش جديد؟ نبطّأ (بحد أقصى دقيقتين).
        autoPullIntervalRef.current = totalReceived > 0
          ? 20
          : Math.min(120, autoPullIntervalRef.current * 2);
        setPushPending(false);
        setPushPendingMessage('');
        syncFailureStreakRef.current = 0;
        syncPausedUntilRef.current = 0;
        setFirstLoadPending(false);
        bootLog('first-sync-ok');
        setSyncErrorKind(null);
        rememberSyncError('');
        setLastSyncTime(nowStr);
        localStorage.setItem(STORAGE_KEYS.lastSyncTime, nowStr);

        if (isManual) {
          showToast(
            totalReceived > 0
              ? `📲 تم استقبال ${totalReceived} سجل${pulledSummaryText ? ` (${pulledSummaryText})` : ''}${approvalWarning ? ` — ${approvalWarning}` : ''}`
              : approvalWarning || '🔗 اتصلنا بالمكتب — مفيش جديد نستقبله'
          );
        }
      } catch (err: any) {
        console.warn('Sync notice:', err);
        // السحب نجح والبيانات وصلت: الحالة الحقيقية إن الجهاز محدَّث، واللي فشل
        // هو رفع تعديلاته للمكتب. ده مايتعرضش أبدًا كـ«المزامنة ما كملتش».
        if (pullSucceeded) {
          const pushMessage = describeSyncFailure(err);
          setSyncStatus('synced');
          setSyncErrorKind(null);
          setLastSyncTime(nowStr);
          try {
            localStorage.setItem(STORAGE_KEYS.lastSyncTime, nowStr);
          } catch {
            /* التخزين مش متاح */
          }
          setPushPending(true);
          setPushPendingMessage(pushMessage);
          syncFailureStreakRef.current += 1;
          if (isManual) showToast('البيانات نزلت من المكتب — رفع تعديلاتك لسه ما تمّ، والمحاولة بتتكرر تلقائياً');
          return;
        }
        setSyncStatus('error');
        setSyncErrorKind(classifySyncFailure(err));
        // Only clear a credential on an explicit response about this device, not an arbitrary
        // 401 page (which could be a wrong address). Never erase locally stored records.
        // الحساب اتحذف من المكتب: مسح كامل ورجوع لشاشة الربط — مش وقف وبس.
        if (err instanceof OfficeSyncError && err.replyCode === 'ACCOUNT_DELETED') {
          wipeDeviceStorage();
          clearHubIdentityToken();
          try { localStorage.setItem('legalai_account_deleted', '1'); } catch { /* ignore */ }
          try { window.location.reload(); } catch { /* ignore */ }
          return;
        }
        if (err instanceof OfficeSyncError && ['DEVICE_NOT_PAIRED', 'DEVICE_REVOKED', 'INVALID_OR_REVOKED_TOKEN'].includes(err.replyCode)) {
          clearHubIdentityToken();
          setSyncStatus('offline');
          setSyncErrorKind('auth');
          rememberSyncError(describeSyncFailure(err));
          if (isManual) showToast(describeSyncFailure(err));
          return;
        }
        const friendly = describeSyncFailure(err);
        syncFailureStreakRef.current += 1;
        bootLog(`first-sync-fail ${err instanceof OfficeSyncError ? err.replyCode : 'network'} streak=${syncFailureStreakRef.current}`);
        // الإقلاع مش زي انقطاع الشبكة: أول ثواني البرنامج بيفتح، والسيرفر ممكن يكون
        // لسه بيقوم. الانتظار دقيقة أو دقيقتين هنا بيخلّي المكتب يبان فاضي وكأن
        // البيانات ضاعت. فبنعيد المحاولة بسرعة في أول ٦ محاولات، وبعدها الباك أوف
        // الطويل بتاع الانقطاع الحقيقي.
        const startupBackoff = [1000, 2000, 3000, 5000, 8000, 13000];
        const streak = syncFailureStreakRef.current;
        const backoffMs =
          streak <= startupBackoff.length
            ? startupBackoff[streak - 1]
            : Math.min(30000 * Math.pow(2, Math.min(streak - startupBackoff.length - 1, 4)), 5 * 60 * 1000);
        syncPausedUntilRef.current = Date.now() + backoffMs;
        const stage = readSyncStage();
        rememberSyncError(`عند «${stage}»: ${friendly}`);
        if (isManual) showToast(`${totalReceived > 0 ? 'السحب تم، الدفع ما كملش. ' : ''}${friendly}`);
      } finally {
        setIsPullingNow(false);
        isSyncInFlightRef.current = false;
      }
    },
    [
      desktopStorageHydratedRef,
      ingestIncomingOfficeData,
      pushSnapshotToLocalApi,
      refreshPendingApprovals,
      showToast,
      syncFullSnapshotToDesktopDb,
    ]
  );

  const handleManualSync = useCallback(async () => {
    await runSyncCycle({ isManual: true });
  }, [runSyncCycle]);

  const handleNavigateToApprovals = useCallback(() => {
    // الاعتمادات جوّه تبويب «الربط والمزامنة» في «المستخدمون والمزامنة» —
    // الشاشة اللي بتترسم فعلاً. (mesh-sync كان اسم قديم مالوش شاشة.)
    setActiveTab('users-sync');
    setTimeout(() => {
      const el = document.getElementById('pending-approvals-section');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 120);
  }, [setActiveTab]);

  const handleQuickApproveApproval = useCallback(
    async (item: PendingApprovalItem) => {
      const res = await approvePendingSubmission(item.id);
      if (res.success) {
        setPendingApprovals((prev) => prev.filter((p) => p.id !== item.id));
        if (res.deletedId || item.operation === 'delete') {
          const delId = res.deletedId || item.recordId;
          const delAt = res.deletedAt || new Date().toISOString();
          if (delId) {
            handleIngestMeshRecords({ deletedIds: { [delId]: delAt } });
          }
        } else {
          const rec = res.savedRecord || item.record;
          if (rec) {
            handleIngestMeshRecords({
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
        showToast(
          item.operation === 'delete'
            ? `✅ تم اعتماد الحذف: ${item.summary}`
            : `✅ تم اعتماد وإدراج السجل: ${item.summary}`
        );
      } else {
        showToast(res.error || '❌ تعذر اعتماد السجل');
      }
    },
    [handleIngestMeshRecords, showToast]
  );

  const handleQuickRejectApproval = useCallback(
    async (item: PendingApprovalItem) => {
      const res = await rejectPendingSubmission(item.id, 'رفض من مدير المكتب');
      if (res.success) {
        setPendingApprovals((prev) => prev.filter((p) => p.id !== item.id));
        showToast(`🗑️ تم رفض التعديل الوارد: ${item.summary}`);
      } else {
        showToast(res.error || '❌ تعذر رفض التعديل');
      }
    },
    [showToast]
  );

  // المكتب هو مصدر الحقيقة، لكن شاشته كانت بتقرا نسخته المحلية مرة واحدة عند الفتح.
  // فلما التليفون يرفع جلسة أو حذف، المخزن بيتغيّر والشاشة بتفضل قديمة — «التعديل
  // ما وصلش». هنا بنسأل الهب كل ٥ ثواني: المخزن اتغيّر؟ لو أيوه، بنقراه ونعيد عرضه.
  useEffect(() => {
    bootLog(`office-watch-start host=${isOfficeHostEdition() ? 'yes' : 'no'}`);
    if (!isOfficeHostEdition()) return;
    let lastStamp = '';
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      try {
        // عدّاد الإصدار من /api/health: رخيص جدًا، وبيزيد مع كل حفظ في المكتب.
        const health = await fetch('/api/health', { headers: { Accept: 'application/json' } });
        if (!health.ok) return;
        const hb = await health.json().catch(() => null);
        const stamp = String(hb?.storeRevision ?? '');
        bootLog(`office-watch-poll rev=${stamp || 'none'} last=${lastStamp || 'none'}`);
        if (!stamp) return;
        if (lastStamp && stamp !== lastStamp) {
          const body = await readOfficeSnapshot();
          if (stopped) return;
          bootLog(`office-store-changed rev=${stamp}`);
          ingestIncomingOfficeData(body, { notifyOnNew: true });
        }
        lastStamp = stamp;
      } catch {
        /* الهب مش متاح: بنحاول تاني في الدورة الجاية */
      }
    };
    void tick();
    const timer = setInterval(tick, 5000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [ingestIncomingOfficeData, readOfficeSnapshot]);

  useEffect(() => {
    const timer = setInterval(() => {
      setAutoPullSecondsLeft((prev) => {
        if (prev <= 1) {
          void runSyncCycle({ isManual: false });
          return autoPullIntervalRef.current;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [runSyncCycle]);

  useEffect(() => {
    const unsubs: Array<() => void> = [];
    const api = typeof window !== 'undefined' ? (window as any).electronAPI : null;

    // الإقلاع على جهاز المكتب: مخزن المكتب هو المصدر الوحيد.
    // المحلي المشفر بيتقري مرة واحدة بس — وبس لو مخزن المكتب فاضي — وبيتحفظ
    // جانبًا قبل الترحيل. غيره مخزن المكتب هو اللي بيحمّل الشاشة.
    const bootstrapDesktopStore = async () => {
      let hub: any = null;
      try {
        const res = await fetch(syncPullUrl(true), { headers: syncAuthHeaders() });
        if (res.ok) hub = await res.json();
      } catch {
        /* المكتب مش بيرد: بنكمل، والقرار هيقول empty */
      }
      const hubRows = countRecordRows(hub);
      let localData: any = null;
      try {
        const localRes = await api?.getAllData?.();
        if (localRes?.success) localData = localRes.data;
      } catch (err) {
        console.warn('[unify] local store read failed:', String(err));
      }
      const localRows = countRecordRows(localData);
      const decision = decideBootstrap(hubRows, localRows);

      if (decision === 'migrate-local') {
        let copies: string[] = [];
        try {
          const snap = await api?.snapshotOfficeStore?.('pre-unification');
          if (snap?.copies) copies = snap.copies;
        } catch (err) {
          console.warn('[unify] snapshot before migration failed:', String(err));
        }
        ingestIncomingOfficeData(localData, { notifyOnNew: false });
        try {
          await pushSnapshotToLocalApi(undefined, { strict: true });
        } catch (err) {
          console.warn('[unify] seed push failed:', describeSyncFailure(err));
        }
        let afterRows = 0;
        try {
          const after = await fetch(syncPullUrl(true), { headers: syncAuthHeaders() });
          if (after.ok) {
            const afterJson = await after.json();
            afterRows = countRecordRows(afterJson);
            if (afterRows > 0) ingestIncomingOfficeData(afterJson, { notifyOnNew: false });
          }
        } catch {
          /* السحب اللي بعده في الدورة العادية */
        }
        console.log('[unify]', JSON.stringify({ decision, hubRows, localRows, afterRows, copies, at: new Date().toISOString() }));
      } else if (decision === 'hub') {
        ingestIncomingOfficeData(hub, { notifyOnNew: false });
      }
      desktopStorageHydratedRef.current = true;
    };

    if (api?.getAllData) {
      void bootstrapDesktopStore();
    } else desktopStorageHydratedRef.current = true;

    if (api?.p2p?.onDataSynced) {
      unsubs.push(
        api.p2p.onDataSynced((payload: any) => {
          ingestIncomingOfficeData(payload, { notifyOnNew: true, sourceHint: 'mobile' });
          if (api.getAllData) {
            api.getAllData().then((res: any) => {
              if (res?.success && res.data) {
                ingestIncomingOfficeData(res.data, { notifyOnNew: false });
              }
            }).catch(() => {});
          }
        })
      );
    }

    if (api?.p2p?.onDataPushed) {
      unsubs.push(
        api.p2p.onDataPushed((payload: any) => {
          ingestIncomingOfficeData(payload, { notifyOnNew: true, sourceHint: 'mobile' });
        })
      );
    }

    void refreshPendingApprovals();

    if (api?.mesh?.onDataSynced) {
      unsubs.push(
        api.mesh.onDataSynced((payload: any) => {
          ingestIncomingOfficeData(payload, { notifyOnNew: true, sourceHint: 'mobile' });
          void refreshPendingApprovals();
        })
      );
    }

    if (api?.mesh?.onPendingReceived) {
      unsubs.push(
        api.mesh.onPendingReceived(() => {
          void refreshPendingApprovals();
        })
      );
    }

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    const pullFastPeriodic = async (notifyOnNew: boolean) => {
      const isElectronDesktop =
        typeof window !== 'undefined' &&
        Boolean((window as any).electronAPI?.isElectron || (window as any).electronAPI?.getAllData);
      if (!isElectronDesktop && typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
        if (isUnpairedNativeDevice()) return;
        try {
          const resp = await fetch(syncPullUrl(), { headers: syncAuthHeaders() });
          const contentType = resp.headers.get('content-type') || '';
          if (resp.ok && contentType.toLowerCase().includes('application/json')) {
            const json = await resp.json();
            ingestIncomingOfficeData(json, { notifyOnNew, sourceHint: 'mobile' });
            advanceSyncCursor();
          }
        } catch {}
      }
      await refreshPendingApprovals();
    };

    pullFastPeriodic(false).then(() => {
      void pushSnapshotToLocalApi();
    });

    pollTimer = setInterval(() => {
      void pullFastPeriodic(true);
    }, 10000);

    const handleVisibilityOrOnline = () => {
      // رجوع الشبكة أو رجوع التطبيق للواجهة = فرصة جديدة: نلغي أي انتظار ونجرب فورًا.
      syncPausedUntilRef.current = 0;
      autoPullIntervalRef.current = 20;
      setAutoPullSecondsLeft(20);
      syncFailureStreakRef.current = 0;
      if (document.visibilityState === 'visible' || navigator.onLine) {
        void runSyncCycle({ isManual: false });
      }
    };
    window.addEventListener('online', handleVisibilityOrOnline);
    window.addEventListener('focus', handleVisibilityOrOnline);
    document.addEventListener('visibilitychange', handleVisibilityOrOnline);
    // أندرويد: الرجوع من الخلفية (نفق Tailscale بيرجع مع التطبيق) = محاولة فورية.
    let appResumeHandle: any = null;
    try {
      const capApp = (window as any)?.Capacitor?.Plugins?.App;
      if (capApp && typeof capApp.addListener === 'function') {
        appResumeHandle = capApp.addListener('resume', handleVisibilityOrOnline);
      }
    } catch {
      /* بلجن App مش موجود: مفيش حاجة نضيفها */
    }

    return () => {
      unsubs.forEach((fn) => {
        try { fn(); } catch {}
      });
      if (pollTimer) clearInterval(pollTimer);
      window.removeEventListener('online', handleVisibilityOrOnline);
      window.removeEventListener('focus', handleVisibilityOrOnline);
      document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
      try {
        void appResumeHandle?.remove?.();
      } catch {
        /* already gone */
      }
    };
  }, [
    borrowingsRef,
    casesRef,
    clientsRef,
    desktopStorageHydratedRef,
    executionsRef,
    financeRef,
    ingestIncomingOfficeData,
    notesRef,
    pushSnapshotToLocalApi,
    refreshPendingApprovals,
    rendererSettingsRef,
    reviewCasesRef,
    runSyncCycle,
    sessionsRef,
  ]);

  return {
    firstLoadPending,
    syncStatus,
    pushPending,
    pushPendingMessage,
    pendingSyncCount,
    syncErrorDetail,
    syncErrorKind,
    lastSyncTime,
    lastSuccessfulUploadAt,
    officeSyncReport,
    autoPullSecondsLeft,
    isPullingNow,
    pendingApprovals,
    pendingMeshApprovalsCount,
    ingestIncomingOfficeData,
    handleIngestMeshRecords,
    pushSnapshotToLocalApi,
    syncFullSnapshotToDesktopDb,
    syncPendingApprovalsState,
    refreshPendingApprovals,
    runSyncCycle,
    handleManualSync,
    handleNavigateToApprovals,
    handleQuickApproveApproval,
    handleQuickRejectApproval,
  };
}
