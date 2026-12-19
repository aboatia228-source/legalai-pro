import React, { useState } from 'react';
import { Stamp, Plus, Smartphone, Laptop, Scroll, Gavel, UserCheck, Scale, Edit3 } from 'lucide-react';
import { Client, EXEC_TYPE_EXECUTION, ExecutionItem, ExecutionType } from '../types';
import { ActionMenu } from './ActionMenu';
import { WorkspaceCardShell } from './ui/WorkspaceCardShell';
import { SectionHeaderBar } from './ui/SectionHeaderBar';
import { DataTableContainer } from './ui/DataTableContainer';
import { PendingApprovalNotice } from './PendingApprovalBadge';
import { LegalNoticeActionModal } from './Modals/LegalNoticeActionModal';
import { usePendingApprovalRows } from '../hooks/usePendingApprovalRows';

interface Props {
  executions: ExecutionItem[];
  clients: Client[];
  onOpenAddModal: () => void;
  onEditExecution: (item: ExecutionItem) => void;
  onDeleteExecution: (id: string) => void;
  /** المدير العام بس: الحذف من كارت التليفون (والرفض من المصدر للباقي). */
  canManageRecords?: boolean;
  onOpenClientDossier: (client: Client) => void;
  onOpenFolder?: (path: string, title: string) => void;
  /** مجلد الإعلانات على الجهاز، وبروفايل المكتب: بيستخدموا في إجراء الإعلان. */
  noticesBasePath?: string;
  profile?: any;
  onNotify?: (message: string) => void;
}

