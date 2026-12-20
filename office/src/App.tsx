import SHARED from '../shared/ui-strings.json';
import { UI } from './lib/uiText';
import { getOfficeCacheReadFailure } from './renderer/core/officeCache';
import { getSecureStoreInitError } from './lib/secureStore';
import React, { useState, useEffect } from 'react';
import { formatDate, formatSyncTime } from './lib/format';
import { CaseItem, TabId, DEFAULT_UI_ZOOM } from './types';
import { Sidebar } from './components/Sidebar';
import { TopNavbar } from './components/TopNavbar';
import { NotificationTicker } from './components/NotificationTicker';
import { StorageHealthBanner } from './components/StorageHealthBanner';
import { APP_VERSION } from './lib/appVersion';
import { PushNotificationSystem } from './components/PushNotificationSystem';
import { buildTickerNotices } from './lib/notificationFeed';
import { DashboardTab } from './components/DashboardTab';
import { ClientsTab } from './components/ClientsTab';
import { CalendarSessionsTab } from './components/CalendarSessionsTab';
import { CasesTab } from './components/CasesTab';
import { CaseFolderTreeTab } from './components/CaseFolderTreeTab';
import { ReviewCasesTab } from './components/ReviewCasesTab';
import { ExecutionNoticesTab } from './components/ExecutionNoticesTab';
import { BorrowingTab } from './components/BorrowingTab';
import { NotesTab } from './components/NotesTab';
import { FinanceTab } from './components/FinanceTab';
import { AIAssistantTab } from './components/AIAssistantTab';
import { GovBrowserTab } from './components/GovBrowserTab';
import { EncyclopediaTab } from './components/EncyclopediaTab';
import { SettingsTab } from './components/SettingsTab';
import { BackupScreen } from './components/BackupScreen';
import { BackupBanner, useBackupState } from './components/FullBackupPanel';
import { P2pSettingsPanel } from './components/P2pSettingsPanel';
import { useOfficeSelfStatus } from './lib/officeSelfStatus';
import { ApprovalListTab } from './components/ApprovalListTab';
import { RecoveredStoreBanner } from './components/RecoveredStoreBanner';
import { ClientModal } from './components/Modals/ClientModal';
import { SessionModal } from './components/Modals/SessionModal';
import { CaseModal } from './components/Modals/CaseModal';
import { ExecutionModal } from './components/Modals/ExecutionModal';
import { BorrowModal } from './components/Modals/BorrowModal';
import { NoteModal } from './components/Modals/NoteModal';
import { ClientDossierModal } from './components/Modals/ClientDossierModal';
import { readLiveProfile } from './auth/session';
import { clearLocalAgenda, syncSessionReminders } from './lib/sessionReminders';
import { useOfficeNotices, clearNativeNoticeIdentity } from './lib/officeNotices';
import { getHubBaseUrlResult, validateStoredHubAddress } from './lib/hubEndpoint';
import { CaseDetailsModal } from './components/Modals/CaseDetailsModal';
import { TransactionModal } from './components/Modals/TransactionModal';
import { ClientStatementModal } from './components/Modals/ClientStatementModal';
import { MobileBottomNav } from './components/MobileBottomNav';
import { isDemoMode } from './demo/demoMode';
import { MoreMenuSheet } from './components/MoreMenuSheet';
import { FloatingLegalRobot } from './components/FloatingLegalRobot';
import { InputContextMenu } from './components/InputContextMenu';
import { PhoneFilesModal } from './components/PhoneFilesModal';
import { CaseDocumentScanner } from './components/CaseDocumentScanner';

import { useThemeAndSettings } from './hooks/useThemeAndSettings';
import { useOfficeDataStore, SnapshotOverride } from './hooks/useOfficeDataStore';
import { useOfficeSyncEngine } from './hooks/useOfficeSyncEngine';
import { StartupPrepScreen } from './components/StartupPrepScreen';
import { useAppModals } from './hooks/useAppModals';
import type { JudicialDraftSeed } from './lib/judicialAiClient';
import { useSession } from './auth/session';
import { filterRowsByOwnership, pruneClosedModuleCaches } from './auth/syncScope';
import { runFieldExpenseSweep } from './lib/fieldExpenseRetention';
import {
  canAccessModule,
  isActiveProfile,
  scopeToBranch,
  type RoleProfile,
} from './auth/roles';
import { SessionGate } from './components/SessionGate';
import { getHubBaseUrl, isNativeShell, isOfficeHostEdition } from './lib/hubEndpoint';
import { clearDeviceToken, getDeviceIdReadFailure, hubUnbindDevice, readHubIdentity } from './auth/hubClient';
import { UsersPermissionsTab } from './components/UsersPermissionsTab';
import { FieldExpensesTab } from './components/FieldExpensesTab';
import { listUsers } from './auth/usersRepo';
import { readHubReachability } from './lib/hubReachability';

