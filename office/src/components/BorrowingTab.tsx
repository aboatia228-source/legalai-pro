import React, { useState } from 'react';
import { FileSignature, Plus, CheckCircle2, RotateCcw, Edit3 } from 'lucide-react';
import { BORROW_AT_COURT, BorrowItem, Client } from '../types';
import { ActionMenu } from './ActionMenu';
import { openWhatsApp } from '../lib/whatsappUtils';
import { WorkspaceCardShell } from './ui/WorkspaceCardShell';
import { SectionHeaderBar } from './ui/SectionHeaderBar';
import { DataTableContainer } from './ui/DataTableContainer';
import { PendingApprovalNotice } from './PendingApprovalBadge';
import { usePendingApprovalRows } from '../hooks/usePendingApprovalRows';

interface Props {
  borrowings: BorrowItem[];
  clients: Client[];
  onOpenAddModal: () => void;
  onEditBorrow: (item: BorrowItem) => void;
  onToggleStatus: (id: string) => void;
  onDeleteBorrow: (id: string) => void;
  onOpenClientDossier: (client: Client) => void;
  onOpenFolder?: (path: string, title: string) => void;
}

export const BorrowingTab: React.FC<Props> = ({
  borrowings,
  clients,
  onOpenAddModal,
  onEditBorrow,
  onToggleStatus,
  onDeleteBorrow,
  onOpenClientDossier,
  onOpenFolder,
}) => {
  // تعديلات الجهاز المستنية اعتماد المكتب: بتتعرض على الشاشة بدل ما تتخفي.
  const pendingApprovalIds = usePendingApprovalRows();

  const [selectedBorrowId, setSelectedBorrowId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const pendingCount = borrowings.filter(
    (b) => b.status !== 'تم الاسترداد' && b.loan_status !== 'تم الاسترداد'
  ).length;

  return (
    <WorkspaceCardShell
      isFullscreen={isFullscreen}
      onCloseFullscreen={() => setIsFullscreen(false)}
    >
      <PendingApprovalNotice ids={pendingApprovalIds} className="mx-3 mt-2" />
      <SectionHeaderBar
        icon={<FileSignature className="w-5 h-5 text-amber-500 dark:text-amber-400 shrink-0" />}
        title="تتبع إعارة المستندات وأصول التوكيلات الرسمية"
        count={borrowings.length}
        subtitle={
          <>
            سجل رقابي دقيق لحماية ومنع فقدان التوكيلات أو أصول المستندات المعارة للزملاء أو الموكلين.
            {pendingCount > 0 && (
              <span className="text-rose-600 dark:text-rose-400 font-bold mr-2 tabular-nums">
                (يوجد حالياً {pendingCount} مستند قيد الإعارة بالخارج)
              </span>
            )}
          </>
        }
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
        primaryActionLabel="تسجيل إعارة مستند / توكيل"
        primaryActionIcon={<Plus className="w-4 h-4" />}
        onPrimaryAction={onOpenAddModal}
      />

      <DataTableContainer
        isEmpty={borrowings.length === 0}
        emptyState={
          <div className="space-y-2 text-slate-500 dark:text-slate-400 text-xs">
            <FileSignature className="w-8 h-8 mx-auto opacity-50 text-amber-400" />
            <p className="font-semibold">لا توجد مستندات معارة مسجلة حالياً.</p>
          </div>
        }
      >
        <table className="w-full text-right text-[11.5px]">
          <thead className="bg-slate-100/95 dark:bg-slate-900/90 backdrop-blur text-slate-800 dark:text-slate-200 border-b border-slate-200 dark:border-white/10 sticky top-0 z-10 text-[11px]">
            <tr>
              <th className="px-2 py-2 whitespace-nowrap">المستند / التوكيل</th>
              <th className="px-2 py-2 whitespace-nowrap">الموكل</th>
              <th className="px-2 py-2 whitespace-nowrap">المستعير</th>
              <th className="px-2 py-2 whitespace-nowrap">الهاتف</th>
              <th className="px-2 py-2 whitespace-nowrap">تاريخ الاستعارة</th>
              <th className="px-2 py-2 whitespace-nowrap">موعد الإعادة</th>
              <th className="px-2 py-2 text-center whitespace-nowrap">الحالة</th>
              <th className="px-2 py-2 whitespace-nowrap">ملاحظات</th>
              <th className="px-2 py-2 text-center whitespace-nowrap">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {borrowings.map((b) => {
              const displayStatus = b.status || b.loan_status || 'قيد الإعارة';
              const isReturned = displayStatus === 'تم الاسترداد' || b.loan_status === 'تم الاسترداد';
              const isOverdue = displayStatus === 'متأخر الاسترداد';
              const isAtCourt = displayStatus === BORROW_AT_COURT;
              const itemType = b.itemType || b.item_type;
              const poaNumber = b.poaNumber || b.poa_number;
              const returnedDate = b.returnedDate || b.returned_date;
              const linkedClient = clients.find((c) => c.name === b.client);
              const isSelected = selectedBorrowId === b.id;

              const borrowFullText = `📑 *بيانات إعارة مستند*
المستند: ${b.doc}${itemType ? `\nالنوع: ${itemType}` : ''}${poaNumber ? `\nرقم التوكيل/القيد: ${poaNumber}` : ''}
الموكل المرتبط: ${b.client || 'غير محدد'}
المستعير: ${b.person}
الهاتف: ${b.phone || 'غير مسجل'}
تاريخ الاستلام: ${b.date}
تاريخ الإرجاع المتوقع: ${b.returnDate}
الحالة: ${displayStatus}${returnedDate ? `\nتاريخ الاسترداد الفعلي: ${returnedDate}` : ''}
ملاحظات: ${b.notes || 'لا توجد'}`;

              return (
                <tr
                  key={b.id}
                  className={`transition-colors ${
                    isSelected
                      ? 'bg-amber-400/10 border-amber-400/30'
                      : 'hover:bg-slate-100/60 dark:hover:bg-white/[0.04]'
                  }`}
                >
                  <td className="px-2 py-1.5 font-bold text-amber-700 dark:text-amber-300 max-w-[160px]" title={b.doc}>
                    <div className="truncate">{b.doc}</div>
                    {(itemType || poaNumber) && (
                      <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400 truncate">
                        {[itemType, poaNumber].filter(Boolean).join(' • ')}
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-1.5 max-w-[125px]">
                    <button
                      onClick={() => {
                        if (linkedClient) onOpenClientDossier(linkedClient);
                      }}
                      title={b.client || '-'}
                      className="hover:underline text-slate-800 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 font-medium cursor-pointer truncate block max-w-full text-right"
                    >
                      {b.client || '-'}
                    </button>
                  </td>
                  <td className="px-2 py-1.5 font-semibold text-slate-900 dark:text-slate-200 max-w-[120px] truncate" title={b.person}>{b.person}</td>
                  <td className="px-2 py-1.5 text-slate-700 dark:text-slate-300 dir-ltr text-right font-mono tabular-nums whitespace-nowrap">
                    {b.phone || '-'}
                  </td>
                  <td className="px-2 py-1.5 text-slate-700 dark:text-slate-300 whitespace-nowrap tabular-nums">
                    {b.date}
                  </td>
                  <td className="px-2 py-1.5 font-bold text-rose-600 dark:text-rose-400 whitespace-nowrap tabular-nums">
                    <div>{b.returnDate}</div>
                    {isReturned && returnedDate && (
                      <div className="text-[10px] font-medium text-emerald-500">أُعيد: {returnedDate}</div>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-center whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold border whitespace-nowrap ${
                        isReturned
                          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
                          : isAtCourt
                          ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30'
                          : isOverdue
                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40 animate-pulse'
                          : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                      }`}
                    >
                      {isReturned ? <CheckCircle2 className="w-3 h-3" /> : <RotateCcw className="w-3 h-3" />}
                      <span>{displayStatus}</span>
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-slate-700 dark:text-slate-300 max-w-[140px] truncate" title={b.notes}>{b.notes || '-'}</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        onClick={() => onToggleStatus(b.id)}
                        className={`px-2 py-1 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer border whitespace-nowrap shrink-0 ${
                          isReturned
                            ? 'liquid-glass-btn bg-slate-100 dark:bg-white/[0.05] hover:bg-slate-200 dark:hover:bg-white/[0.1] text-slate-800 dark:text-slate-300 border-slate-300 dark:border-white/10'
                            : 'bg-emerald-600 dark:bg-emerald-500 hover:bg-emerald-500 text-white dark:text-slate-950 font-black border-emerald-500/40 shadow-[0_0_10px_rgba(16,185,129,0.3)]'
                        }`}
                      >
                        {isReturned ? 'إعادة' : 'استلام'}
                      </button>

                      <button
                        onClick={() => onEditBorrow(b)}
                        className="p-1 text-slate-600 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-slate-200/70 dark:hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
                        title="تعديل بيانات الإعارة"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>

                      <ActionMenu
                        title={`خيارات: ${b.doc}`}
                        onEdit={() => onEditBorrow(b)}
                        onWhatsApp={
                          b.phone
                            ? () => openWhatsApp({ phone: b.phone, message: borrowFullText })
                            : undefined
                        }
                        onCopyText={b.phone ? { label: 'نسخ رقم المستعير', text: b.phone } : undefined}
                        onCopyFull={{ label: 'نسخ بيانات الإعارة كاملة', text: borrowFullText }}
                        onOpenDossier={linkedClient ? () => onOpenClientDossier(linkedClient) : undefined}
                        onOpenFolder={
                          linkedClient && onOpenFolder
                            ? () => onOpenFolder(linkedClient.folder_path || '', linkedClient.name)
                            : undefined
                        }
                        folderLabel="فتح مجلد الموكل"
                        isSelected={isSelected}
                        onToggleSelect={() => setSelectedBorrowId(isSelected ? null : b.id)}
                        onDelete={() => onDeleteBorrow(b.id)}
                        deleteLabel="حذف سجل الإعارة"
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </DataTableContainer>
    </WorkspaceCardShell>
  );
};
