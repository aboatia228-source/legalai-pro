import { isFullAccessRole } from '../auth/roles';
import { UI } from '../lib/uiText';
import React, { useEffect, useMemo, useState } from 'react';
import {
  FileSearch,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
  Check,
  Briefcase,
  CheckSquare,
  Square,
  RotateCcw,
} from 'lucide-react';
import { CaseItem, Client, LawyerProfile, ReviewCaseItem, Session } from '../types';
import {
  formatPartiesSummary,
  getCaseClientsList,
  normalizePartyName,
} from '../lib/folderUtils';
import { printReviewCasesReportPdf } from '../lib/printPdfUtils';

import { WorkspaceCardShell } from './ui/WorkspaceCardShell';
import { SectionHeaderBar } from './ui/SectionHeaderBar';
import { DataTableContainer } from './ui/DataTableContainer';

import { usePendingApprovalRows } from '../hooks/usePendingApprovalRows';
import { hubListUsers } from '../auth/hubClient';

interface Props {
  items: ReviewCaseItem[];
  cases: CaseItem[];
  clients: Client[];
  sessions?: Session[];
  profile?: LawyerProfile;
  onAddCases: (
    selectedCases: CaseItem[],
    options?: { prefillFromSessions?: boolean }
  ) => number;
  onUpdateItem: (
    id: string,
    updates: Partial<Pick<ReviewCaseItem, 'requiredAction' | 'decision' | 'assigned_to'>>
  ) => void;
  onDeleteItem: (id: string) => void;
  onClearAll: () => void;
  onOpenCaseDetails?: (caseItem: CaseItem) => void;
  onOpenClientDossier?: (client: Client) => void;
  onNotify?: (msg: string) => void;
  /** هل الدور ده يقدر يحذف؟ المحامي ما بيحذفش — الزرار ما يتـرسمش له أصلاً. */
  canDelete?: boolean;
  /** هل الدور ده بيسند قضايا لمحامين؟ المدير العام ومدير الفرع بس. */
  canAssign?: boolean;
}