export const ExecutionNoticesTab: React.FC<Props> = ({
  executions,
  clients,
  onOpenAddModal,
  onEditExecution,
  onDeleteExecution,
  canManageRecords = false,
  onOpenClientDossier,
  onOpenFolder,
  noticesBasePath = 'C:\\المكتب القانوني',
  profile,
  onNotify,
}) => {
  // تعديلات الجهاز المستنية اعتماد المكتب: بتتعرض على الشاشة بدل ما تتخفي.
  const pendingApprovalIds = usePendingApprovalRows();

  const [activeFilter, setActiveFilter] = useState<'ALL' | ExecutionType>('ALL');
  const [selectedExecId, setSelectedExecId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // إجراء على الإعلان: النافذة اللي كانت موجودة في نسخته الأصلية واتشالت في
  // إعادة البناء. بترجّع هنا من نفس الشاشة اللي الإعلان بيتسجل فيها.
  const [isNoticeActionOpen, setIsNoticeActionOpen] = useState(false);

  const filtered =
    activeFilter === 'ALL' ? executions : executions.filter((e) => e.type === activeFilter);

  const getTagStyle = (type: ExecutionType) => {
    switch (type) {
      case 'إعلان قضائي':
        return 'bg-blue-500/15 text-blue-400 border-blue-500/30';
      case EXEC_TYPE_EXECUTION:
        return 'bg-rose-500/15 text-rose-400 border-rose-500/30';
      case 'جلسة خبراء':
        return 'bg-purple-500/15 text-purple-400 border-purple-500/30';
      case 'جلسة بيوع عقارية':
        return 'bg-orange-500/15 text-orange-400 border-orange-500/30';
      default:
        return 'bg-amber-500/15 text-amber-400 border-amber-500/30';
    }
  };

  return (
    <WorkspaceCardShell
      isFullscreen={isFullscreen}
      onCloseFullscreen={() => setIsFullscreen(false)}
    >
      <PendingApprovalNotice ids={pendingApprovalIds} className="mx-3 mt-2" />
      <SectionHeaderBar
        icon={<Stamp className="w-5 h-5 text-amber-500 dark:text-amber-400 shrink-0" />}
        title="جدول متابعة الإعلانات القضائية ومأموريات الخبراء والتنفيذ"
        count={executions.length}
        subtitle="متابعة مواعيد أقلام المحضرين، مكاتب خبراء وزارة العدل، وجلسات المزادات العقارية"
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
        primaryActionLabel="تسجيل إعلان / خبير جديد"
        primaryActionIcon={<Plus className="w-4 h-4" />}
        onPrimaryAction={onOpenAddModal}
      />

      {/* إجراء على إعلان: إنذار/إعلان جاهز بمستند محكمة في خطوة واحدة */}
      <div className="shrink-0 flex flex-wrap items-center gap-2 px-4 pb-2">
        <button
          type="button"
          onClick={() => setIsNoticeActionOpen(true)}
          data-notice-action="1"
          className="px-3 py-1.5 rounded-xl text-xs font-bold bg-sky-500/15 border border-sky-400/30 text-sky-700 dark:text-sky-200 hover:bg-sky-500/25 flex items-center gap-1.5"
          title="اختر نوع الإعلان، وولّد مستند المحكمة، وافتح مجلد الإعلانات"
        >
          <Scroll className="w-3.5 h-3.5" />
          إجراء على إعلان
        </button>
      </div>

      {/* Filter buttons */}
      <div className="shrink-0 flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-slate-200/80 dark:border-white/10">
        <button
          onClick={() => setActiveFilter('ALL')}
          className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-all whitespace-nowrap ${
            activeFilter === 'ALL'
              ? 'bg-amber-400 text-slate-950 font-bold shadow-[0_0_12px_var(--accent-glow)]'
              : 'liquid-glass-btn bg-white/[0.04] text-slate-500 dark:text-slate-300 hover:bg-white/[0.08] border border-white/5'
          }`}
        >
          الكل ({executions.length})
        </button>
        <button
          onClick={() => setActiveFilter('إعلان قضائي')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-all whitespace-nowrap ${
            activeFilter === 'إعلان قضائي'
              ? 'bg-blue-400 text-slate-950 font-bold shadow-[0_0_12px_rgba(96,165,250,0.4)]'
              : 'liquid-glass-btn bg-white/[0.04] text-slate-500 dark:text-slate-300 hover:bg-white/[0.08] border border-white/5'
          }`}
        >
          <Scroll className="w-3.5 h-3.5 text-blue-400" />
          <span>إعلانات المحضرين</span>
        </button>
        <button
          onClick={() => setActiveFilter(EXEC_TYPE_EXECUTION)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-all whitespace-nowrap ${
            activeFilter === EXEC_TYPE_EXECUTION
              ? 'bg-rose-400 text-slate-950 font-bold shadow-[0_0_12px_rgba(251,113,133,0.4)]'
              : 'liquid-glass-btn bg-white/[0.04] text-slate-500 dark:text-slate-300 hover:bg-white/[0.08] border border-white/5'
          }`}
        >
          <Gavel className="w-3.5 h-3.5 text-rose-400" />
          <span>الصيغ التنفيذية</span>
        </button>
        <button
          onClick={() => setActiveFilter('جلسة خبراء')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-all whitespace-nowrap ${
            activeFilter === 'جلسة خبراء'
              ? 'bg-purple-400 text-slate-950 font-bold shadow-[0_0_12px_rgba(168,85,247,0.4)]'
              : 'liquid-glass-btn bg-white/[0.04] text-slate-500 dark:text-slate-300 hover:bg-white/[0.08] border border-white/5'
          }`}
        >
          <UserCheck className="w-3.5 h-3.5 text-purple-400" />
          <span>جلسات الخبراء</span>
        </button>
        <button
          onClick={() => setActiveFilter('جلسة بيوع عقارية')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-all whitespace-nowrap ${
            activeFilter === 'جلسة بيوع عقارية'
              ? 'bg-orange-400 text-slate-950 font-bold shadow-[0_0_12px_var(--accent-glow)]'
              : 'liquid-glass-btn bg-white/[0.04] text-slate-500 dark:text-slate-300 hover:bg-white/[0.08] border border-white/5'
          }`}
        >
          <Scale className="w-3.5 h-3.5 text-orange-400" />
          <span>جلسات البيوع والمزاد</span>
        </button>
      </div>

      <DataTableContainer
        isEmpty={filtered.length === 0}
        emptyState={
          <div className="space-y-2 text-slate-500 dark:text-slate-400 text-xs">
            <Stamp className="w-8 h-8 mx-auto opacity-50 text-amber-400" />
            <p className="font-semibold">لا توجد إجراءات مسجلة في هذا القسم.</p>
          </div>
        }
      >
        {/* تليفون: كروت بدل جدول سطح المكتب */}
        <div className="md:hidden space-y-2 p-2">
          {filtered.length === 0 && <p className="text-center text-xs text-slate-500 dark:text-slate-400 py-6">لا توجد إجراءات مسجلة في هذا القسم.</p>}
          {filtered.map((e) => (
            <div key={`card-${e.id}`} className="liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 p-3">
              <div className="flex items-start justify-between gap-2">
                <span className={`inline-block px-2 py-0.5 rounded border text-[10.5px] font-bold ${getTagStyle(e.type)}`}>{e.type}</span>
                <span className="font-bold text-[12.5px] text-sky-600 dark:text-sky-300 font-mono">{e.caseNo || '—'}</span>
              </div>
              <div className="mt-1.5 space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                <div className="truncate">الموكل: <b className="text-slate-800 dark:text-slate-100">{e.client || 'غير محدد'}</b></div>
                <div className="truncate">الجهة/الخبير: {e.expertName || '—'}</div>
                <div className="truncate">الموضوع: {e.caseType || '—'}</div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono tabular-nums">{e.date || '—'}</span>
                  {e.status && <span className="px-1.5 py-0.5 rounded bg-white/5 border border-slate-200/70 dark:border-white/10 text-[10px]">{e.status}</span>}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  onClick={() => onEditExecution(e)}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/[0.06] border border-slate-300 dark:border-white/10 text-slate-700 dark:text-slate-200 text-[10.5px] font-bold"
                  title="تعديل بيانات الإجراء"
                >
                  تعديل
                </button>
                {canManageRecords && (
                  <button
                    onClick={() => onDeleteExecution(e.id)}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-[10.5px] font-bold"
                    title="حذف الإجراء نهائياً"
                  >
                    حذف
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* كمبيوتر: الجدول زي ما هو */}
        <div className="hidden md:block">
        <table className="w-full text-right text-[11.5px]">
          <thead className="bg-slate-100/95 dark:bg-slate-900/90 backdrop-blur text-slate-800 dark:text-slate-200 border-b border-slate-200 dark:border-white/10 sticky top-0 z-10 text-[11px]">
            <tr>
              <th className="px-2 py-2 whitespace-nowrap">نوع الإجراء</th>
              <th className="px-2 py-2 whitespace-nowrap">رقم القضية</th>
              <th className="px-2 py-2 whitespace-nowrap">الموكل</th>
              <th className="px-2 py-2 whitespace-nowrap">الخبير / الجهة</th>
              <th className="px-2 py-2 whitespace-nowrap">الموضوع</th>
              <th className="px-2 py-2 whitespace-nowrap">التاريخ</th>
              <th className="px-2 py-2 whitespace-nowrap">المطلوب / الحالة</th>
              <th className="px-2 py-2 whitespace-nowrap">المدخل</th>
              <th className="px-2 py-2 text-center whitespace-nowrap">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {filtered.map((e) => {
              const isMobile = e.device_type === 'mobile';
              const linkedClient = clients.find((c) => c.name === e.client);
              const isSelected = selectedExecId === e.id;

              const refNo = e.referenceNumber || e.reference_number;
              const oppName = e.opponentName || e.opponent_name;
              const amtText = e.amountText || e.amount_text;
              const fullExecText = `📜 *بيانات إجراء قضائي / خبير*
النوع: ${e.type}
رقم القضية: ${e.caseNo}
الموكل: ${e.client || 'غير محدد'}${oppName ? `\nالخصم: ${oppName}` : ''}
الجهة / الخبير: ${e.expertName || 'غير محدد'}${refNo ? `\nرقم القيد/المحضر: ${refNo}` : ''}
الموضوع: ${e.caseType || 'غير محدد'}${amtText ? `\nالمبلغ/الأمانة: ${amtText}` : ''}
التاريخ: ${e.date}
المطلوب: ${e.action}${e.status ? `\nالحالة: ${e.status}` : ''}${e.notes ? `\nملاحظات: ${e.notes}` : ''}`;

              return (
                <tr
                  key={e.id}
                  className={`transition-colors ${
                    isSelected ? 'bg-amber-400/10 border-amber-400/30' : 'hover:bg-white/[0.04]'
                  }`}
                >
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    <span className={`inline-block px-1.5 py-0.5 rounded border text-[10.5px] font-bold ${getTagStyle(e.type)}`}>
                      {e.type}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 font-bold text-slate-200 tabular-nums whitespace-nowrap">
                    <div>{e.caseNo}</div>
                    {refNo && (
                      <div className="text-[10px] font-normal text-amber-300/80">قيد: {refNo}</div>
                    )}
                  </td>
                  <td className="px-2 py-1.5 max-w-[140px]">
                    <button
                      onClick={() => {
                        if (linkedClient) onOpenClientDossier(linkedClient);
                      }}
                      title={e.client || '-'}
                      className="hover:underline text-slate-500 dark:text-slate-300 hover:text-amber-400 font-medium cursor-pointer truncate block max-w-full text-right"
                    >
                      {e.client || '-'}
                    </button>
                    {oppName && (
                      <div className="text-[10px] text-rose-300/80 truncate" title={`ضد: ${oppName}`}>
                        ضد: {oppName}
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-slate-500 dark:text-slate-300 max-w-[125px] truncate" title={e.expertName}>{e.expertName || '-'}</td>
                  <td className="px-2 py-1.5 text-slate-500 dark:text-slate-400 max-w-[130px]" title={e.caseType}>
                    <div className="truncate">{e.caseType || '-'}</div>
                    {amtText && (
                      <div className="text-[10px] text-emerald-400 truncate tabular-nums">{amtText}</div>
                    )}
                  </td>
                  <td className="px-2 py-1.5 font-bold text-amber-400 whitespace-nowrap tabular-nums">{e.date}</td>
                  <td className="px-2 py-1.5 text-slate-500 dark:text-slate-300 max-w-[175px]" title={e.notes ? `${e.action} — ${e.notes}` : e.action}>
                    <div className="truncate">{e.action || e.status || '-'}</div>
                    {e.status && e.status !== e.action && (
                      <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded bg-white/10 text-[9.5px] text-amber-300">
                        {e.status}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${
                        isMobile
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                          : 'bg-sky-500/10 text-sky-400 border-sky-500/30'
                      }`}
                    >
                      {isMobile ? <Smartphone className="w-3 h-3" /> : <Laptop className="w-3 h-3" />}
                      <span>{e.created_by || 'الكمبيوتر'}</span>
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-center whitespace-nowrap">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        onClick={() => onEditExecution(e)}
                        className="p-1 text-slate-500 dark:text-slate-300 hover:text-amber-400 hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
                        title="تعديل بيانات الإجراء"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>

                      <ActionMenu
                        title={`خيارات: ${e.caseNo}`}
                        onEdit={() => onEditExecution(e)}
                        onCopyText={{ label: 'نسخ رقم القضية', text: e.caseNo }}
                        onCopyFull={{ label: 'نسخ تفاصيل الإجراء كاملة', text: fullExecText }}
                        onOpenDossier={linkedClient ? () => onOpenClientDossier(linkedClient) : undefined}
                        onOpenFolder={
                          linkedClient && onOpenFolder
                            ? () => onOpenFolder(linkedClient.folder_path || '', linkedClient.name)
                            : undefined
                        }
                        folderLabel="فتح مجلد الموكل"
                        isSelected={isSelected}
                        onToggleSelect={() => setSelectedExecId(isSelected ? null : e.id)}
                        onDelete={() => onDeleteExecution(e.id)}
                        deleteLabel="حذف الإجراء"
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

      <LegalNoticeActionModal
        isOpen={isNoticeActionOpen}
        onClose={() => setIsNoticeActionOpen(false)}
        basePath={noticesBasePath}
        profile={profile}
        onOpenFolder={onOpenFolder || (() => {})}
        onOpenAddNoticeModal={() => { setIsNoticeActionOpen(false); onOpenAddModal(); }}
        onNotify={onNotify}
      />
    </WorkspaceCardShell>
  );
};
