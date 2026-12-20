import { UI } from '../lib/uiText';
import React, { useState, useEffect, useMemo } from 'react';
import { isNativeShell } from '../lib/hubEndpoint';
import {
  FolderTree,
  Briefcase,
  FolderPlus,
  FolderOpen,
  Copy,
  Check,
  Laptop,
  Smartphone,
  Edit3,
  Trash2,
  StickyNote,
  Calendar,
  Scale,
} from 'lucide-react';
import { CaseItem, Client, NoteItem, Session } from '../types';
import { ActionMenu } from './ActionMenu';
import { PaginationControls } from './PaginationControls';
import {
  formatPartiesSummary,
  getCaseClientsList,
  getCaseOpponentsList,
  normalizePartyName,
} from '../lib/folderUtils';
import { WorkspaceCardShell } from './ui/WorkspaceCardShell';
import { SectionHeaderBar } from './ui/SectionHeaderBar';
import { DataTableContainer } from './ui/DataTableContainer';
import { PendingApprovalNotice } from './PendingApprovalBadge';
import { usePendingApprovalRows } from '../hooks/usePendingApprovalRows';

const PAGE_SIZE = 50;

interface Props {
  cases: CaseItem[];
  clients: Client[];
  sessions?: Session[];
  notes?: NoteItem[];
  onOpenAddModal: () => void;
  onEditCase: (caseItem: CaseItem) => void;
  onOpenFolder: (path: string, title: string) => void;
  /** فتح مجلد القضية من سجلها (مش بمسار محسوب في الواجهة). */
  onOpenCaseFolder?: (caseItem: CaseItem) => void;
  /** شجرة الملفات بقت من هنا مش من الشريط الجانبي. */
  onOpenFolderTree?: (context?: { clientName?: string; caseNo?: string }) => void;
  onOpenClientDossier: (client: Client) => void;
  onOpenCaseDetails?: (caseItem: CaseItem) => void;
  onOpenNoteForCase?: (caseItem: CaseItem) => void;
  onDeleteCase: (id: string) => void;
  /** المدير العام بس: تعديل وحذف من كارت التليفون (المكتب بيترفض عنده من المصدر برضه). */
  canManageRecords?: boolean;
}