export const ReviewCasesTab: React.FC<Props> = ({
  items,
  cases,
  clients,
  sessions = [],
  profile,
  onAddCases,
  onUpdateItem,
  onDeleteItem,
  onClearAll,
  onOpenCaseDetails,
  onOpenClientDossier,
  canDelete = true,
  canAssign: canAssignProp,
  onNotify,
}) => {
  // صفوف لسه مستنية قرار المكتب: بتتعلم على الشاشة بدل ما تختفي.
  const pendingApprovalIds = usePendingApprovalRows();
  // الإسناد: مين مسؤول عن القضية. السيرفر بيفلتر على `assigned_to`، فالشاشة
  // لازم تكتب نفس الشكل. المدير العام ومدير الفرع بس هما اللي بيسندوا.
  const canAssign =
    canAssignProp !== undefined
      ? canAssignProp
      : !profile || isFullAccessRole(profile.role);
  const [assignUsers, setAssignUsers] = useState<Array<{ uid: string; name: string; role?: string }>>([]);
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
  const [bulkAssignee, setBulkAssignee] = useState('');

  useEffect(() => {
    let alive = true;
    if (!canAssign) return () => { alive = false; };
    void (async () => {
      try {
        const users = await hubListUsers();
        if (!alive || !users) return;
        setAssignUsers(
          users
            .filter((u: any) => u && u.uid && !u.disabled)
            .map((u: any) => ({ uid: String(u.uid), name: String(u.displayName || u.email || u.uid), role: String(u.role || '') }))
        );
      } catch {
        /* قائمة المستخدمين مش أساس الشاشة: الشاشة بتشتغل من غيرها */
      }
    })();
    return () => { alive = false; };
  }, [canAssign]);

  const assigneeOf = (item: ReviewCaseItem): string => {
    const first = Array.isArray(item.assigned_to) ? item.assigned_to[0] : null;
    return first && first.uid ? String(first.uid) : '';
  };

  const applyAssignment = (ids: string[], uid: string) => {
    if (ids.length === 0) {
      onNotify?.('ℹ️ اختر قضية واحدة على الأقل أولاً');
      return;
    }
    const user = assignUsers.find((u) => u.uid === uid);
    const assigned_to = uid ? [{ uid, name: user?.name || '', assignedAt: new Date().toISOString() }] : [];
    ids.forEach((id) => onUpdateItem(id, { assigned_to }));
    setSelectedRowIds([]);
    setBulkAssignee('');
    onNotify?.(
      uid
        ? `تم إسناد ${ids.length} قضية إلى ${user?.name || 'المحامي'}`
        : `تم إلغاء إسناد ${ids.length} قضية`
    );
  };

  const toggleRowSelected = (id: string) =>
    setSelectedRowIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const [searchQuery, setSearchQuery] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [selectedCaseIds, setSelectedCaseIds] = useState<string[]>([]);
  const [prefillFromSessions, setPrefillFromSessions] = useState(true);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isPickerOpen) {
        setIsPickerOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPickerOpen]);

  const existingCaseIdSet = useMemo(() => {
    return new Set(items.map((it) => String(it.caseId || '').trim()).filter(Boolean));
  }, [items]);

  const existingCaseNoSet = useMemo(() => {
    return new Set(
      items.map((it) => String(it.caseNo || '').trim().toLowerCase()).filter(Boolean)
    );
  }, [items]);

  const isCaseAlreadyAdded = (cs: CaseItem) =>
    existingCaseIdSet.has(cs.id) ||
    existingCaseNoSet.has(String(cs.no || '').trim().toLowerCase());

  const trimmed = searchQuery.trim().toLowerCase();
  const filteredItems = useMemo(() => {
    if (!trimmed) return items;
    return items.filter(
      (it) =>
        (it.caseNo || '').toLowerCase().includes(trimmed) ||
        (it.clientName || '').toLowerCase().includes(trimmed) ||
        (it.requiredAction || '').toLowerCase().includes(trimmed) ||
        (it.decision || '').toLowerCase().includes(trimmed) ||
        (it.court || '').toLowerCase().includes(trimmed) ||
        (it.caseType || '').toLowerCase().includes(trimmed)
    );
  }, [items, trimmed]);

  // الأقسام: «غير مخصصة» الأول، وبعدها قسم لكل محامي، وأي إسناد مش معروف في الآخر.
  const groupedItems = useMemo(() => {
    const groups: Array<{ key: string; label: string; items: ReviewCaseItem[]; startIndex: number }> = [];
    const unassigned = filteredItems.filter((it) => !assigneeOf(it));
    if (unassigned.length > 0) groups.push({ key: '__none__', label: 'غير مخصصة', items: unassigned, startIndex: 0 });
    let running = unassigned.length;
    const knownUids = new Set(assignUsers.map((u) => u.uid));
    assignUsers.forEach((user) => {
      const list = filteredItems.filter((it) => assigneeOf(it) === user.uid);
      if (list.length === 0) return;
      groups.push({ key: user.uid, label: user.name, items: list, startIndex: running });
      running += list.length;
    });
    const orphans = filteredItems.filter((it) => {
      const uid = assigneeOf(it);
      return uid && !knownUids.has(uid);
    });
    if (orphans.length > 0) groups.push({ key: '__other__', label: 'إسناد غير معروف', items: orphans, startIndex: running });
    return groups;
  }, [filteredItems, assignUsers]);

  const pickerTrimmed = pickerSearch.trim().toLowerCase();
  const filteredOfficeCases = useMemo(() => {
    if (!pickerTrimmed) return cases;
    return cases.filter((cs) => {
      const clientParties = getCaseClientsList(cs);
      return (
        (cs.no || '').toLowerCase().includes(pickerTrimmed) ||
        (cs.client || '').toLowerCase().includes(pickerTrimmed) ||
        (cs.opp || '').toLowerCase().includes(pickerTrimmed) ||
        (cs.sub || '').toLowerCase().includes(pickerTrimmed) ||
        (cs.court || '').toLowerCase().includes(pickerTrimmed) ||
        clientParties.some((p) => p.name.toLowerCase().includes(pickerTrimmed))
      );
    });
  }, [cases, pickerTrimmed]);

  const selectableVisibleCases = useMemo(
    () => filteredOfficeCases.filter((cs) => !isCaseAlreadyAdded(cs)),
    [filteredOfficeCases, existingCaseIdSet, existingCaseNoSet]
  );

  const toggleSelectCaseId = (caseId: string) => {
    setSelectedCaseIds((prev) =>
      prev.includes(caseId) ? prev.filter((id) => id !== caseId) : [...prev, caseId]
    );
  };

  const handleSelectAllVisible = () => {
    const visibleIds = selectableVisibleCases.map((c) => c.id);
    const allSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedCaseIds.includes(id));
    if (allSelected) {
      setSelectedCaseIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedCaseIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const handleOpenPicker = () => {
    setPickerSearch('');
    setSelectedCaseIds([]);
    setIsPickerOpen(true);
  };

  const handleAddSelectedBatch = () => {
    const picked = cases.filter((cs) => selectedCaseIds.includes(cs.id));
    if (picked.length === 0) {
      onNotify?.('ℹ️ اختر قضية واحدة على الأقل لإضافتها');
      return;
    }
    onAddCases(picked, { prefillFromSessions });
    setSelectedCaseIds([]);
    setIsPickerOpen(false);
  };

  const handleQuickAddSingle = (cs: CaseItem) => {
    onAddCases([cs], { prefillFromSessions });
    setSelectedCaseIds((prev) => prev.filter((id) => id !== cs.id));
  };

  const handlePrintReport = () => {
    const targetItems = trimmed ? filteredItems : items;
    void printReviewCasesReportPdf({
      items: targetItems,
      profile,
      reportTitle: trimmed
        ? `تقرير قضايا قيد الاطلاع (نتائج البحث: ${targetItems.length})`
        : UI.t15,
      onNotify,
    });
  };

  const getLatestSessionHint = (cs: CaseItem) => {
    const key = String(cs.no || '').trim().toLowerCase();
    if (!key) return null;
    const matched = sessions
      .filter((s) => String(s.no || '').trim().toLowerCase() === key)
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    return matched[0] || null;
  };

  return (
    <>
      <WorkspaceCardShell
        isFullscreen={isFullscreen}
        onCloseFullscreen={() => setIsFullscreen(false)}
      >
        <SectionHeaderBar
          icon={<FileSearch className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />}
          title="قضايا قيد الاطلاع"
          count={items.length}
          subtitle="إضافة مجموعة قضايا من المسجلة بالمكتب، تعديل المطلوب والقرار مباشرة داخل الجدول، ومعاينة التقرير وطباعته"
          isFullscreen={isFullscreen}
          onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder="بحث برقم الدعوى، الموكل، المطلوب، القرار..."
          primaryActionLabel="إضافة قضايا من المكتب"
          primaryActionIcon={<Plus className="w-4 h-4" />}
          onPrimaryAction={handleOpenPicker}
          extraActions={
            <>
              <button
                data-print-trigger="review-cases"
                type="button"
                onClick={handlePrintReport}
                disabled={items.length === 0}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all border whitespace-nowrap shrink-0 cursor-pointer ${
                  items.length === 0
                    ? 'bg-slate-100 dark:bg-white/[0.04] text-slate-400 dark:text-slate-400 border-slate-200 dark:border-white/10 cursor-not-allowed'
                    : 'bg-sky-600 hover:bg-sky-500 text-white border-sky-500/50 shadow-sm'
                }`}
                title="معاينة وطباعة تقرير قضايا قيد الاطلاع"
              >
                <Printer className="w-4 h-4" />
                <span>
                  {trimmed && filteredItems.length !== items.length
                    ? `معاينة وطباعة التقرير (${filteredItems.length})`
                    : 'معاينة وطباعة التقرير'}
                </span>
              </button>

              {canAssign && items.length > 0 && (
                <div className="flex items-center gap-1.5 shrink-0" data-bulk-assign-bar="1">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    محدد: <span className="font-mono tabular-nums">{selectedRowIds.length}</span>
                  </span>
                  <select
                    data-bulk-assign="1"
                    value={bulkAssignee}
                    onChange={(e) => {
                      const value = e.target.value;
                      setBulkAssignee('');
                      if (!value) return;
                      applyAssignment(selectedRowIds, value === '__clear__' ? '' : value);
                    }}
                    aria-label="إسناد القضايا المحددة"
                    className="rounded-xl px-2 py-2 text-[11px] font-semibold bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-white/15 focus:outline-none focus:border-amber-500"
                  >
                    <option value="">إسناد المحدد إلى…</option>
                    {assignUsers.map((u) => (
                      <option key={u.uid} value={u.uid}>{u.name}</option>
                    ))}
                    <option value="__clear__">إلغاء الإسناد</option>
                  </select>
                </div>
              )}

              {items.length > 0 &&
                (confirmClearAll ? (
                  <div className="flex items-center gap-1.5 bg-rose-50 dark:bg-rose-500/15 border border-rose-300 dark:border-rose-500/30 rounded-xl px-2.5 py-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onClearAll();
                        setConfirmClearAll(false);
                      }}
                      className="text-xs font-bold text-rose-700 dark:text-rose-300 hover:underline whitespace-nowrap cursor-pointer"
                    >
                      تأكيد التفريغ
                    </button>
                    <span className="text-slate-500 dark:text-slate-400" aria-hidden="true">
                      ·
                    </span>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline whitespace-nowrap cursor-pointer"
                    >
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-white/10 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    title="تفريغ قائمة قيد الاطلاع (دون حذف القضايا من المكتب)"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>تفريغ القائمة</span>
                  </button>
                ))}
            </>
          }
        />

        <DataTableContainer
          isEmpty={filteredItems.length === 0}
          emptyState={
            <div className="max-w-md mx-auto space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center mx-auto text-amber-600 dark:text-amber-400">
                <FileSearch className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                {items.length === 0
                  ? 'لا توجد قضايا في قائمة قيد الاطلاع حالياً'
                  : 'لا توجد نتائج تطابق البحث'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {items.length === 0
                  ? 'اختر مجموعة قضايا من القضايا المسجلة بالمكتب لإضافتها هنا، ثم حرر خانتي المطلوب والقرار واطبع التقرير.'
                  : 'جرّب تعديل كلمات البحث أو مسح الفلتر لعرض كافة القضايا المضافة.'}
              </p>
              {items.length === 0 && (
                <button
                  type="button"
                  onClick={handleOpenPicker}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>اختيار قضايا من المسجلة بالمكتب</span>
                </button>
              )}
            </div>
          }
        >
          <table className="w-full text-right text-[11.5px]">
            <thead className="bg-slate-100/95 dark:bg-slate-900/90 backdrop-blur text-slate-800 dark:text-slate-200 border-b border-slate-200 dark:border-white/10 sticky top-0 z-10 text-[11px]">
              <tr>
                {canAssign && <th className="px-2 py-2 whitespace-nowrap w-8 text-center">تحديد</th>}
                <th className="px-2 py-2 whitespace-nowrap w-9 text-center">م</th>
                <th className="px-2 py-2 whitespace-nowrap min-w-[115px]">رقم الدعوى</th>
                <th className="px-2 py-2 whitespace-nowrap min-w-[125px]">اسم الموكل</th>
                <th className="px-2 py-2 whitespace-nowrap min-w-[165px]">المطلوب (قابل للتعديل)</th>
                <th className="px-2 py-2 whitespace-nowrap min-w-[165px]">القرار (قابل للتعديل)</th>
                <th className="px-2 py-2 whitespace-nowrap min-w-[135px]">الإسناد</th>
                <th className="px-2 py-2 text-center whitespace-nowrap w-14">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-white/5">
              {groupedItems.map((group) => (
                <React.Fragment key={group.key}>
                  {canAssign && (
                    <tr data-assign-group={group.key} className="bg-slate-50 dark:bg-slate-900/60">
                      <td colSpan={8} className="px-2 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200">
                        {group.label} <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">({group.items.length})</span>
                      </td>
                    </tr>
                  )}
              {group.items.map((item, idx) => {
                const matchedCase = cases.find(
                  (c) =>
                    c.id === item.caseId ||
                    String(c.no || '').trim().toLowerCase() ===
                      String(item.caseNo || '').trim().toLowerCase()
                );
                const matchedClient = clients.find(
                  (cl) =>
                    normalizePartyName(cl.name) === normalizePartyName(item.clientName)
                );

                return (
                  <tr
                    key={item.id}
                    className="hover:bg-amber-50/50 dark:hover:bg-white/[0.03] transition-colors align-top"
                  >
                    {canAssign && (
                      <td className="px-2 py-1.5 text-center">
                        <input
                          type="checkbox"
                          data-assign-checkbox={item.id}
                          checked={selectedRowIds.includes(item.id)}
                          onChange={() => toggleRowSelected(item.id)}
                          aria-label={`تحديد القضية ${item.caseNo}`}
                          className="h-3.5 w-3.5 accent-amber-500 cursor-pointer"
                        />
                      </td>
                    )}
                    <td className="px-2 py-1.5 text-center font-mono tabular-nums font-bold text-slate-600 dark:text-slate-300">
                      {group.startIndex + idx + 1}
                    </td>

                    <td className="px-2 py-1.5 max-w-[150px]">
                      <button
                        type="button"
                        onClick={() => {
                          if (matchedCase && onOpenCaseDetails) {
                            onOpenCaseDetails(matchedCase);
                          }
                        }}
                        disabled={!matchedCase || !onOpenCaseDetails}
                        className={`text-right font-bold tabular-nums ${
                          matchedCase && onOpenCaseDetails
                            ? 'text-amber-700 dark:text-amber-300 hover:underline cursor-pointer'
                            : 'text-slate-900 dark:text-slate-100 cursor-default'
                        }`}
                        title={matchedCase ? 'عرض بطاقة القضية وخط سيرها' : undefined}
                      >
                        {item.caseNo}
                      </button>
                      {pendingApprovalIds.has(String(item.id)) && (
                        <span
                          data-pending-approval={item.id}
                          className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-400/40"
                          title="التعديل ده وصل المكتب ومستني قرار المدير العام"
                        >
                          في انتظار الاعتماد
                        </span>
                      )}
                      {(item.court || item.caseType) && (
                        <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug truncate" title={[item.court, item.caseType].filter(Boolean).join(' · ')}>
                          {[item.court, item.caseType].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </td>

                    <td className="px-2 py-1.5 max-w-[150px]">
                      <button
                        type="button"
                        onClick={() => {
                          if (matchedClient && onOpenClientDossier) {
                            onOpenClientDossier(matchedClient);
                          }
                        }}
                        disabled={!matchedClient || !onOpenClientDossier}
                        className={`text-right font-semibold truncate block max-w-full ${
                          matchedClient && onOpenClientDossier
                            ? 'text-sky-700 dark:text-sky-300 hover:underline cursor-pointer'
                            : 'text-slate-800 dark:text-slate-200 cursor-default'
                        }`}
                        title={matchedClient ? `فتح ملف الموكل الشامل: ${item.clientName}` : item.clientName}
                      >
                        {item.clientName}
                      </button>
                    </td>

                    <td className="px-1.5 py-1.5">
                      <textarea
                        rows={1}
                        value={item.requiredAction}
                        onChange={(e) =>
                          onUpdateItem(item.id, { requiredAction: e.target.value })
                        }
                        placeholder="أدخل المطلوب..."
                        aria-label={`المطلوب للقضية ${item.caseNo}`}
                        className="w-full min-h-[38px] resize-y rounded-lg px-2 py-1 text-[11.5px] leading-snug bg-white/90 dark:bg-slate-900/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-white/15 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/25 placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-colors"
                      />
                    </td>

                    <td className="px-1.5 py-1.5">
                      <textarea
                        rows={1}
                        value={item.decision}
                        onChange={(e) =>
                          onUpdateItem(item.id, { decision: e.target.value })
                        }
                        placeholder="أدخل القرار..."
                        aria-label={`القرار للقضية ${item.caseNo}`}
                        className="w-full min-h-[38px] resize-y rounded-lg px-2 py-1 text-[11.5px] leading-snug bg-white/90 dark:bg-slate-900/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-white/15 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/25 placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-colors"
                      />
                    </td>

                    <td className="px-1.5 py-1.5 min-w-[150px]">
                      {canAssign ? (
                        <select
                          data-assign-select={item.id}
                          value={assigneeOf(item)}
                          onChange={(e) => applyAssignment([item.id], e.target.value)}
                          aria-label={`إسناد القضية ${item.caseNo}`}
                          className="w-full min-w-[130px] rounded-lg px-1.5 py-1 text-[11px] bg-white/90 dark:bg-slate-900/70 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-white/15 focus:outline-none focus:border-amber-500"
                        >
                          <option value="">غير مخصصة</option>
                          {assignUsers.map((u) => (
                            <option key={u.uid} value={u.uid}>{u.name}</option>
                          ))}
                          {assigneeOf(item) && !assignUsers.some((u) => u.uid === assigneeOf(item)) && (
                            <option value={assigneeOf(item)}>
                              {(item.assigned_to && item.assigned_to[0] && item.assigned_to[0].name) || 'إسناد غير معروف'}
                            </option>
                          )}
                        </select>
                      ) : (
                        <span className="text-[11px] text-slate-600 dark:text-slate-300">
                          {(item.assigned_to && item.assigned_to[0] && item.assigned_to[0].name) || '—'}
                        </span>
                      )}
                    </td>

                    <td className="px-2 py-1.5 text-center">
                      {canDelete ? <button
                        type="button"
                        onClick={() => onDeleteItem(item.id)}
                        className="inline-flex items-center justify-center p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition-colors cursor-pointer"
                        title="إزالة من قيد الاطلاع"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button> : null}
                    </td>
                  </tr>
                );
              })}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </DataTableContainer>
      </WorkspaceCardShell>

      {/* Picker Modal: Add Registered Office Cases */}
      {isPickerOpen && (
        <div
          className="fixed inset-0 z-[150] flex items-center justify-center bg-black/65 backdrop-blur-sm p-3 sm:p-5"
          onClick={() => setIsPickerOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="اختيار قضايا من المسجلة بالمكتب"
        >
          <div
            className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-white/15 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-white/10 flex items-center justify-between gap-3">
              <div>
                <h4 className="text-sm sm:text-base font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
                  <Briefcase className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  <span>إضافة قضايا من المسجلة في المكتب ({cases.length})</span>
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  حدد قضية أو مجموعة قضايا لإدراجها فوراً في جدول قضايا قيد الاطلاع
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsPickerOpen(false)}
                className="p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
                title="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Search & Batch Controls */}
            <div className="px-5 py-3 border-b border-slate-200 dark:border-white/10 bg-slate-50/80 dark:bg-slate-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder="ابحث برقم الدعوى، اسم الموكل، الخصم، المحكمة، أو الموضوع..."
                  autoFocus
                  className="w-full rounded-xl pr-9 pl-8 py-2 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-white/15 focus:outline-none focus:border-amber-500"
                />
                {pickerSearch && (
                  <button
                    type="button"
                    onClick={() => setPickerSearch('')}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-3 flex-wrap">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={prefillFromSessions}
                    onChange={(e) => setPrefillFromSessions(e.target.checked)}
                    className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                  />
                  <span>جلب آخر مطلوب/قرار من الجلسات</span>
                </label>

                {selectableVisibleCases.length > 0 && (
                  <button
                    type="button"
                    onClick={handleSelectAllVisible}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 dark:border-white/15 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {selectableVisibleCases.every((c) => selectedCaseIds.includes(c.id))
                      ? 'إلغاء تحديد الكل'
                      : `تحديد الكل (${selectableVisibleCases.length})`}
                  </button>
                )}
              </div>
            </div>

            {/* Registered Cases List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-200/70 dark:divide-white/5">
              {cases.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  لا توجد قضايا مسجلة في المكتب بعد. أضف قضايا أولاً من قسم «ملفات القضايا والدعاوى».
                </div>
              ) : filteredOfficeCases.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  لا توجد قضايا مطابقة لعبارة البحث.
                </div>
              ) : (
                filteredOfficeCases.map((cs) => {
                  const alreadyAdded = isCaseAlreadyAdded(cs);
                  const isChecked = selectedCaseIds.includes(cs.id);
                  const clientsDisplay = formatPartiesSummary(
                    getCaseClientsList(cs),
                    cs.client || 'غير محدد'
                  );
                  const latestSess = getLatestSessionHint(cs);

                  return (
                    <div
                      key={cs.id}
                      onClick={() => {
                        if (!alreadyAdded) toggleSelectCaseId(cs.id);
                      }}
                      className={`px-5 py-3 flex items-center justify-between gap-3 transition-colors ${
                        alreadyAdded
                          ? 'bg-slate-50/70 dark:bg-white/[0.02] opacity-70 cursor-default'
                          : isChecked
                          ? 'bg-amber-50/80 dark:bg-amber-500/10 cursor-pointer'
                          : 'hover:bg-slate-50 dark:hover:bg-white/[0.04] cursor-pointer'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div className="pt-0.5 shrink-0">
                          {alreadyAdded ? (
                            <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          ) : isChecked ? (
                            <CheckSquare className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-extrabold tabular-nums text-slate-900 dark:text-slate-100">
                              {cs.no}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-xs font-semibold text-sky-700 dark:text-sky-300">
                              {clientsDisplay}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                            {[cs.court, cs.sub, cs.opp ? `ضد: ${cs.opp}` : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                          {latestSess && (latestSess.action || latestSess.decision) && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                              آخر جلسة ({latestSess.date}):{' '}
                              {latestSess.action || latestSess.decision}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0">
                        {alreadyAdded ? (
                          <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            مضافة بالفعل
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleQuickAddSingle(cs);
                            }}
                            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500/15 hover:bg-amber-500 text-amber-800 dark:text-amber-300 hover:text-slate-950 border border-amber-500/30 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            + إضافة
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-white/10 bg-slate-50/80 dark:bg-slate-900/50 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                تم تحديد {selectedCaseIds.length} قضية للإضافة
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsPickerOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-white/15 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors whitespace-nowrap cursor-pointer"
                >
                  إغلاق
                </button>
                <button
                  type="button"
                  onClick={handleAddSelectedBatch}
                  disabled={selectedCaseIds.length === 0}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                    selectedCaseIds.length === 0
                      ? 'bg-slate-200 dark:bg-white/10 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                      : 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-sm'
                  }`}
                >
                  إضافة المحدد للقائمة ({selectedCaseIds.length})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