export default function App() {
  // Role & permission session: nothing renders until a role is known.
  const session = useSession();
  const roleProfile: RoleProfile | null = session.state.profile;
  // مرجع جاي من رد المستشار القضائي: بنفتح شاشة الموسوعة على نتيجة البحث عنه.
  const [encyclopediaQuery, setEncyclopediaQuery] = React.useState('');
  const [folderTreeContext, setFolderTreeContext] = useState<{ clientName?: string; caseNo?: string }>({});
  const [activeTab, setActiveTab] = useState<TabId>(() => {
    if (isDemoMode()) {
      const wanted = new URLSearchParams(window.location.search).get('tab');
      if (wanted) return wanted as TabId;
    }
    return 'dashboard';
  });
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const { state: desktopBackup } = useBackupState(window.electronAPI?.platform === 'win32' && canAccessModule(roleProfile, 'settings') ? window.electronAPI.backup : undefined);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  // على جهاز المكتب نفسه: عدد الأجهزة المربوطة فعلاً، عشان الشريط يقول
  // «المكتب الرئيسي» وحالة الربط، مش «متصل بالمكتب» كأنه جهاز بيتصل بنفسه.
  const [officePairedDevices, setOfficePairedDevices] = useState<number | null>(null);
  const officeStatus = useOfficeSelfStatus(isOfficeHostEdition());
  // جهاز المكتب بيدخل بهوية «جهاز المكتب» (uid=office). لما يسجّل مصروف
  // ميداني من الكمبيوتر، لازم يتنسب للمستخدم اللي على الجهاز نفسه — مش لكيان
  // «المكتب» — عشان يتحسب في مصروفاته هو وفي إجمالي المحامي الصح.
  const [deskUserProfile, setDeskUserProfile] = useState<RoleProfile | null>(null);
  useEffect(() => {
    if (!roleProfile || roleProfile.uid !== 'office') {
      setDeskUserProfile(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        let localDeviceId = '';
        try { localDeviceId = localStorage.getItem('legalai_device_id') || ''; } catch { /* مش متاح */ }
        const rows = await listUsers();
        if (cancelled || !rows.length) return;
        const byDevice = localDeviceId
          ? rows.find((u) => Array.isArray(u.deviceIds) && u.deviceIds.includes(localDeviceId))
          : undefined;
        // لو الجهاز مش مربوط بحساب صراحة: أول حساب شغّال على المكتب هو المستخدم
        // اللي على الجهاز (مدير عام أو مدير فرع)، وبعدها هوية جهاز المكتب.
        const match = byDevice || rows.find((u) => !u.disabled) || null;
        if (!match) return;
        setDeskUserProfile({
          uid: match.uid,
          email: match.email,
          displayName: match.displayName || match.username || 'مستخدم المكتب',
          role: match.role,
          branchId: match.branchId,
        });
      } catch {
        /* القائمة مش متاحة: نكمل بهوية جهاز المكتب زي الأول */
      }
    })();
    return () => { cancelled = true; };
  }, [roleProfile]);

  const [aiDraftSeed, setAiDraftSeed] = useState<JudicialDraftSeed | null>(null);
  // «المستخدمون والمزامنة» عنصر واحد في الشريط بمعرّف واحد وتبويبين جوّاه.
  const [usersSyncTab, setUsersSyncTab] = useState<'users' | 'sync'>('users');

  const demoMode = isDemoMode();
  const showToast = React.useCallback((msg: string) => {
    // وضع العرض: مفيش تنبيهات مزامنة في اللقطات.
    if (demoMode) return;
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  }, [demoMode]);

  const settings = useThemeAndSettings(showToast);

  const onSnapshotPushRef = React.useRef<
    ((override?: SnapshotOverride, options?: { strict?: boolean }) => Promise<void>) | null
  >(null);
  const onCaseUpdatedRef = React.useRef<((updatedCase: CaseItem) => void) | null>(null);

  const store = useOfficeDataStore({
    viewerRole: roleProfile?.role || null,
    basePath: settings.basePath,
    clientsBasePath: settings.clientsBasePath,
    welcomeUser: settings.welcomeUser,
    welcomeRole: settings.welcomeRole,
    profile: settings.profile,
    themeMode: settings.themeMode,
    palette: settings.palette,
    opacity: settings.opacity,
    uiZoom: settings.uiZoom,
    clientAgreedFees: settings.clientAgreedFees,
    clientSettlements: settings.clientSettlements,
    rendererSettingsRef: settings.rendererSettingsRef,
    desktopStorageHydratedRef: settings.desktopStorageHydratedRef,
    onSnapshotPushRef,
    onCaseUpdatedRef,
    onApplyImportedSettings: (data) => {
      if (data.clientAgreedFees) settings.setClientAgreedFees(data.clientAgreedFees);
      if (data.clientSettlements) settings.setClientSettlements(data.clientSettlements);
      if (data.profile) settings.setProfile(data.profile);
      if (typeof data.welcomeUser === 'string') settings.setWelcomeUser(data.welcomeUser);
      if (typeof data.welcomeRole === 'string') settings.setWelcomeRole(data.welcomeRole);
      if (data.basePath) settings.setBasePath(data.basePath);
      if (data.clientsBasePath) settings.setClientsBasePath(data.clientsBasePath);
      if (data.themeMode === 'light' || data.themeMode === 'dark') settings.setThemeMode(data.themeMode);
      if (['rgold', 'elight', 'lgreen', 'cblue', 'rburgundy'].includes(data.palette)) settings.setPalette(data.palette);
      if (Number.isFinite(Number(data.opacity))) {
        settings.setOpacity(Math.max(0, Math.min(1, Number(data.opacity))));
      }
      if (Number.isFinite(Number(data.uiZoom))) {
        settings.handleUpdateUiZoom(Number(data.uiZoom), { silent: true });
      }
    },
    branchId: roleProfile?.branchId,
    actorUid: roleProfile?.uid,
    onResetProfileAndWelcome: () => {
      settings.setProfile({ name: '', title: '', union: '', national: '', phone: '', address: '' });
      settings.setWelcomeUser('');
    },
    showToast,
  });

  const sync = useOfficeSyncEngine({
    clientsBasePath: settings.clientsBasePath,
    applyRendererSettings: settings.applyRendererSettings,
    desktopStorageHydratedRef: settings.desktopStorageHydratedRef,
    rendererSettingsRef: settings.rendererSettingsRef,
    casesRef: store.casesRef,
    clientsRef: store.clientsRef,
    sessionsRef: store.sessionsRef,
    executionsRef: store.executionsRef,
    borrowingsRef: store.borrowingsRef,
    notesRef: store.notesRef,
    audioNotesRef: store.audioNotesRef,
    reviewCasesRef: store.reviewCasesRef,
    financeRef: store.financeRef,
    phoneDocumentsRef: store.phoneDocumentsRef,
    scannedCaseDocumentsRef: store.scannedCaseDocumentsRef,
    setCases: store.setCases,
    setClients: store.setClients,
    setSessions: store.setSessions,
    setExecutions: store.setExecutions,
    setBorrowings: store.setBorrowings,
    setNotes: store.setNotes,
    setAudioNotes: store.setAudioNotes,
    setReviewCases: store.setReviewCases,
    setFinanceTransactions: store.setFinanceTransactions,
    setPhoneDocuments: store.setPhoneDocuments,
    setScannedCaseDocuments: store.setScannedCaseDocuments,
    setActiveTab,
    onSnapshotPushRef,
    showToast,
  });

  const modals = useAppModals({
    activeTab,
    setActiveTab,
    profile: settings.profile,
    clients: store.clients,
    cases: store.cases,
    sessions: store.sessions,
    executions: store.executions,
    borrowings: store.borrowings,
    notes: store.notes,
    reviewCasesRef: store.reviewCasesRef,
    financeTransactions: store.financeTransactions,
    clientAgreedFees: settings.clientAgreedFees,
    clientSettlements: settings.clientSettlements,
    phoneDocuments: store.phoneDocuments,
    scannedCaseDocuments: store.scannedCaseDocuments,
    showToast,
  });

  const androidNotices = useOfficeNotices(isActiveProfile(roleProfile), (target) => {
    if (target.kind === 'session' && canAccessModule(roleProfile, 'calendar-sessions')) {
      modals.handleNavigateToSession(target.date, target.sessionId);
    } else if (target.kind === 'approvals' && roleProfile?.role === 'general_manager' && canAccessModule(roleProfile, 'mesh-sync')) {
      sync.handleNavigateToApprovals();
    }
  });
  useEffect(() => {
    if (session.state.revoked || session.state.localOnly) void clearNativeNoticeIdentity();
  }, [session.state.revoked, session.state.localOnly]);

  onCaseUpdatedRef.current = (updatedCase: CaseItem) => {
    modals.setSelectedCaseForDetails((prev) =>
      prev && prev.id === updatedCase.id ? updatedCase : prev
    );
  };

  // Arabic Clock for Footer
  const [currentTimeStr, setCurrentTimeStr] = useState('');
  useEffect(() => {
    if (!isOfficeHostEdition()) return;
    const api = (window as any).electronAPI;
    if (!api?.p2p?.getDevices) return;
    let cancelled = false;
    const read = () => {
      Promise.resolve(api.p2p.getDevices())
        .then((res: any) => {
          if (cancelled) return;
          const list = Array.isArray(res) ? res : res?.devices || res?.data?.devices || res?.data || null;
          if (!Array.isArray(list)) return;
          const active = list.filter((d: any) => d && d.isActive !== false && d.status !== 'revoked' && d.revokedAt == null);
          setOfficePairedDevices(active.length);
        })
        .catch(() => {});
    };
    read();
    const timer = setInterval(read, 60000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    const updateTime = () => {
      setCurrentTimeStr(
        formatDate(new Date())
      );
    };
    updateTime();
    const interval = setInterval(updateTime, 60000);
    return () => clearInterval(interval);
  }, []);

  // -------------------------------------------------------------------------
  // Role & branch scoping. Every list the UI renders is filtered here first, so
  // a branch manager never sees another branch's rows and the assistant build
  // never receives finance. The hub enforces the same matrix on the server.
  // -------------------------------------------------------------------------
  const canAccess = React.useCallback(
    (module: string) => canAccessModule(roleProfile, module),
    [roleProfile]
  );

  const visibleClients = React.useMemo(() => scopeToBranch(store.clients, roleProfile), [store.clients, roleProfile]);
  const visibleCases = React.useMemo(() => scopeToBranch(store.cases, roleProfile), [store.cases, roleProfile]);
  const visibleSessions = React.useMemo(() => scopeToBranch(store.sessions, roleProfile), [store.sessions, roleProfile]);
  const visibleExecutions = React.useMemo(() => scopeToBranch(store.executions, roleProfile), [store.executions, roleProfile]);
  const visibleBorrowings = React.useMemo(() => scopeToBranch(store.borrowings, roleProfile), [store.borrowings, roleProfile]);
  const visibleNotes = React.useMemo(() => scopeToBranch(store.notes, roleProfile), [store.notes, roleProfile]);

  // إشعارات الشريط: التعديلات المستنية قرار المكتب، وبعدها جلسات النهارده وبكره.
  const tickerNotices = React.useMemo(
    () => buildTickerNotices({ sessions: visibleSessions, pendingApprovals: sync.pendingApprovals }),
    [visibleSessions, sync.pendingApprovals]
  );

  // آخر ما تمت مزامنته: أحدث السجلات من كل نوع، لعرضها في شاشة المزامنة على التليفون.
  const recentSyncItems = React.useMemo(() => {
    const stamp = (r: any): number => {
      const raw = r?.updatedAt ?? r?.updated_at ?? r?.lastModified ?? r?.last_modified ?? r?.createdAt ?? r?.created_at ?? r?.deletedAt;
      if (typeof raw === 'number') return raw;
      const t = raw ? Date.parse(String(raw)) : NaN;
      if (Number.isFinite(t)) return t;
      const d = Date.parse(String(r?.date || ''));
      return Number.isFinite(d) ? d : 0;
    };
    const docs = [...(store.scannedCaseDocuments || []), ...(store.phoneDocuments || [])];
    const rows: Array<{ type: string; title: string; sub?: string; ts: number; source?: string }> = [];
    for (const c of visibleClients || []) rows.push({ type: 'موكل', title: (c as any).name || 'بدون اسم', sub: (c as any).phone || '', ts: stamp(c), source: (c as any).device_type });
    for (const c of visibleCases || []) rows.push({ type: 'قضية', title: `قضية ${(c as any).no || 'بدون رقم'}`, sub: (c as any).client || (c as any).court || '', ts: stamp(c), source: (c as any).device_type });
    for (const c of visibleSessions || []) rows.push({ type: 'جلسة', title: `جلسة ${(c as any).date || ''}`.trim(), sub: (c as any).court || (c as any).caseNo || '', ts: stamp(c), source: (c as any).device_type });
    for (const c of visibleExecutions || []) rows.push({ type: 'إعلان/تنفيذ', title: `${(c as any).type || 'إجراء'} ${(c as any).caseNo || ''}`.trim(), sub: (c as any).client || '', ts: stamp(c), source: (c as any).device_type });
    for (const c of visibleNotes || []) rows.push({ type: 'ملاحظة', title: (c as any).title || 'ملاحظة', sub: (c as any).caseNo || (c as any).clientName || '', ts: stamp(c), source: (c as any).device_type });
    for (const d of docs) rows.push({ type: 'مستند', title: (d as any).fileName || (d as any).name || 'مستند', sub: (d as any).caseNo || '', ts: stamp(d), source: (d as any).device_type });
    return rows.filter((r) => r.ts > 0).sort((a, b) => b.ts - a.ts).slice(0, 8);
  }, [visibleClients, visibleCases, visibleSessions, visibleExecutions, visibleNotes, store.scannedCaseDocuments, store.phoneDocuments]);
  const visibleFinance = React.useMemo(
    () => scopeToBranch(store.financeTransactions, roleProfile),
    [store.financeTransactions, roleProfile]
  );

  React.useEffect(() => {
    if (!roleProfile) return;
    if (!canAccessModule(roleProfile, activeTab)) setActiveTab('dashboard');
  }, [activeTab, roleProfile]);

  // مسحة أسبوعية للمصروفات الميدانية على التليفون بس: المكتب بيحتفظ بنسخته.
  React.useEffect(() => {
    if (!isNativeShell()) return;
    const run = () => {
      const result = runFieldExpenseSweep(store.financeTransactions || []);
      if (result.ran && result.purged.length > 0) {
        store.setFinanceTransactions((prev) => (prev || []).filter((row: any) => !result.purged.includes(String(row?.id || ''))));
      }
    };
    run();
    const onVisible = () => { if (!document.hidden) run(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible); };
  }, [store.financeTransactions?.length]);

  // وحدة اتقفلت لحساب = بياناتها تتشال من الجهاز نفسه، مش تختفي من الشاشة بس.
  const moduleSignature = `${roleProfile?.uid || ''}|${roleProfile?.role || ''}|${(roleProfile?.modules || []).join(',')}`;
  React.useEffect(() => {
    if (!roleProfile) return;
    const cleared = pruneClosedModuleCaches(roleProfile);
    if (cleared.length === 0) return;
    if (cleared.includes('clients')) store.setClients([]);
    if (cleared.includes('cases')) store.setCases([]);
    if (cleared.includes('calendar-sessions')) store.setSessions([]);
    if (cleared.includes('execution-notices')) store.setExecutions([]);
    if (cleared.includes('borrowing')) store.setBorrowings([]);
    if (cleared.includes('notes')) { store.setNotes([]); store.setAudioNotes([]); }
    if (cleared.includes('review-cases')) store.setReviewCases([]);
    if (cleared.includes('case-document-scanner')) { store.setPhoneDocuments([]); store.setScannedCaseDocuments([]); }
    if (cleared.includes('finance')) {
      // المالية مقفولة: صفوف المكتب بتتشال، وصفوف المصروفات الميدانية بتفضل
      store.setFinanceTransactions((prev) => filterRowsByOwnership('pro_finance_transactions', prev || [], roleProfile).kept);
    }
    else if (cleared.includes('field-expenses')) {
      store.setFinanceTransactions((prev) => (prev || []).filter((t: any) => !String(t?.scope || '').toLowerCase().includes('field')));
    }
  }, [moduleSignature]);

  // مزامنة عند الفتح: كل شاشة قوائم بتسحب آخر نسخة من المكتب أول ما تتفتح،
  // وكذلك نوافذ ملف الموكل وملف القضية. فيه حاجز 4 ثواني عشان التنقل السريع
  // بين الشاشات ما يضربش المكتب بطلبات متكررة.
  const openSyncLastRunRef = React.useRef<number>(0);
  // مرجع حيّ لأحدث قيم المزامنة، عشان دالة المزامنة عند الفتح تفضل ثابتة
  // وما تتكررش مع كل رسمة (وإلا الحاجز الزمني يبلع فتح النوافذ).
  const syncEnvRef = React.useRef<any>(null);
  syncEnvRef.current = { roleProfile, session, runSyncCycle: sync.runSyncCycle };

  const logOpenSync = React.useCallback((reason: string, extra?: Record<string, any>) => {
    if (typeof window === 'undefined') return;
    const w = window as any;
    w.__legalaiLastOpenSync = { reason, at: new Date().toISOString(), ...(extra || {}) };
    w.__legalaiOpenSyncLog = Array.isArray(w.__legalaiOpenSyncLog) ? [...w.__legalaiOpenSyncLog, reason] : [reason];
  }, []);

  const syncOnOpen = React.useCallback(
    async (reason: string, moduleId?: string) => {
      const env = syncEnvRef.current || {};
      const now = Date.now();
      if (now - openSyncLastRunRef.current < 4000) return;
      openSyncLastRunRef.current = now;

      // الصلاحية تُقرأ من المكتب لحظة الفتح، مش من نسخة محفوظة وقت تشغيل التطبيق.
      let liveProfile = env.roleProfile;
      try {
        await env.session?.refresh?.();
        liveProfile = readLiveProfile() || liveProfile;
      } catch {
        /* المكتب مش متاح: نستخدم آخر صلاحيات معروفة */
      }

      // شاشة صلاحيتها مقفولة: مفيش سحب ومفيش دفع.
      if (moduleId && !canAccessModule(liveProfile, moduleId)) {
        logOpenSync(`${reason}#blocked`, { blockedByPermission: moduleId });
        return;
      }

      try {
        await env.runSyncCycle?.({ isManual: false });
      } catch {
        /* المكتب مش متاح: الشغل يكمل محلياً زي ما هو */
      }
      logOpenSync(reason);
    },
    [logOpenSync]
  );

  const LIST_TABS: TabId[] = [
    'dashboard',
    'clients',
    'calendar-sessions',
    'cases',
    'folder-tree',
    'case-document-scanner',
    'review-cases',
    'execution-notices',
    'borrowing',
    'notes',
    'finance',
    'encyclopedia',
    'field-expenses',
    'users-sync',
  ];

  // نعيد المزامنة عند تغيّر الصلاحيات كذلك: أول ما تتفتح صلاحية شاشة،
  // الشاشة بتبدأ تزامن من غير ما التطبيق يتقفل ويتفتح.
  const permissionSignature = React.useMemo(
    () => `${roleProfile?.role || ''}|${(roleProfile?.modules || []).join(',')}`,
    [roleProfile]
  );

  React.useEffect(() => {
    if (!LIST_TABS.includes(activeTab)) return;
    void syncOnOpen(`tab:${activeTab}`, activeTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, permissionSignature, syncOnOpen]);

  // تحقق العنوان لا يلغي الربط لو جهاز المكتب مش متاح مؤقتاً.
  React.useEffect(() => {
    let cancelled = false;
    void validateStoredHubAddress().then((result) => {
      if (cancelled) return;
      if (result.cleared) {
        try {
          (window as any).__legalaiHubAddressCheck = { at: new Date().toISOString(), cleared: result.base || 'stale' };
        } catch {}
        void session.refresh();
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // تنبيهات الجلسات: تتجدول على الجهاز (تليفون) أو كتنبيه نظام (كمبيوتر)،
  // وبتتحدث مع أي تغيير في الجلسات أو في إعدادات التوقيت.
  const [reminderSettingsVersion, setReminderSettingsVersion] = React.useState(0);
  React.useEffect(() => {
    const bump = () => setReminderSettingsVersion((v) => v + 1);
    window.addEventListener('legalai-reminders-updated', bump);
    return () => window.removeEventListener('legalai-reminders-updated', bump);
  }, []);
  React.useEffect(() => {
    const run = () => {
      if (isNativeShell() && (session.state.revoked || session.state.status === 'disabled')) {
        void clearLocalAgenda().catch(() => {});
        return;
      }
      if (isNativeShell() && !isActiveProfile(roleProfile)) return;
      void syncSessionReminders((isNativeShell() ? visibleSessions : store.sessions) || [], {
        diag: {
          deviceId: (() => { try { return readHubIdentity()?.deviceId || ''; } catch { return ''; } })(),
          hasToken: (() => { try { return Boolean(readHubIdentity()?.token); } catch { return false; } })(),
          storeSessions: (store.sessions || []).length,
          visibleSessions: (visibleSessions || []).length,
          role: roleProfile?.role || '',
          hubRole: session.state.profile?.role || '',
          hubSource: session.state.profile ? 'hub-profile' : 'none',
          branch: roleProfile?.branchId || '',
        },
      }).catch(() => {
        /* Unlike the live feed, scheduled local reminders do not need a hub. */
      });
    };
    run();
    const onVisible = () => { if (!document.hidden) run(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible); };
  }, [store.sessions, visibleSessions, roleProfile, reminderSettingsVersion, session.state.revoked, session.state.status]);

  React.useEffect(() => {
    if (!modals.selectedDossierClient && !modals.selectedCaseForDetails) return;
    void syncOnOpen(
      modals.selectedCaseForDetails ? 'modal:case-file' : 'modal:client-dossier',
      modals.selectedCaseForDetails ? 'cases' : 'clients'
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modals.selectedDossierClient, modals.selectedCaseForDetails, syncOnOpen]);

  if (!isActiveProfile(roleProfile)) {
    return <SessionGate session={session} />;
  }

  return (
    <div
      style={{ height: 'calc(100dvh / var(--ui-zoom, 1))' }}
      className={`app-zoom-root relative overflow-hidden flex flex-col antialiased text-right theme-${settings.themeMode} palette-${settings.palette} ${
        settings.themeMode === 'light'
          ? 'bg-gradient-to-br from-slate-100/90 via-amber-50/20 to-sky-50/30 text-slate-900'
          : 'bg-[#030712] text-slate-100'
      }`}
    >
      {/* Liquid Glass Dynamic Ambient Background Orbs */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <div
          className={`absolute -top-32 -right-32 w-[32rem] h-[32rem] rounded-full blur-3xl ${settings.themeMode === 'light' ? 'opacity-35' : 'opacity-25'} liquid-orb-1 transition-all duration-700`}
          style={{ background: settings.orbBackgrounds.orb1 }}
        />
        <div
          className={`absolute top-1/3 -left-32 w-[34rem] h-[34rem] rounded-full blur-3xl ${settings.themeMode === 'light' ? 'opacity-35' : 'opacity-25'} liquid-orb-2 transition-all duration-700`}
          style={{ background: settings.orbBackgrounds.orb2 }}
        />
        <div
          className={`absolute -bottom-32 right-1/4 w-[32rem] h-[32rem] rounded-full blur-3xl ${settings.themeMode === 'light' ? 'opacity-30' : 'opacity-20'} liquid-orb-3 transition-all duration-700`}
          style={{ background: settings.orbBackgrounds.orb3 }}
        />
      </div>

      {/* شاشة تحضير مسمّاة: المكتب ما يبانش فاضي ولا نصّه فاضي وهو بيجهّز */}
      {sync.firstLoadPending && (
        <StartupPrepScreen
          step={isOfficeHostEdition() ? 'بنجهّز بيانات المكتب على الجهاز ده…' : (sync.syncStatus === 'syncing' ? 'بنوصل بالمكتب…' : 'بيجهّز قاعدة البيانات… بنقرا سجلات المكتب')}
          detail={sync.syncErrorDetail || undefined}
          onRetry={sync.handleManualSync}
        />
      )}

      {/* المكتب مش واصل: الشل بيفتح محلياً، ولازم يقولها صريح — مش يسيب
          المستخدم فاكر إن شغله وصل المكتب. */}
      {!isOfficeHostEdition() && !sync.firstLoadPending && (sync.syncStatus === 'offline' || sync.syncStatus === 'error') && (
        <div
          data-offline-local-mode="1"
          role="status"
          className="relative z-20 mx-2 mt-1 rounded-xl border border-amber-400/50 bg-amber-400/10 px-3 py-1.5 text-[11.5px] leading-5 text-amber-900 dark:text-amber-200"
        >
          <b>المكتب مش واصل — شغال على البيانات المحلية.</b> كل تعديل بيتسجل على الجهاز ده،
          وأول ما المكتب يرجع هيتزامن تلقائياً. آخر مزامنة ناجحة: {sync.lastSyncTime || 'لسه مفيش'}.
        </div>
      )}

      {/* Main App Wrapper */}
      <div className={`relative z-10 flex flex-1 min-h-0 overflow-hidden${sync.firstLoadPending ? ' invisible' : ''}`}>
        {/* Sidebar */}
        <Sidebar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          brandTitle={settings.profile.name || UI.t02}
          tomorrowSessionCount={store.tomorrowCount}
          reviewCasesCount={store.reviewCases.length}
          pendingApprovalsCount={sync.pendingMeshApprovalsCount}
          themeMode={settings.themeMode}
          isCollapsed={settings.isSidebarCollapsed}
          onToggleCollapse={settings.handleToggleSidebar}
          profile={roleProfile}
          hidePcOnly={isNativeShell()}
        />

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col overflow-hidden min-w-0">
          {/* Top Navbar */}
          <TopNavbar
            signedIn={{ displayName: roleProfile?.displayName, role: roleProfile?.role }}
            clients={visibleClients}
            cases={visibleCases}
            documents={[...store.phoneDocuments, ...store.scannedCaseDocuments]}
            sessions={visibleSessions}
            executions={visibleExecutions}
            profile={settings.profile}
            themeMode={settings.themeMode}
            isSidebarCollapsed={settings.isSidebarCollapsed}
            onToggleSidebarCollapse={settings.handleToggleSidebar}
            onToggleTheme={settings.handleToggleTheme}
            onOpenClientModal={() => {
              modals.setEditingClient(null);
              modals.setIsClientModalOpen(true);
            }}
            onOpenCaseModal={() => {
              modals.setEditingCase(null);
              modals.setIsCaseModalOpen(true);
            }}
            onOpenSessionModal={() => {
              modals.setEditingSession(null);
              modals.setSessionInitialDate(undefined);
              modals.setIsSessionModalOpen(true);
            }}
            onOpenExecutionModal={() => {
              modals.setEditingExecution(null);
              modals.setExecutionInitialDate(undefined);
              modals.setIsExecutionModalOpen(true);
            }}
            onOpenBorrowModal={() => {
              modals.setEditingBorrow(null);
              modals.setIsBorrowModalOpen(true);
            }}
            onOpenNoteModal={() => {
              modals.setEditingNote(null);
              modals.setNoteInitialCaseId(undefined);
              modals.setIsNoteModalOpen(true);
            }}
            onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
            onSendWhatsAppSummary={modals.handleSendWhatsAppSummary}
            onOpenTransactionModal={() => {
              modals.setEditingTransaction(null);
              modals.setTransactionInitialType('income');
              modals.setTransactionInitialClientId(undefined);
              modals.setIsTransactionModalOpen(true);
            }}
            approachingSessions={store.approachingSessions}
            androidNotices={androidNotices}
            onSimulatePushNotification={androidNotices ? undefined : () => modals.triggerSimulationRef.current?.()}
            onNavigateToSession={modals.handleNavigateToSession}
            syncStatus={sync.syncStatus}
            pushPending={sync.pushPending}
            pushPendingMessage={sync.pushPendingMessage}
            lastSyncTime={sync.lastSyncTime}
            lastSuccessfulUploadAt={sync.lastSuccessfulUploadAt}
            onTriggerSync={sync.handleManualSync}
            onOpenPhoneFiles={() => modals.setIsPhoneFilesOpen(true)}
            onOpenAIAssistant={() => setActiveTab('ai-assistant')}
            pendingApprovals={sync.pendingApprovals}
            onNavigateToApprovals={sync.handleNavigateToApprovals}
            roleProfile={roleProfile}
          />

          {/* شريط الإشعارات: سطر واحد تحت الهيدر، الإشعارات بتعدي فيه واحدة ورا التانية */}
          <StorageHealthBanner />
      <NotificationTicker
            notices={tickerNotices}
            onOpen={(notice) => {
              if (notice.kind === 'approval') {
                sync.handleNavigateToApprovals();
                return;
              }
              if (notice.sessionDate) modals.handleNavigateToSession(notice.sessionDate, notice.sessionId);
            }}
          />

          {/* شريط تنبيه النسخ الاحتياطي للمكتب بس: التليفون مش بيعمل نسخ. */}
          {!isNativeShell() && <BackupBanner state={desktopBackup} onSettings={() => setActiveTab('settings')} />}

          {/* Tab Views Container */}
          <main
            className={`flex-1 min-h-0 w-full max-w-full p-2 sm:p-3 md:p-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-4 bg-slate-50 dark:bg-[#030712] ${
              activeTab === 'gov-browser'
                ? 'flex flex-col overflow-hidden'
                : 'overflow-y-auto overflow-x-hidden max-md:pb-0'
            }`}
          >
            {activeTab === 'dashboard' && (
              <DashboardTab
                profile={settings.profile}
                clients={visibleClients}
                cases={visibleCases}
                sessions={visibleSessions}
                executions={visibleExecutions}
                borrowingsCount={store.borrowings.filter((b) => b.status !== 'تم الاسترداد' && b.loan_status !== 'تم الاسترداد').length}
                welcomeUser={settings.welcomeUser}
                welcomeRole={settings.welcomeRole}
                financeIncome={store.totalFinanceIncome}
                financeRemaining={store.totalFinanceOutstanding}
                onNavigateTab={setActiveTab}
                onOpenSessionModal={() => {
                  modals.setEditingSession(null);
                  modals.setSessionInitialDate(undefined);
                  modals.setIsSessionModalOpen(true);
                }}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onNotify={showToast}
                canAccess={canAccess}
              />
            )}

            {activeTab === 'clients' && canAccess('clients') && (
              <ClientsTab
                clients={visibleClients}
                cases={visibleCases}
                onOpenAddModal={() => {
                  modals.setEditingClient(null);
                  modals.setIsClientModalOpen(true);
                }}
                onEditClient={(cl) => {
                  modals.setEditingClient(cl);
                  modals.setIsClientModalOpen(true);
                }}
                onOpenDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, `موكل: ${title}`)}
                onDeleteClient={store.handleDeleteClient}
                canManageRecords={roleProfile?.role === 'general_manager'}
              />
            )}

            {activeTab === 'calendar-sessions' && canAccess('calendar-sessions') && (
              <CalendarSessionsTab
                sessions={visibleSessions}
                executions={visibleExecutions}
                clients={visibleClients}
                cases={visibleCases}
                profile={settings.profile}
                initialSelectedDate={modals.calendarTargetDate}
                initialSessionId={modals.calendarTargetSessionId}
                onOpenAddModal={(date) => {
                  modals.setEditingSession(null);
                  modals.setSessionInitialDate(date);
                  modals.setSessionInitialCaseNo(undefined);
                  modals.setSessionInitialClient(undefined);
                  modals.setSessionInitialCourt(undefined);
                  modals.setIsSessionModalOpen(true);
                }}
                onEditSession={(s) => {
                  modals.setEditingSession(s);
                  modals.setIsSessionModalOpen(true);
                }}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, `جلسة: ${title}`)}
                onDeleteSession={store.handleDeleteSession}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onOpenCaseDetails={modals.handleOpenCaseDetails}
                onNotify={showToast}
              />
            )}

            {activeTab === 'cases' && canAccess('cases') && (
              <CasesTab
                onOpenCaseFolder={(cs) => void modals.openCaseFolder({ id: cs.id, no: cs.no, client: cs.client })}
                onOpenFolderTree={(ctx) => {
                  setFolderTreeContext(ctx || {});
                  setActiveTab('folder-tree');
                }}
                cases={visibleCases}
                clients={visibleClients}
                sessions={visibleSessions}
                notes={visibleNotes}
                onOpenAddModal={() => {
                  modals.setEditingCase(null);
                  modals.setIsCaseModalOpen(true);
                }}
                onEditCase={(cs) => {
                  modals.setEditingCase(cs);
                  modals.setIsCaseModalOpen(true);
                }}
                onDeleteCase={store.handleDeleteCase}
                canManageRecords={roleProfile?.role === 'general_manager'}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onOpenCaseDetails={modals.handleOpenCaseDetails}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, `قضية: ${title}`)}
                onOpenNoteForCase={modals.handleOpenAddNoteForCase}
              />
            )}

            {activeTab === 'folder-tree' && canAccess('folder-tree') && (
              <CaseFolderTreeTab
                clients={visibleClients}
                clientsBasePath={settings.clientsBasePath}
                initialClient={folderTreeContext.clientName}
                initialCaseNo={folderTreeContext.caseNo}
                onBack={() => setActiveTab('cases')}
                onNotify={showToast}
              />
            )}

            {activeTab === 'case-document-scanner' && canAccess('case-document-scanner') && (
              <CaseDocumentScanner
                clients={visibleClients}
                cases={visibleCases}
                documents={store.scannedCaseDocuments}
                initialCase={modals.scannerInitialCase}
                initialClient={modals.scannerInitialClient}
                clientsBasePath={settings.clientsBasePath}
                isDark={settings.themeMode === 'dark'}
                onSaveDocument={store.handleSaveScannedCaseDocument}
                onDeleteDocument={store.handleDeleteScannedCaseDocument}
                onNotify={showToast}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, title)}
                onExitScanner={() => setActiveTab('cases')}
              />
            )}

            {activeTab === 'review-cases' && canAccess('review-cases') && (
              <ReviewCasesTab
                items={store.reviewCases}
                cases={visibleCases}
                clients={visibleClients}
                sessions={visibleSessions}
                profile={settings.profile}
                onAddCases={store.handleAddReviewCases}
                onUpdateItem={store.handleUpdateReviewCase}
                onDeleteItem={store.handleDeleteReviewCase}
                onClearAll={store.handleClearReviewCases}
                onOpenCaseDetails={modals.handleOpenCaseDetails}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onNotify={showToast}
                canDelete={roleProfile?.role === 'general_manager' || !roleProfile}
                canAssign={
                  !roleProfile ||
                  roleProfile.role === 'general_manager' ||
                  roleProfile.role === 'branch_manager'
                }
              />
            )}

            {activeTab === 'execution-notices' && canAccess('execution-notices') && (
              <ExecutionNoticesTab
                executions={visibleExecutions}
                clients={visibleClients}
                onOpenAddModal={() => {
                  modals.setEditingExecution(null);
                  modals.setExecutionInitialDate(undefined);
                  modals.setIsExecutionModalOpen(true);
                }}
                onEditExecution={(e) => {
                  modals.setEditingExecution(e);
                  modals.setIsExecutionModalOpen(true);
                }}
                onDeleteExecution={store.handleDeleteExecution}
                canManageRecords={roleProfile?.role === 'general_manager'}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, `إجراء: ${title}`)}
                noticesBasePath={settings.clientsBasePath || undefined}
                profile={roleProfile}
                onNotify={showToast}
              />
            )}

            {activeTab === 'borrowing' && canAccess('borrowing') && (
              <BorrowingTab
                borrowings={visibleBorrowings}
                clients={visibleClients}
                onOpenAddModal={() => {
                  modals.setEditingBorrow(null);
                  modals.setIsBorrowModalOpen(true);
                }}
                onEditBorrow={(b) => {
                  modals.setEditingBorrow(b);
                  modals.setIsBorrowModalOpen(true);
                }}
                onToggleStatus={store.handleToggleBorrowStatus}
                onDeleteBorrow={store.handleDeleteBorrow}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, `إعارة: ${title}`)}
              />
            )}

            {activeTab === 'notes' && canAccess('notes') && (
              <NotesTab
                notes={visibleNotes}
                cases={visibleCases}
                clients={visibleClients}
                profile={settings.profile}
                onOpenAddModal={(caseId) => {
                  modals.setEditingNote(null);
                  modals.setNoteInitialCaseId(caseId);
                  modals.setIsNoteModalOpen(true);
                }}
                onEditNote={(note) => {
                  modals.setEditingNote(note);
                  modals.setNoteInitialCaseId(note.caseId);
                  modals.setIsNoteModalOpen(true);
                }}
                onDeleteNote={store.handleDeleteNote}
                onTogglePin={store.handleTogglePinNote}
                onSelectCase={() => {
                  setActiveTab('cases');
                }}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onNotify={showToast}
              />
            )}

            {activeTab === 'finance' && canAccess('finance') && (
              <FinanceTab
                transactions={visibleFinance}
                clients={visibleClients}
                cases={visibleCases}
                profile={settings.profile}
                clientAgreedFees={settings.clientAgreedFees}
                clientSettlements={settings.clientSettlements}
                agreedFees={settings.clientAgreedFees}
                settlements={settings.clientSettlements}
                onOpenTransactionModal={(type, clientId, editing) => {
                  modals.setEditingTransaction(editing || null);
                  modals.setTransactionInitialType(type || 'income');
                  modals.setTransactionInitialClientId(clientId);
                  modals.setIsTransactionModalOpen(true);
                }}
                onOpenAddTransaction={(type, clientId) => {
                  modals.setEditingTransaction(null);
                  modals.setTransactionInitialType(type);
                  modals.setTransactionInitialClientId(clientId);
                  modals.setIsTransactionModalOpen(true);
                }}
                canManageRecords={roleProfile?.role === 'general_manager'}
                onEditTransaction={(tx) => {
                  modals.setEditingTransaction(tx);
                  modals.setTransactionInitialType(tx.type);
                  modals.setTransactionInitialClientId(tx.clientId);
                  modals.setIsTransactionModalOpen(true);
                }}
                onDeleteTransaction={store.handleDeleteTransaction}
                onUpdateAgreedFee={settings.handleUpdateAgreedFee}
                onToggleSettlement={settings.handleToggleSettlement}
                onOpenStatementModal={(client, receiptTx) => {
                  modals.setStatementClient(client);
                  modals.setStatementReceiptTx(receiptTx || null);
                  modals.setIsStatementModalOpen(true);
                }}
                onPrintStatement={(client) => {
                  modals.setStatementClient(client);
                  modals.setStatementReceiptTx(null);
                  modals.setIsStatementModalOpen(true);
                }}
                onPrintReceipt={(tx) => {
                  const client = store.clients.find((c) => c.id === tx.clientId || c.name === tx.clientName) || null;
                  modals.setStatementClient(client);
                  modals.setStatementReceiptTx(tx);
                  modals.setIsStatementModalOpen(true);
                }}
                onOpenClientDossier={(cl) => modals.setSelectedDossierClient(cl)}
                onNotify={showToast}
              />
            )}

            {activeTab === 'ai-assistant' && canAccess('ai-assistant') && (
              <AIAssistantTab
                onNavigateTab={setActiveTab}
                initialCategory={modals.aiStudioInitialCategory}
                initialType={modals.aiStudioInitialType}
                draftSeed={aiDraftSeed}
                profile={settings.profile}
                onSaveProfile={settings.handleSaveProfile}
                cases={visibleCases}
                clients={visibleClients}
                sessions={visibleSessions}
                executions={visibleExecutions}
                notes={visibleNotes}
                documents={[...store.scannedCaseDocuments, ...store.phoneDocuments]}
                onAddCase={store.handleAddCaseFromAI}
                onAddNotice={(newNotice) => {
                  store.handleSaveExecution({
                    type: newNotice.type || 'إعلان قضائي',
                    caseNo: newNotice.caseNo || '',
                    client: newNotice.client || 'الموكل الطالب',
                    caseType: newNotice.caseType || 'صحيفة دعوى',
                    date: newNotice.date || new Date().toISOString().split('T')[0],
                    court: newNotice.court,
                    action: newNotice.action || 'إعلان على يد محضر',
                  });
                }}
                onAddSession={(sessionData) => store.handleSaveSession(sessionData)}
                onAddNote={(noteData) => store.handleSaveNote(noteData)}
                onNotify={showToast}
                officeName={settings.profile?.name || SHARED.t01}
              />
            )}

            {activeTab === 'gov-browser' && canAccess('gov-browser') && (
              <GovBrowserTab
                appUiZoom={settings.uiZoom ?? DEFAULT_UI_ZOOM}
                onNotify={showToast}
              />
            )}

            {activeTab === 'encyclopedia' && canAccess('encyclopedia') && (
              <EncyclopediaTab
                initialQuery={encyclopediaQuery}
                basePath={settings.basePath}
                clientsBasePath={settings.clientsBasePath}
                profile={settings.profile}
                onNavigateSettings={() => setActiveTab('settings')}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, `موسوعة: ${title}`)}
                onOpenAddNoticeModal={() => {
                  modals.setEditingExecution(null);
                  modals.setExecutionInitialDate(undefined);
                  modals.setIsExecutionModalOpen(true);
                }}
                onNavigateNotices={() => setActiveTab('execution-notices')}
                onNavigateCases={() => setActiveTab('cases')}
                onNavigateClients={() => setActiveTab('clients')}
                onOpenAIStudio={(cat, title) => {
                  modals.setAiStudioInitialCategory(cat || 'civil');
                  modals.setAiStudioInitialType(title || '');
                  setActiveTab('ai-assistant');
                }}
                onAddCase={store.handleAddCaseFromAI}
                onAddNotice={(newNotice) => {
                  store.handleSaveExecution({
                    type: newNotice.type || 'إعلان قضائي',
                    caseNo: newNotice.caseNo || '',
                    client: newNotice.client || 'الموكل الطالب',
                    caseType: newNotice.caseType || 'صحيفة دعوى',
                    date: newNotice.date || new Date().toISOString().split('T')[0],
                    court: newNotice.court,
                    action: newNotice.action || 'إعلان على يد محضر',
                  });
                }}
                onNotify={showToast}
              />
            )}

            {activeTab === 'field-expenses' && canAccess('field-expenses') && (
              <FieldExpensesTab
                actor={deskUserProfile || roleProfile}
                readOnly={roleProfile?.uid === 'office'}
                transactions={visibleFinance}
                cases={visibleCases}
                onSave={store.handleSaveTransaction}
                onDelete={store.handleDeleteTransaction}
                onNotify={showToast}
              />
            )}

            {/* التبويب التاني (الربط والمزامنة) مش موجود على نسخة المكتب: اللوحة وراه
                مش بتركّب هناك أصلاً، فتبويب ظاهر بيفتح على مساحة بيضا أسوأ من غيابه. */}
            {activeTab === 'users-sync' && !isOfficeHostEdition() && canAccess('mesh-sync') && (
              <div role="tablist" dir="rtl" className="mx-1 mb-1 flex items-end gap-1 border-b border-slate-200/70 dark:border-white/10">
                <button
                  type="button" role="tab" aria-selected={usersSyncTab === 'users'}
                  onClick={() => { setUsersSyncTab('users'); setActiveTab('users-sync'); }}
                  className={`rounded-t-lg px-4 py-2 text-xs font-bold cursor-pointer transition ${usersSyncTab === 'users' ? 'bg-white/10 text-amber-300 ring-1 ring-amber-400/40' : 'text-slate-400 hover:text-slate-200'}`}
                >المستخدمون والصلاحيات</button>
                <button
                  type="button" role="tab" aria-selected={usersSyncTab === 'sync'}
                  onClick={() => { setUsersSyncTab('sync'); setActiveTab('users-sync'); }}
                  className={`rounded-t-lg px-4 py-2 text-xs font-bold cursor-pointer transition ${usersSyncTab === 'sync' ? 'bg-white/10 text-amber-300 ring-1 ring-amber-400/40' : 'text-slate-400 hover:text-slate-200'}`}
                >الربط والمزامنة</button>
              </div>
            )}

            <RecoveredStoreBanner />

            {getOfficeCacheReadFailure() !== '' && (
              <div
                data-office-cache-read-failed="1"
                role="alert"
                className="mx-1 mb-2 rounded-xl border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-[11.5px] leading-5 text-rose-800 dark:text-rose-200"
              >
                <b>مقدرناش نقرأ بيانات المكتب من التخزين.</b> مفيش حاجة اتمسحت، بس البرنامج مش شايف السجلات
                دلوقتي. البرنامج بيرفض أي محاولة حفظ على البيانات دي لحد ما تقفله وتفتحه تاني، عشان ما نكتبش فوق بياناتك. لو المشكلة فضلت قول للمكتب.
              </div>
            )}

            {!isOfficeHostEdition() && getHubBaseUrlResult().ok === false && (
              <div
                data-hub-url-read-failed="1"
                role="alert"
                className="mx-1 mb-2 rounded-xl border border-amber-400/60 bg-amber-400/10 px-3 py-2 text-[11.5px] leading-5 text-amber-900 dark:text-amber-200"
              >
                <b>مقدرناش نقرأ عنوان المكتب من التخزين.</b> البرنامج مش عارف يروح للمكتب، فممكن تلاقيه
                بيقول «مش مربوط» وهو مربوط. جرّب تقفله وتفتحه تاني، ولو المشكلة فضلت اكتب العنوان من شاشة الربط.
              </div>
            )}

            {!isOfficeHostEdition() && getSecureStoreInitError() !== '' && (
              <div
                data-secure-store-failed="1"
                role="alert"
                className="mx-1 mb-2 rounded-xl border border-amber-400/60 bg-amber-400/10 px-3 py-2 text-[11.5px] leading-5 text-amber-900 dark:text-amber-200"
              >
                <b>مقدرناش نحمّل بيانات الربط المشفّرة عند فتح البرنامج.</b> المكتب شغال وبياناتك في مكانها،
                لكن المزامنة مع المكتب ممكن تكون واقفة لحد ما تقفل البرنامج وتفتحه تاني. لو فضلت، قول للمكتب.
              </div>
            )}

            {!isOfficeHostEdition() && getDeviceIdReadFailure() !== '' && (
              <div
                data-device-id-read-failed="1"
                role="alert"
                className="mx-1 mb-2 rounded-xl border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-[11.5px] leading-5 text-rose-800 dark:text-rose-200"
              >
                <b>مش عارفين هوية الجهاز على التخزين.</b> يعني البرنامج مش قادر يقول للمكتب مين الجهاز،
                فالمزامنة مع المكتب واقفة والبيانات بتتحفظ على الجهاز بس. جرّب تقفل البرنامج وتفتحه تاني،
                ولو المشكلة فضلت قول للمكتب.
              </div>
            )}

            {settings.preferencesReadable === false && (
              <div
                data-preferences-read-failed="1"
                role="alert"
                className="mx-1 mb-2 rounded-xl border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-[11.5px] leading-5 text-rose-800 dark:text-rose-200"
              >
                <b>مقدرناش نقرأ إعداداتك المحفوظة من التخزين.</b> الثيم واللوحة والتكبير شغالين بالقيم الافتراضية،
                ومش بنحفظ أي تغيير فوق إعداداتك القديمة لحد ما التخزين يرجع. جرّب تقفل البرنامج وتفتحه تاني، ولو المشكلة فضلت قول للمكتب.
              </div>
            )}

            {activeTab === 'approvals' && canAccess('approvals') && (
              <ApprovalListTab onNotify={showToast} />
            )}

            {/* لو التبويب التاني مش متاح (نسخة المكتب أو من غير صلاحية الربط) والقيمة
                القديمة لسه 'sync'، بنرجع لشاشة المستخدمين بدل ما نسيب المكان فاضي. */}
            {activeTab === 'users-sync' && (usersSyncTab === 'users' || isOfficeHostEdition() || !canAccess('mesh-sync')) && canAccess('users-permissions') && (
              <UsersPermissionsTab actor={roleProfile} onNotify={showToast} />
            )}

            {/* النسخ الاحتياطي على جهاز المكتب بس: التليفون مالهوش شاشة نسخ ولا زر. */}
            {activeTab === 'backup' && canAccess('settings') && (
              <div className="p-1">
                {isNativeShell() ? null : <BackupScreen onNotify={showToast} jsonBackup={{ onBeforeCreateBackup: sync.syncFullSnapshotToDesktopDb, onExport: store.handleExportBackup, onImport: store.handleImportBackup }} />}
              </div>
            )}

            {activeTab === 'settings' && canAccess('settings') && (
              <SettingsTab
                officeSyncReport={isOfficeHostEdition() ? sync.officeSyncReport : undefined}
                themeMode={settings.themeMode}
                palette={settings.palette}
                opacity={settings.opacity}
                uiZoom={settings.uiZoom}
                welcomeUser={settings.welcomeUser}
                welcomeRole={settings.welcomeRole}
                basePath={settings.basePath}
                clientsBasePath={settings.clientsBasePath}
                profile={settings.profile}
                onUpdateThemeMode={settings.handleUpdateThemeMode}
                onUpdatePalette={settings.handleUpdatePalette}
                onUpdateOpacity={settings.handleUpdateOpacity}
                onUpdateUiZoom={settings.handleUpdateUiZoom}
                onResetUiZoom={settings.handleResetUiZoom}
                onSaveWelcome={settings.handleSaveWelcome}
                onSaveBasePath={settings.handleSaveBasePath}
                onSaveClientsBasePath={settings.handleSaveClientsBasePath}
                onSaveProfile={settings.handleSaveProfile}
                onOpenFolder={(path, title) => modals.handleOpenFolder(path, title)}
                onResetAllData={store.handleResetAllData}
                onNotify={showToast}
                pairing={{
                  paired: Boolean(session.state.profile && !session.state.localOnly),
                  hubUrl: getHubBaseUrl(),
                  canManageMesh: canAccess('mesh-sync'),
                  onPaired: () => {
                    void session.refresh();
                  },
                  onOpenMeshPanel: () => { setUsersSyncTab('sync'); setActiveTab('users-sync'); },
                }}
                clients={visibleClients}
                cases={visibleCases}
                sessions={visibleSessions}
                executions={visibleExecutions}
                borrowings={visibleBorrowings}
                notes={visibleNotes}
              />
            )}

            {activeTab === 'users-sync' && usersSyncTab === 'sync' && canAccess('mesh-sync') && !isOfficeHostEdition() && (
              <P2pSettingsPanel
                isPhone={isNativeShell()}
                phoneApprovals={sync.pendingApprovals}
                onQuickApprove={sync.handleQuickApproveApproval}
                onQuickReject={sync.handleQuickRejectApproval}
                phonePairing={{
                  paired: Boolean(session.state.profile && !session.state.localOnly),
                  deviceLabel: session.state.profile?.displayName || '',
                  roleLabel: roleProfile?.role || '',
                  lastSyncLabel: sync.lastSyncTime || '',
                  recentSync: recentSyncItems,
                  onUnpair: () => {
                    // فصل الربط لازم يشيل الجهاز من المكتب كمان، ويقول الحقيقة
                    // لو المكتب مش متاح أو رفض، بدل ما يبان كأنه نجح.
                    void (async () => {
                      const deviceId = readHubIdentity()?.deviceId || '';
                      let hubNote = '';
                      if (deviceId) {
                        try {
                          const ok = await hubUnbindDevice(deviceId);
                          if (!ok) {
                            hubNote =
                              'الفصل تم على التليفون بس. المكتب ما أكدش الفصل — امسح الجهاز من شاشة «المستخدمون والصلاحيات» على جهاز المكتب كمان.';
                          }
                        } catch {
                          hubNote =
                            'المكتب مش متاح دلوقتي، فالفصل تم على التليفون بس. امسح الجهاز من شاشة «المستخدمون والصلاحيات» على المكتب أول ما يرجع.';
                        }
                      }
                      clearDeviceToken();
                      void clearNativeNoticeIdentity();
                      try {
                        localStorage.removeItem('app_role_profile_cache');
                      } catch {
                        /* ignore */
                      }
                      void session.refresh();
                      if (hubNote) showToast(hubNote);
                    })();
                  },
                }}
                viewerRole={roleProfile?.role || 'general_manager'}
                viewerBranchId={roleProfile?.branchId || 'main'}
                onNotify={showToast}
                officeName={settings.profile.title || settings.profile.name || 'مكتب المحامي الرقمي'}
                onIngestMeshRecords={sync.handleIngestMeshRecords}
                onOpenUsersPermissions={() => { setUsersSyncTab('users'); setActiveTab('users-sync'); }}
                onOpenBackupScreen={() => setActiveTab('backup')}
                onApprovalsListChange={sync.syncPendingApprovalsState}
                onTriggerSync={sync.handleManualSync}
                syncStatus={sync.syncStatus}
                lastSyncTime={sync.lastSyncTime}
                onExportJsonBackup={store.handleExportBackup}
                onImportJsonBackup={store.handleImportBackup}
              />
            )}
          </main>
        </div>
      </div>

      {/* Desktop Workstation Bottom Status Bar */}
      <footer className={`h-9 shrink-0 liquid-glass border-t border-slate-200/70 dark:border-white/10 px-2 sm:px-4 flex items-center justify-between gap-2 text-[11px] select-none z-20 overflow-hidden whitespace-nowrap max-md:mb-14 ${demoMode ? 'hidden' : ''}`}>
        <div className="flex items-center gap-2 sm:gap-3">
          {/* سطر حالة واحد بدل مؤشرين: محلي/غير متصل، متصل، أو مشكلة مزامنة */}
          {(() => {
            const localOnly = Boolean(session.state.localOnly);
            const problem = sync.syncStatus === 'error';
            const offline = !problem && (localOnly || Boolean(session.state.offline) || sync.syncStatus === 'offline');
            // السبب الحقيقي للعطل في نص قصير يبان على التليفون كمان (مفيش hover هناك).
            const causeText = (() => {
              switch (sync.syncErrorKind) {
                case 'offline':
                  return 'لا يوجد إنترنت — شغّال محلي';
                case 'unreachable':
                  // السبب الحقيقي من آخر فحص اتصال (Tailscale، العنوان، إنترنت…)
                  return readHubReachability()?.reason || 'المكتب غير متاح — بمحاولة تلقائية';
                case 'auth':
                  return 'الربط مرفوض — أعد الربط';
                case 'server':
                  return 'المكتب رد بخطأ';
                case 'endpoint':
                  return 'راجع عنوان المكتب والمنفذ';
                case 'permissions':
                  return 'المكتب رفض الصلاحية';
                case 'payload':
                  return 'طلب المزامنة كبير';
                default:
                  // مش بنقول «ما كملتش» على انقطاع اتصال: الجهاز لسه مربوط،
                  // والمحاولة شغالة لوحدها. النص بيقول الحقيقة: بنحاول تاني.
                  return 'المكتب مش متاح — بنحاول تلقائياً';
              }
            })();
            const officeHost = isOfficeHostEdition();
            if (officeHost && !problem) {
              // نسخة المكتب: مفيش سطر حالة اتصال. اللي بيتبعت هو حالة المخزن
              // على الجهاز ده — مفيش «مربوط»، مفيش عدّاد أجهزة، مفيش وصلة.
              return (
                <div
                  data-office-store-state="1"
                  className={`flex items-center gap-2 px-2.5 py-1 rounded-lg border min-w-0 ${officeStatus === 'active' ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300' : 'bg-rose-500/10 border-rose-500/25 text-rose-300'}`}
                  title={officeStatus === 'active' ? 'الإنترنت وشبكة المكتب شغالين.' : 'الإنترنت أو شبكة المكتب واقفة. البرنامج شغال عادي على الجهاز ده.'}
                >
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${officeStatus === 'active' ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                  <span className="truncate">{officeStatus === 'active' ? 'متصل' : 'غير متصل'}</span>
                </div>
              );
            }
            if (officeHost && problem) {
              // المكتب الرئيسي هو المكتب: ما ينفعش يقول عن نفسه «غير متاح» لأن خطوة
              // رفع فشلت (مالية مثلًا) وهو بيقرا ويكتب عادي. الغلط بيتقال باسمه
              // وباللون الكهرماني، مش أحمر «فقد الاتصال».
              return (
                <div
                  className="flex items-center gap-2 px-2.5 py-1 rounded-lg border min-w-0"
                  style={{ backgroundColor: '#fff4d5', color: '#713f12', borderColor: '#e4a93f' }}
                  title={sync.syncErrorDetail || 'خطوة في دورة المزامنة الداخلية فشلت. سجل المكتب على القرص سليم.'}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
                  <span className="truncate">حفظ على ملف البيانات — خطوة فشلت: {causeText}</span>
                </div>
              );
            }
            const phoneUploadLabel = sync.lastSuccessfulUploadAt
              ? `آخر رفع ناجح: ${new Date(sync.lastSuccessfulUploadAt).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' })}`
              : 'لسه مفيش رفع ناجح';
            const state = problem
              ? {
                  text: causeText,
                  cls: 'bg-rose-500/10 border-rose-500/30 text-rose-400',
                  dot: 'bg-rose-500',
                  // السبب الحقيقي بدل رسالة عامة: يبان في التلميح، وبضغطة يظهر كتنبيه.
                  title: sync.syncErrorDetail
                    ? `آخر محاولة فشلت: ${sync.syncErrorDetail} — البيانات المحلية سليمة، وسيُعاد المحاولة تلقائياً.`
                    : 'آخر محاولة مزامنة فشلت. البيانات المحلية سليمة، وسيُعاد المحاولة تلقائياً.',
                }
              : offline
              ? {
                  text:
                    sync.syncErrorKind === 'auth'
                      ? causeText
                      : (sync as any).pendingSyncCount > 0
                      ? `غير متصل بالمكتب — ${(sync as any).pendingSyncCount} سجل مستني المزامنة`
                      : 'بيانات محلية — غير متصل بالمكتب',
                  cls: 'bg-rose-500/10 border-rose-500/30 text-rose-400',
                  dot: 'bg-rose-500',
                  title: sync.syncErrorKind === 'auth' ? causeText : localOnly
                    ? 'هذا الجهاز غير مربوط بالمكتب بعد. الربط من الإعدادات ← الربط والمزامنة.'
                    : 'جهاز المكتب غير متاح الآن. البرنامج يعمل من البيانات المحلية وسيزامن تلقائياً عند عودة الاتصال.',
                }
              : {
                  text: sync.syncStatus === 'syncing' ? 'جاري المزامنة…' : sync.syncStatus === 'synced' ? (isNativeShell() ? phoneUploadLabel : 'متصل بالمكتب') : 'مستني أول اتصال بالمكتب',
                  cls: 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400',
                  dot: 'bg-emerald-500',
                  title: isNativeShell() && sync.lastSuccessfulUploadAt
                    ? `آخر رفع ناجح: ${formatSyncTime(sync.lastSuccessfulUploadAt)}`
                    : (sync.lastSyncTime ? `آخر مزامنة: ${sync.lastSyncTime}` : 'لسه مفيش مزامنة مؤكدة'),
                };
            return (
              <div
                className={`flex items-center gap-2 px-2.5 py-1 rounded-lg border min-w-0 ${state.cls} ${problem ? 'cursor-pointer' : ''}`}
                title={state.title}
                dir="rtl"
                onClick={
                  problem
                    ? () => showToast(state.title)
                    : undefined
                }
              >
                <span className="relative flex h-2 w-2">
                  <span className={`relative inline-flex rounded-full h-2 w-2 ${state.dot} shadow-[0_0_8px_rgba(16,185,129,0.6)] ${offline || problem ? '' : 'animate-pulse'}`}></span>
                </span>
                <span className="font-bold text-[11px] truncate max-w-[54vw] sm:max-w-none">{state.text}</span>
                {problem && (
                  <button
                    onClick={(event) => {
                      event.stopPropagation();
                      void sync.handleManualSync();
                    }}
                    className="px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-[10px] font-bold cursor-pointer transition-colors"
                    title="إعادة المحاولة الآن"
                  >
                    ↻ حاول تاني
                  </button>
                )}
              </div>
            );
          })()}

          <div className="hidden xl:flex items-center gap-2 text-slate-500 dark:text-slate-400 text-[10px]">
            <span className="bg-white/5 px-1.5 py-0.5 rounded border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300">Ctrl+F</span> بحث
            <span className="bg-white/5 px-1.5 py-0.5 rounded border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300">Ctrl+N</span> إضافة
            <span className="bg-white/5 px-1.5 py-0.5 rounded border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300">Ctrl+P</span> طباعة
            <span className="bg-white/5 px-1.5 py-0.5 rounded border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300">F2</span> الرول
          </div>
        </div>

        <div className="hidden md:flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-300">
          <span className="hover:text-amber-400 cursor-pointer" onClick={() => setActiveTab('clients')}>
            الموكلون: <strong className="text-amber-400 tabular-nums">{store.clients.length}</strong>
          </span>
          <span className="text-white/20">•</span>
          <span className="hover:text-sky-400 cursor-pointer" onClick={() => setActiveTab('cases')}>
            القضايا: <strong className="text-sky-400 tabular-nums">{store.cases.length}</strong>
          </span>
          <span className="text-white/20">•</span>
          <span className="hover:text-emerald-400 cursor-pointer" onClick={() => setActiveTab('calendar-sessions')}>
            رول الغد: <strong className="text-emerald-400 tabular-nums">{store.tomorrowCount}</strong>
          </span>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => modals.setShowDesignerSignature(true)}
              title="توقيع المصمم"
              className="flex items-center gap-1.5 rounded px-1 hover:bg-white/5 transition-colors cursor-pointer"
            >
              <img
                src="/designer-signature.jpg"
                alt="شعار المصمم محمد عطية المحامي"
                className="h-5 w-5 rounded object-cover object-center hidden sm:block"
              />
              <strong className="text-[color:var(--accent-text)] font-bold tracking-wide dir-ltr text-left whitespace-nowrap text-[10px] sm:text-[11px]">
                <span className="hidden sm:inline">Designed by </span>
                <span>Counselor Mohamed Attia</span>
              </strong>
            </button>
            <span className="text-slate-500 dark:text-slate-400 hidden sm:inline">| LegalAI Pro © 2026</span>
            <span className="text-slate-500 dark:text-slate-300 tabular-nums" title="نسخة التطبيق اللي شغالة دلوقتي" dir="ltr">{APP_VERSION}</span>
          </div>
          <div className="font-medium text-slate-500 dark:text-slate-400 border-r border-slate-200/70 dark:border-white/10 pr-3 mr-1 hidden sm:block shrink-0">{currentTimeStr}</div>
        </div>
      </footer>

      {/* Designer signature */}
      {modals.showDesignerSignature && (
        <div
          className="fixed inset-0 z-[300] flex items-center justify-center bg-black/70 p-4"
          onClick={() => modals.setShowDesignerSignature(false)}
          role="dialog"
          aria-label="توقيع المصمم"
        >
          <div
            className="max-h-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src="/designer-signature.jpg"
              alt="شعار المصمم محمد عطية المحامي"
              className="block max-h-[78vh] w-auto"
            />
            <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm" dir="rtl">
              <span className="font-bold text-amber-700">تصميم: المحامي محمد عطية</span>
              <button
                type="button"
                onClick={() => modals.setShowDesignerSignature(false)}
                className="rounded-lg bg-slate-100 px-3 py-1 text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation */}
      <MobileBottomNav
        profile={roleProfile}
        activeTab={activeTab}
        onSelectTab={(tab) => { setActiveTab(tab); setIsMoreMenuOpen(false); }}
        tomorrowSessionCount={store.tomorrowCount}
        onOpenMore={() => setIsMoreMenuOpen(true)}
        isMoreOpen={isMoreMenuOpen}
      />

      {/* لوحة «المزيد»: كل الأقسام اللي مش في الشريط السفلي */}
      <MoreMenuSheet
        open={isMoreMenuOpen}
        onClose={() => setIsMoreMenuOpen(false)}
        onSelectTab={setActiveTab}
        profile={roleProfile}
        reviewCasesCount={store.reviewCases.length}
        pendingApprovalsCount={sync.pendingMeshApprovalsCount}
        hidePcOnly={isNativeShell()}
      />

      {/* الإشعارات الظاهرة بقت في شريط واحد تحت الهيدر (NotificationTicker).
          ده بيفضل مربوط عشان النغمة والتنبيه بس، ومخفي تماماً: مفيش نافذة
          منبثقة ولا مودال بيغطي الشاشة. */}
      {!demoMode && !androidNotices && (
        <div className="hidden" aria-hidden="true">
          <PushNotificationSystem
            sessions={visibleSessions}
            onNavigateToSession={modals.handleNavigateToSession}
            onNotifyToast={showToast}
            triggerSimulationRef={modals.triggerSimulationRef}
            pendingApprovals={sync.pendingApprovals}
            onNavigateToApprovals={sync.handleNavigateToApprovals}
            onQuickApprove={sync.handleQuickApproveApproval}
            onQuickReject={sync.handleQuickRejectApproval}
          />
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-24 sm:bottom-10 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] px-4 py-2 liquid-glass border border-amber-400/40 text-amber-300 text-xs font-bold rounded-xl shadow-2xl animate-fade-in flex items-center gap-2 leading-relaxed">
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Modals */}
      <ClientModal
        isOpen={modals.isClientModalOpen}
        onClose={() => {
          modals.setIsClientModalOpen(false);
          modals.setEditingClient(null);
        }}
        clientToEdit={modals.editingClient}
        clientsBasePath={settings.clientsBasePath}
        onSave={store.handleSaveClient}
      />

      <SessionModal
        isOpen={modals.isSessionModalOpen}
        onClose={() => {
          modals.setIsSessionModalOpen(false);
          modals.setEditingSession(null);
          modals.setSessionInitialDate(undefined);
          modals.setSessionInitialCaseNo(undefined);
          modals.setSessionInitialClient(undefined);
          modals.setSessionInitialCourt(undefined);
          modals.setSessionInitialChamber(undefined);
          modals.setSessionInitialDegree(undefined);
          modals.setSessionInitialCaseId(undefined);
        }}
        clients={visibleClients}
        cases={visibleCases}
        initialDate={modals.sessionInitialDate}
        initialCaseNo={modals.sessionInitialCaseNo}
        initialClient={modals.sessionInitialClient}
        initialCourt={modals.sessionInitialCourt}
        initialChamber={modals.sessionInitialChamber}
        initialDegree={modals.sessionInitialDegree}
        initialCaseId={modals.sessionInitialCaseId}
        sessionToEdit={modals.editingSession}
        onSave={store.handleSaveSession}
      />

      <CaseModal
        isOpen={modals.isCaseModalOpen}
        onClose={() => {
          modals.setIsCaseModalOpen(false);
          modals.setEditingCase(null);
        }}
        clients={visibleClients}
        cases={visibleCases}
        caseToEdit={modals.editingCase}
        basePath={settings.basePath}
        clientsBasePath={settings.clientsBasePath}
        onSave={store.handleSaveCase}
      />

      <ExecutionModal
        isOpen={modals.isExecutionModalOpen}
        onClose={() => {
          modals.setIsExecutionModalOpen(false);
          modals.setEditingExecution(null);
        }}
        clients={visibleClients}
        cases={visibleCases}
        initialDate={modals.executionInitialDate}
        executionToEdit={modals.editingExecution}
        onSave={store.handleSaveExecution}
      />

      <BorrowModal
        isOpen={modals.isBorrowModalOpen}
        onClose={() => {
          modals.setIsBorrowModalOpen(false);
          modals.setEditingBorrow(null);
        }}
        clients={visibleClients}
        cases={visibleCases}
        borrowToEdit={modals.editingBorrow}
        onSave={store.handleSaveBorrow}
      />

      <NoteModal
        isOpen={modals.isNoteModalOpen}
        onClose={() => {
          modals.setIsNoteModalOpen(false);
          modals.setEditingNote(null);
          modals.setNoteInitialCaseId(undefined);
        }}
        cases={visibleCases}
        clients={visibleClients}
        initialCaseId={modals.noteInitialCaseId}
        noteToEdit={modals.editingNote}
        onSave={store.handleSaveNote}
      />

      {modals.selectedDossierClient && (
        <ClientDossierModal
          client={modals.selectedDossierClient}
          onClose={() => modals.setSelectedDossierClient(null)}
          cases={visibleCases}
          sessions={visibleSessions}
          executions={visibleExecutions}
          borrowings={visibleBorrowings}
          notes={visibleNotes}
          documents={[...store.phoneDocuments, ...store.scannedCaseDocuments]}
          financeTransactions={store.financeRef.current}
          profile={settings.profile}
          clientsBasePath={settings.clientsBasePath}
          onOpenFolder={modals.handleOpenFolder}
          onSelectCase={modals.handleOpenCaseDetails}
          onScanDocuments={modals.handleStartClientDocumentScan}
          onNotify={showToast}
        />
      )}

      {modals.selectedCaseForDetails && (
        <CaseDetailsModal
          caseItem={modals.selectedCaseForDetails}
          onClose={() => modals.setSelectedCaseForDetails(null)}
          sessions={visibleSessions}
          clients={visibleClients}
          notes={visibleNotes}
          audioNotes={store.audioNotes}
          documents={[
            ...store.phoneDocuments,
            ...store.scannedCaseDocuments.filter((d) => !store.phoneDocuments.some((p) => p.id === d.id)),
          ]}
          executions={visibleExecutions}
          financeTransactions={store.financeRef.current}
          profile={settings.profile}
          clientsBasePath={settings.clientsBasePath}
          onOpenFolder={modals.handleOpenFolder}
          onDeleteAudioNote={store.handleDeleteAudioNote}
          onDeleteDocument={store.handleDeleteScannedCaseDocument}
          onOpenClientDossier={(cl) => {
            modals.setSelectedCaseForDetails(null);
            modals.setSelectedDossierClient(cl);
          }}
          onScanDocuments={modals.handleStartCaseDocumentScan}
          onEditCase={(cs) => {
            modals.setSelectedCaseForDetails(null);
            modals.setEditingCase(cs);
            modals.setIsCaseModalOpen(true);
          }}
          onUpdateCase={(caseId, updates) => {
            const existing = store.casesRef.current.find((c) => c.id === caseId);
            if (!existing) return;
            const { id: _ignored, ...rest } = existing;
            store.handleSaveCase({ ...rest, ...updates }, caseId);
          }}
          onAddSessionForCase={(cs, preferredDegree) => {
            modals.setSelectedCaseForDetails(null);
            modals.setEditingSession(null);
            const useAppeal = preferredDegree === 'appeal' && Boolean(cs?.appealNo?.trim());
            modals.setSessionInitialDate(new Date().toISOString().split('T')[0]);
            modals.setSessionInitialCaseNo(useAppeal ? String(cs.appealNo) : (cs?.no ? String(cs.no) : ''));
            modals.setSessionInitialClient(cs?.client ? String(cs.client) : '');
            modals.setSessionInitialCourt(
              useAppeal
                ? String(cs?.appealCourt || cs?.court || '')
                : (cs?.court ? String(cs.court) : '')
            );
            modals.setSessionInitialChamber(
              useAppeal
                ? String(cs?.appealChamber || '')
                : String(cs?.chamber || '')
            );
            modals.setSessionInitialDegree(useAppeal ? 'appeal' : 'first_instance');
            modals.setSessionInitialCaseId(cs?.id);
            modals.setIsSessionModalOpen(true);
          }}
          onEditSession={(sess) => {
            modals.setSelectedCaseForDetails(null);
            modals.setEditingSession(sess);
            modals.setSessionInitialDate(undefined);
            modals.setSessionInitialCaseNo(undefined);
            modals.setSessionInitialClient(undefined);
            modals.setSessionInitialCourt(undefined);
            modals.setSessionInitialChamber(undefined);
            modals.setSessionInitialDegree(undefined);
            modals.setSessionInitialCaseId(undefined);
            modals.setIsSessionModalOpen(true);
          }}
          onDeleteSession={store.handleDeleteSession}
          onOpenAddNote={(cs) => {
            modals.setSelectedCaseForDetails(null);
            modals.handleOpenAddNoteForCase(cs);
          }}
          onNotify={showToast}
        />
      )}

      <TransactionModal
        isOpen={modals.isTransactionModalOpen}
        onClose={() => {
          modals.setIsTransactionModalOpen(false);
          modals.setEditingTransaction(null);
          modals.setTransactionInitialClientId(undefined);
        }}
        onSave={store.handleSaveTransaction}
        clients={visibleClients}
        cases={visibleCases}
        editingTransaction={modals.editingTransaction}
        initialClientId={modals.transactionInitialClientId}
        initialType={modals.transactionInitialType}
      />

      <ClientStatementModal
        isOpen={modals.isStatementModalOpen}
        onClose={() => {
          modals.setIsStatementModalOpen(false);
          modals.setStatementClient(null);
          modals.setStatementReceiptTx(null);
        }}
        client={modals.statementClient}
        profile={settings.profile}
        transactions={visibleFinance}
        agreedFees={modals.statementClient ? (settings.clientAgreedFees[modals.statementClient.id] || 0) : 0}
        settlement={modals.statementClient ? settings.clientSettlements[modals.statementClient.id] : undefined}
        cases={visibleCases}
        receiptTransaction={modals.statementReceiptTx}
      />

      <PhoneFilesModal
        isOpen={modals.isPhoneFilesOpen}
        onClose={() => modals.setIsPhoneFilesOpen(false)}
        documents={[
          ...store.phoneDocuments,
          ...store.scannedCaseDocuments.filter((d) => !store.phoneDocuments.some((p) => p.id === d.id)),
        ]}
        audioNotes={store.audioNotes}
        onDeleteDocument={store.handleDeleteScannedCaseDocument}
        onDeleteAudioNote={store.handleDeleteAudioNote}
        autoPullSecondsLeft={sync.autoPullSecondsLeft}
        isPullingNow={sync.isPullingNow}
        onTriggerManualPull={() => {
          void sync.runSyncCycle({ isManual: true });
        }}
        lastPullTime={sync.lastSyncTime || undefined}
      />

      <FloatingLegalRobot
        onNavigateTab={(tab) => setActiveTab(tab)}
        onOpenCitation={(citation) => { setEncyclopediaQuery(citation); setActiveTab('encyclopedia'); }}
        onOpenCaseModal={() => {
          modals.setEditingCase(null);
          modals.setIsCaseModalOpen(true);
        }}
        onOpenClientModal={() => {
          modals.setEditingClient(null);
          modals.setIsClientModalOpen(true);
        }}
        onOpenSessionModal={() => {
          modals.setEditingSession(null);
          modals.setIsSessionModalOpen(true);
        }}
        onOpenTransactionModal={() => {
          modals.setEditingTransaction(null);
          modals.setIsTransactionModalOpen(true);
        }}
        onOpenJudicialDraft={(seed) => {
          setAiDraftSeed({ ...seed, id: Date.now() });
          setActiveTab('ai-assistant');
        }}
        onSaveNote={(noteData) => store.handleSaveNote(noteData)}
        clients={visibleClients}
        cases={visibleCases}
        sessions={visibleSessions}
        executions={visibleExecutions}
        notes={visibleNotes}
        documents={[...store.scannedCaseDocuments, ...store.phoneDocuments]}
        financeTransactions={store.financeTransactions}
        activeTab={activeTab}
        officeName={settings.welcomeUser || 'المكتب الرئيسي'}
        userName={settings.welcomeUser}
        onNotify={showToast}
      />

      <InputContextMenu
        themeMode={settings.themeMode}
        onNotify={showToast}
      />
    </div>
  );
}