export const CasesTab: React.FC<Props> = ({
  cases,
  clients,
  notes = [],
  onOpenAddModal,
  onEditCase,
  onOpenFolder,
  onOpenCaseFolder,
  onOpenFolderTree,
  onOpenClientDossier,
  onOpenCaseDetails,
  onOpenNoteForCase,
  onDeleteCase,
  canManageRecords = false,
}) => {
  // تعديلات الجهاز المستنية اعتماد المكتب: بتتعرض على الشاشة بدل ما تتخفي.
  const pendingApprovalIds = usePendingApprovalRows();

  const phoneNoPaths = isNativeShell();
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [page, setPage] = useState(0);

  const trimmed = searchQuery.trim().toLowerCase();
  const filtered = useMemo(() => {
    return trimmed
      ? cases.filter((cs) => {
          if (cs.isDeleted) return false;
          const clientParties = getCaseClientsList(cs);
          const oppParties = getCaseOpponentsList(cs);
          return (
            (cs.no || '').toLowerCase().includes(trimmed) ||
            (cs.appealNo || '').toLowerCase().includes(trimmed) ||
            (cs.appealCourt || '').toLowerCase().includes(trimmed) ||
            (cs.appealChamber || '').toLowerCase().includes(trimmed) ||
            (cs.appealClientRole || '').toLowerCase().includes(trimmed) ||
            (cs.appealOpponentRole || '').toLowerCase().includes(trimmed) ||
            (cs.client || '').toLowerCase().includes(trimmed) ||
            (cs.clientRole || '').toLowerCase().includes(trimmed) ||
            (cs.opp || '').toLowerCase().includes(trimmed) ||
            (cs.opponentRole || '').toLowerCase().includes(trimmed) ||
            (cs.sub || '').toLowerCase().includes(trimmed) ||
            (cs.court || '').toLowerCase().includes(trimmed) ||
            (cs.dir || '').toLowerCase().includes(trimmed) ||
            clientParties.some(
              (p) =>
                p.name.toLowerCase().includes(trimmed) ||
                (p.role || '').toLowerCase().includes(trimmed)
            ) ||
            oppParties.some(
              (p) =>
                p.name.toLowerCase().includes(trimmed) ||
                (p.role || '').toLowerCase().includes(trimmed)
            )
          );
        })
      : cases.filter((item) => !item.isDeleted);
  }, [cases, trimmed]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  // الصفحة بتتقص عند الرسم بدل ما تتظبط في effect: نفس السلوك من غير
  // إعادة رسم زيادة، والصفحة ما بتعديش آخر صفحة لما القايمة تقصر.
  const safePage = Math.min(page, pageCount - 1);
  const visibleCases = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);


  const handleCopyPath = (id: string, path: string) => {
    navigator.clipboard.writeText(path);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <WorkspaceCardShell
      isFullscreen={isFullscreen}
      onCloseFullscreen={() => setIsFullscreen(false)}
    >
      <PendingApprovalNotice ids={pendingApprovalIds} className="mx-3 mt-2" />
      <SectionHeaderBar
        icon={<Briefcase className="w-5 h-5 text-amber-500 dark:text-amber-400 shrink-0" />}
        title="جدول قضايا وملفات المكتب"
        count={filtered.length}
        subtitle="إدارة كافة القضايا مع إمكانية الوصول السريع إلى مجلدات المستندات والمذكرات على الجهاز"
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
        searchQuery={searchQuery}
        onSearchChange={(val) => {
          setSearchQuery(val);
          setPage(0);
        }}
        searchPlaceholder="بحث برقم القضية، الموكل، الخصم، أو المسار..."
        primaryActionLabel="فتح قضية جديدة"
        primaryActionIcon={<FolderPlus className="w-4 h-4" />}
        onPrimaryAction={onOpenAddModal}
      />

      {onOpenFolderTree && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => onOpenFolderTree({})}
            className="flex items-center gap-2 rounded-xl border border-amber-400/60 px-3 py-2 text-xs font-bold text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
          >
            <FolderTree className="w-4 h-4" />
            شجرة الملفات
          </button>
        </div>
      )}

      <DataTableContainer
        isEmpty={filtered.length === 0}
        emptyState={
          <div className="space-y-2 text-slate-500 dark:text-slate-400 text-xs">
            <Briefcase className="w-8 h-8 mx-auto opacity-50 text-amber-400" />
            <p className="font-semibold">لا توجد قضايا تطابق البحث.</p>
          </div>
        }
        pagination={
          <PaginationControls
            total={filtered.length}
            page={safePage}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
          />
        }
      >
                {/* تليفون: كروت بدل جدول سطح المكتب */}
        <div className="md:hidden space-y-2 p-2">
          {visibleCases.length === 0 && (
            <p className="text-center text-xs text-slate-500 dark:text-slate-400 py-6">لا توجد قضايا مطابقة للبحث.</p>
          )}
          {visibleCases.map((cs) => {
            const clientParties = getCaseClientsList(cs);
            const oppParties = getCaseOpponentsList(cs);
            return (
              <div
                key={`card-${cs.id}`}
                onClick={() => onOpenCaseDetails?.(cs)}
                className="liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 p-3 active:scale-[0.995] transition"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-bold text-[13px] text-sky-600 dark:text-sky-300 flex items-center gap-1 min-w-0">
                    <Briefcase className="w-3.5 h-3.5 shrink-0 opacity-80" />
                    <span className="truncate">{cs.no || 'بدون رقم'}</span>
                  </span>
                  {cs.device_type === 'mobile' && (
                    <span className="shrink-0 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-300 border border-sky-400/30 text-[9.5px] font-semibold">هاتف</span>
                  )}
                </div>
                <div className="mt-1.5 space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                  <div className="truncate">الموكل: <b className="text-slate-800 dark:text-slate-100">{formatPartiesSummary(clientParties, cs.client) || '—'}</b></div>
                  <div className="truncate">الخصم: {formatPartiesSummary(oppParties, cs.opp || 'غير محدد')}</div>
                  <div className="truncate">المحكمة: {cs.court || 'غير محددة'}{cs.chamber ? ` — ${cs.chamber}` : ''}</div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    onClick={(e) => { e.stopPropagation(); onOpenCaseDetails?.(cs); }}
                    className="px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-400/30 text-sky-700 dark:text-sky-300 text-[10.5px] font-bold"
                  >
                    ملف القضية
                  </button>
                  {canManageRecords && (
                    <button
                      onClick={(e) => { e.stopPropagation(); onEditCase(cs); }}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/[0.06] border border-slate-300 dark:border-white/10 text-slate-700 dark:text-slate-200 text-[10.5px] font-bold"
                      title="تعديل بيانات القضية"
                    >
                      تعديل
                    </button>
                  )}
                  {canManageRecords && (confirmDeleteId === cs.id ? (
                    <span className="flex items-center gap-1 bg-rose-500/15 border border-rose-500/40 rounded-lg px-1.5 py-0.5">
                      <span className="text-[10px] text-rose-600 dark:text-rose-300 font-bold">حذف؟</span>
                      <button
                        onClick={(e) => { e.stopPropagation(); onDeleteCase(cs.id); setConfirmDeleteId(null); }}
                        className="px-1.5 py-0.5 bg-rose-600 text-white rounded text-[10px] font-bold"
                        title="تأكيد حذف ملف القضية نهائياً"
                      >
                        نعم
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(null); }}
                        className="px-1 py-0.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded text-[10px]"
                        title="إلغاء الحذف"
                      >
                        لا
                      </button>
                    </span>
                  ) : (
                    <button
                      onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(cs.id); }}
                      className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-[10.5px] font-bold"
                      title="حذف القضية نهائياً"
                    >
                      حذف
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        {/* كمبيوتر: الجدول زي ما هو */}
        <div className="hidden md:block">
        <table className="w-full text-right text-[11.5px]">
          <thead className="bg-slate-100/95 dark:bg-slate-900/90 backdrop-blur text-slate-800 dark:text-slate-200 border-b border-slate-200 dark:border-white/10 sticky top-0 z-10 text-[11px]">
            <tr>
              <th className="px-2 py-2 whitespace-nowrap">رقم الدعوى</th>
              <th className="px-2 py-2 whitespace-nowrap">الموكل</th>
              <th className="px-2 py-2 whitespace-nowrap">الخصم</th>
              <th className="px-2 py-2 whitespace-nowrap">موضوع الدعوى</th>
              <th className="px-2 py-2 whitespace-nowrap">المحكمة</th>
              {!phoneNoPaths && <th className="px-2 py-2 whitespace-nowrap">المجلد</th>}
              <th className="px-2 py-2 whitespace-nowrap">المسجل</th>
              <th className="px-2 py-2 text-center whitespace-nowrap">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {visibleCases.map((cs) => {
              const isMobile = cs.device_type === 'mobile';
              const clientParties = getCaseClientsList(cs);
              const oppParties = getCaseOpponentsList(cs);
              const primaryClientName = clientParties[0]?.name || cs.client;
              const linkedClient = clients.find(
                (c) => normalizePartyName(c.name) === normalizePartyName(primaryClientName)
              );
              const isSelected = selectedCaseId === cs.id;

              const openClientByName = (name: string) => {
                const matched = clients.find(
                  (c) => normalizePartyName(c.name) === normalizePartyName(name)
                );
                if (matched) {
                  onOpenClientDossier(matched);
                } else {
                  onOpenClientDossier({
                    id: `synthetic_${name}`,
                    name,
                    phone: '',
                    national: '',
                    poa: '',
                    address: '',
                  });
                }
              };

              const caseFullText = `📁 *بيانات قضية*
رقم الدعوى: ${cs.no}${cs.appealNo ? `\nرقم الطعن الاستئنافي: ${cs.appealNo}` : ''}${cs.appealCourt ? `\nمحكمة الاستئناف: ${cs.appealCourt}` : ''}${cs.appealChamber ? `\nالدائرة الاستئنافية: ${cs.appealChamber}` : ''}${cs.appealDate ? `\nتاريخ الطعن: ${cs.appealDate}` : ''}${cs.appealClientRole ? `\nصفة الموكل في الاستئناف: ${cs.appealClientRole}` : ''}${cs.appealOpponentRole ? `\nصفة الخصم في الاستئناف: ${cs.appealOpponentRole}` : ''}
الموكل: ${formatPartiesSummary(clientParties, cs.client)}
الخصم: ${formatPartiesSummary(oppParties, cs.opp || 'غير محدد')}
الموضوع: ${cs.sub || 'غير محدد'}
المحكمة: ${cs.court || 'غير محدد'}
${phoneNoPaths ? '' : `مسار المجلد: ${cs.dir || 'غير محدد'}`}`;

              return (
                <tr
                  key={cs.id}
                  onClick={() => onOpenCaseDetails?.(cs)}
                  className={`transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-amber-400/10 border-amber-400/30'
                      : 'hover:bg-slate-100/80 dark:hover:bg-white/[0.05]'
                  }`}
                  title="انقر لعرض تفاصيل القضية وخط سير الجلسات التراكمي"
                >
                  <td className="px-2 py-1.5 align-top font-bold" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => onOpenCaseDetails?.(cs)}
                      className="group flex w-[104px] flex-col items-start gap-0.5 overflow-hidden text-right font-bold cursor-pointer sm:w-[150px]"
                      title={UI.t20}
                    >
                      <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 group-hover:text-amber-700 dark:group-hover:text-amber-300 group-hover:underline tabular-nums">
                        <Briefcase className="w-3 h-3 shrink-0 opacity-70 group-hover:opacity-100 transition-opacity" />
                        <span className="min-w-0 flex-1 truncate">{cs.no}</span>
                      </span>
                      {cs.appealNo && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-500/10 border border-indigo-500/25 px-1 py-0.2 rounded tabular-nums">
                          <Scale className="w-2.5 h-2.5 shrink-0" />
                          <span>استئناف: {cs.appealNo}</span>
                        </span>
                      )}
                    </button>
                  </td>
                  <td className="px-2 py-1.5 align-top" onClick={(e) => e.stopPropagation()}>
                    <div className="flex w-[132px] flex-col items-start gap-1 sm:w-[176px]">
                      {(clientParties.length > 0 ? clientParties : [{ name: cs.client }]).map((cp, idx) => (
                        <button
                          key={`${cp.name}-${idx}`}
                          type="button"
                          onClick={() => openClientByName(cp.name)}
                          className="flex w-full min-w-0 items-start gap-1.5 text-right hover:underline text-slate-800 dark:text-slate-200 hover:text-amber-600 dark:hover:text-amber-400 font-medium cursor-pointer"
                          title="عرض بطاقة الموكل والملف الشامل"
                        >
                          {cp.role && (
                            <span className="shrink-0 whitespace-nowrap text-[9.5px] px-1 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25 font-semibold leading-tight">
                              {cp.role}
                            </span>
                          )}
                          <span className="min-w-0 flex-1 break-words leading-snug">{cp.name}</span>
                        </button>
                      ))}
                      {cs.appealClientRole && (
                        <span className="text-[9.5px] px-1 py-0.2 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 font-semibold">
                          في الاستئناف: {cs.appealClientRole}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-1.5 align-top text-slate-700 dark:text-slate-300">
                    <div className="flex w-[132px] flex-col items-start gap-1 sm:w-[176px]">
                      {oppParties.length > 0 ? (
                        oppParties.map((op, idx) => (
                          <div key={`${op.name}-${idx}`} className="flex w-full min-w-0 items-start gap-1.5">
                            {op.role && (
                              <span className="shrink-0 whitespace-nowrap text-[9.5px] px-1 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/25 font-semibold leading-tight">
                                {op.role}
                              </span>
                            )}
                            <span className="min-w-0 flex-1 break-words leading-snug">{op.name}</span>
                          </div>
                        ))
                      ) : (
                        <span className="min-w-0 break-words leading-snug">{cs.opp || '-'}</span>
                      )}
                      {cs.appealOpponentRole && (
                        <span className="text-[9.5px] px-1 py-0.2 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 font-semibold">
                          في الاستئناف: {cs.appealOpponentRole}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-1.5 text-slate-700 dark:text-slate-300 max-w-[140px] truncate" title={cs.sub}>
                    {cs.sub || '-'}
                  </td>
                  <td className="px-2 py-1.5 text-slate-600 dark:text-slate-400 max-w-[130px]">
                    <div className="truncate" title={cs.court}>{cs.court || '-'}</div>
                    {cs.appealCourt && (
                      <div className="text-[10px] text-indigo-600 dark:text-indigo-300 font-medium truncate" title={`${cs.appealCourt}${cs.appealChamber ? ` (${cs.appealChamber})` : ''}`}>
                        استئناف: {cs.appealCourt}
                        {cs.appealChamber ? ` (${cs.appealChamber})` : ''}
                      </div>
                    )}
                  </td>
                  {!phoneNoPaths && (
                  <td
                    className="px-2 py-1.5 font-mono text-[10.5px] text-slate-600 dark:text-slate-400 max-w-[130px] truncate"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center gap-1">
                      <button
                        onClick={(e) => { e.stopPropagation(); return onOpenCaseFolder ? onOpenCaseFolder(cs) : onOpenFolder(cs.dir, cs.no); }}
                        className="truncate text-amber-700 dark:text-amber-300 hover:text-amber-600 dark:hover:text-amber-200 hover:underline cursor-pointer"
                        title={`فتح المجلد: ${cs.dir}`}
                      >
                        {cs.dir || 'غير محدد'}
                      </button>
                      {cs.dir && (
                        <button
                          onClick={() => handleCopyPath(cs.id, cs.dir)}
                          className="p-0.5 hover:text-amber-600 dark:hover:text-amber-400 rounded transition-colors shrink-0 cursor-pointer"
                          title="نسخ المسار"
                        >
                          {copiedId === cs.id ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      )}
                    </div>
                  </td>
                  )}
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${
                        isMobile
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                          : 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/30'
                      }`}
                    >
                      {isMobile ? <Smartphone className="w-3 h-3" /> : <Laptop className="w-3 h-3" />}
                      <span>{cs.created_by || 'الكمبيوتر'}</span>
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-center whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-center gap-1">
                      {onOpenCaseDetails && (
                        <button
                          onClick={() => onOpenCaseDetails(cs)}
                          className="flex items-center gap-1 px-2 py-1 liquid-glass-btn bg-amber-500/20 hover:bg-amber-500 text-amber-800 dark:text-amber-300 hover:text-slate-950 rounded-lg text-[10.5px] font-bold transition-all border border-amber-500/40 shadow-xs cursor-pointer whitespace-nowrap shrink-0"
                          title="عرض بيانات القضية وخط سير الجلسات بمجرد النقر"
                        >
                          <Calendar className="w-3 h-3 text-amber-500" />
                          <span className="hidden sm:inline">خط السير</span>
                        </button>
                      )}

                      {!phoneNoPaths && (
                      <button
                        onClick={(e) => { e.stopPropagation(); return onOpenCaseFolder ? onOpenCaseFolder(cs) : onOpenFolder(cs.dir, cs.no); }}
                        className="flex items-center gap-1 px-2 py-1 liquid-glass-btn bg-slate-100 dark:bg-white/[0.06] hover:bg-amber-400 text-slate-800 dark:text-slate-200 hover:text-slate-950 rounded-lg text-[10.5px] font-bold transition-all border border-slate-300 dark:border-white/10 shadow-xs cursor-pointer whitespace-nowrap shrink-0"
                        title="فتح مجلد مستندات القضية على الجهاز"
                      >
                        <FolderOpen className="w-3 h-3" />
                        <span className="hidden sm:inline">المجلد</span>
                      </button>
                      )}

                      {onOpenNoteForCase && (
                        <button
                          onClick={() => onOpenNoteForCase(cs)}
                          className="relative flex items-center gap-1 px-1.5 py-1 liquid-glass-btn bg-white dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-amber-400/20 text-slate-700 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-300 rounded-lg text-[10.5px] font-bold transition-all border border-slate-300 dark:border-white/10 hover:border-amber-400/40 cursor-pointer whitespace-nowrap shrink-0"
                          title="تدوين أو عرض ملاحظات القضية بالمفكرة"
                        >
                          <StickyNote className="w-3 h-3 text-amber-500 dark:text-amber-400" />
                          {(() => {
                            const caseNotesCount = notes.filter(
                              (n) =>
                                n.caseId === cs.id ||
                                n.caseNo === cs.no ||
                                (cs.appealNo && n.caseNo === cs.appealNo)
                            ).length;
                            return caseNotesCount > 0 ? (
                              <span className="text-[9.5px] font-mono px-1 rounded bg-amber-400 text-slate-950 font-bold tabular-nums">
                                {caseNotesCount}
                              </span>
                            ) : (
                              <span className="hidden lg:inline text-[10px]">ملاحظة</span>
                            );
                          })()}
                        </button>
                      )}

                      <button
                        onClick={() => onEditCase(cs)}
                        className="p-1 text-slate-600 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-slate-200/70 dark:hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
                        title="تعديل بيانات القضية"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>

                      {confirmDeleteId === cs.id ? (
                        <div className="flex items-center gap-1 bg-rose-500/20 border border-rose-500/40 rounded-lg px-1 py-0.5 animate-in fade-in zoom-in-95 duration-100">
                          <span className="text-[10px] text-rose-300 font-bold">حذف؟</span>
                          <button
                            onClick={() => {
                              onDeleteCase(cs.id);
                              setConfirmDeleteId(null);
                            }}
                            className="px-1.5 py-0.5 bg-rose-600 hover:bg-rose-700 text-white rounded text-[10px] font-bold transition cursor-pointer"
                            title="تأكيد حذف ملف القضية نهائياً"
                          >
                            نعم
                          </button>
                          <button
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-1 py-0.5 bg-slate-700 hover:bg-slate-600 text-slate-500 dark:text-slate-300 rounded text-[10px] transition cursor-pointer"
                            title="إلغاء الحذف"
                          >
                            لا
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setConfirmDeleteId(cs.id)}
                          className="p-1 text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer"
                          title="حذف القضية نهائياً"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <ActionMenu
                        title={`خيارات قضية: ${cs.no}`}
                        onEdit={() => onEditCase(cs)}
                        onOpenFolder={() => (onOpenCaseFolder ? onOpenCaseFolder(cs) : onOpenFolder(cs.dir, cs.no))}
                        folderLabel={UI.t22}
                        onOpenDossier={linkedClient ? () => onOpenClientDossier(linkedClient) : undefined}
                        onCopyText={{ label: 'نسخ رقم القضية', text: cs.no }}
                        onCopyFull={{ label: 'نسخ بطاقة القضية كاملة', text: caseFullText }}
                        isSelected={isSelected}
                        onToggleSelect={() => setSelectedCaseId(isSelected ? null : cs.id)}
                        onDelete={() => onDeleteCase(cs.id)}
                        deleteLabel="حذف القضية"
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      </DataTableContainer>
    </WorkspaceCardShell>
  );
};
