import React, { useState, useEffect, useMemo } from 'react';
import { isNativeShell } from '../lib/hubEndpoint';
import { Users, UserPlus, FolderOpen, MessageSquare, Edit3, Smartphone } from 'lucide-react';
import { Client, CaseItem, DEFAULT_CLIENTS_BASE_PATH } from '../types';
import { ActionMenu } from './ActionMenu';
import { getCaseClientsList, normalizePartyName } from '../lib/folderUtils';
import { openWhatsApp } from '../lib/whatsappUtils';
import { PaginationControls } from './PaginationControls';
import { WorkspaceCardShell } from './ui/WorkspaceCardShell';
import { SectionHeaderBar } from './ui/SectionHeaderBar';
import { DataTableContainer } from './ui/DataTableContainer';
import { PendingApprovalNotice } from './PendingApprovalBadge';
import { usePendingApprovalRows } from '../hooks/usePendingApprovalRows';

const PAGE_SIZE = 50;

interface Props {
  clients: Client[];
  cases: CaseItem[];
  clientsBasePath?: string;
  onOpenAddModal: () => void;
  onEditClient: (client: Client) => void;
  onOpenDossier: (client: Client) => void;
  onOpenFolder: (path: string, clientName: string) => void;
  onDeleteClient: (id: string) => void;
  /** المدير العام بس: تعديل وحذف من كارت التليفون (والرفض من المصدر للباقي زي ما هو). */
  canManageRecords?: boolean;
}

export const ClientsTab: React.FC<Props> = ({
  clients,
  cases,
  clientsBasePath = DEFAULT_CLIENTS_BASE_PATH,
  onOpenAddModal,
  onEditClient,
  onOpenDossier,
  onOpenFolder,
  onDeleteClient,
  canManageRecords = false,
}) => {
  // تعديلات الجهاز المستنية اعتماد المكتب: بتتعرض على الشاشة بدل ما تتخفي.
  const pendingApprovalIds = usePendingApprovalRows();

  // على الهاتف لا نعرض أي مسار ملفات على جهاز المكتب.
  const phoneNoPaths = isNativeShell();
  const [filterQuery, setFilterQuery] = useState('');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [page, setPage] = useState(0);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const trimmed = filterQuery.trim().toLowerCase();
  const filtered = useMemo(() => {
    return trimmed
      ? clients.filter(
          (c) =>
            !c.isDeleted &&
            ((c.name || '').toLowerCase().includes(trimmed) ||
              (c.phone || '').includes(trimmed) ||
              (c.national || '').includes(trimmed) ||
              (c.poa || '').toLowerCase().includes(trimmed) ||
              Boolean(c.folder_path && c.folder_path.toLowerCase().includes(trimmed)))
        )
      : clients.filter((client) => !client.isDeleted);
  }, [clients, trimmed]);

  const caseCountsByClient = useMemo(() => {
    const counts = new Map<string, number>();
    (cases || [])
      .filter((item) => !item.isDeleted)
      .forEach((caseItem) => {
        const names = new Set(
          getCaseClientsList(caseItem)
            .map((party) => normalizePartyName(party.name))
            .filter(Boolean)
        );
        names.forEach((name) => counts.set(name, (counts.get(name) || 0) + 1));
      });
    return counts;
  }, [cases]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  // الصفحة بتتقص عند الرسم بدل ما تتظبط في effect.
  const safePage = Math.min(page, pageCount - 1);
  const visibleClients = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);


  return (
    <WorkspaceCardShell
      isFullscreen={isFullscreen}
      onCloseFullscreen={() => setIsFullscreen(false)}
    >
      <PendingApprovalNotice ids={pendingApprovalIds} className="mx-3 mt-2" />
      <SectionHeaderBar
        icon={<Users className="w-5 h-5 text-amber-500 dark:text-amber-400 shrink-0" />}
        title="دليل الموكلين وملفاتهم المستقلة"
        count={filtered.length}
        subtitle={
          phoneNoPaths ? (
            <>ملفات الموكلين محفوظة على جهاز المكتب وتُزامن مع التطبيق.</>
          ) : (
            <>
              مسار الموكلين الرئيسي:{' '}
              <code className="text-amber-700 dark:text-amber-300 font-mono text-[11px] liquid-glass px-2 py-0.5 rounded border border-slate-200 dark:border-white/10">
                {clientsBasePath}
              </code>
            </>
          )
        }
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
        searchQuery={filterQuery}
        onSearchChange={(val) => {
          setFilterQuery(val);
          setPage(0);
        }}
        searchPlaceholder="بحث بالاسم أو الهاتف أو التوكيل أو المجلد..."
        primaryActionLabel={canManageRecords ? 'إضافة موكل وإنشاء ملفه' : undefined}
        primaryActionIcon={canManageRecords ? <UserPlus className="w-4 h-4" /> : undefined}
        onPrimaryAction={canManageRecords ? onOpenAddModal : undefined}
      />

      <DataTableContainer
        isEmpty={filtered.length === 0}
        emptyState={
          <div className="space-y-2 text-slate-500 dark:text-slate-400 text-xs">
            <Users className="w-8 h-8 mx-auto opacity-50 text-amber-400" />
            <p className="font-semibold">لا يوجد موكلون مسجلون يطابقون البحث.</p>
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
          {visibleClients.length === 0 && (
            <p className="text-center text-xs text-slate-500 dark:text-slate-400 py-6">لا يوجد موكلون مسجلون يطابقون البحث.</p>
          )}
          {visibleClients.map((client) => {
            const linkedCount = caseCountsByClient.get(normalizePartyName(client.name)) || 0;
            return (
              <div
                key={`card-${client.id}`}
                onClick={() => onOpenDossier(client)}
                className="liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 p-3 active:scale-[0.995] transition"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-bold text-[13px] text-amber-600 dark:text-amber-300 flex items-center gap-1 min-w-0">
                    <Users className="w-3.5 h-3.5 shrink-0 opacity-80" />
                    <span className="truncate">{client.name}</span>
                  </span>
                  <span className="shrink-0 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/25 text-amber-600 dark:text-amber-300 text-[10px] font-bold tabular-nums">
                    {linkedCount} قضية
                  </span>
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="truncate">الهاتف: {client.phone ? <span className="font-mono dir-ltr">{client.phone}</span> : '—'}</span>
                  <span className="truncate">الرقم القومي: {client.national || '—'}</span>
                  <span className="col-span-2 truncate">التوكيل: {client.poa || '—'}</span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    onClick={(e) => { e.stopPropagation(); onOpenDossier(client); }}
                    className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/30 text-amber-700 dark:text-amber-300 text-[10.5px] font-bold"
                  >
                    ملف الموكل
                  </button>
                  {canManageRecords && (
                    <button
                      onClick={(e) => { e.stopPropagation(); onEditClient(client); }}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/[0.06] border border-slate-300 dark:border-white/10 text-slate-700 dark:text-slate-200 text-[10.5px] font-bold"
                      title="تعديل بيانات الموكل"
                    >
                      تعديل
                    </button>
                  )}
                  {canManageRecords && (confirmDeleteId === client.id ? (
                    <span className="flex items-center gap-1 bg-rose-500/15 border border-rose-500/40 rounded-lg px-1.5 py-0.5">
                      <span className="text-[10px] text-rose-600 dark:text-rose-300 font-bold">حذف؟</span>
                      <button
                        onClick={(e) => { e.stopPropagation(); onDeleteClient(client.id); setConfirmDeleteId(null); }}
                        className="px-1.5 py-0.5 bg-rose-600 text-white rounded text-[10px] font-bold"
                        title="تأكيد حذف الموكل نهائياً"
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
                      onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(client.id); }}
                      className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-[10.5px] font-bold"
                      title="حذف الموكل نهائياً"
                    >
                      حذف
                    </button>
                  ))}
                  {client.device_type === 'mobile' && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-300 border border-sky-400/30 text-[9.5px] font-semibold">
                      <Smartphone className="w-2.5 h-2.5" /> هاتف
                    </span>
                  )}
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
              <th className="px-2 py-2 whitespace-nowrap">اسم الموكل</th>
              <th className="px-2 py-2 whitespace-nowrap">الهاتف</th>
              <th className="px-2 py-2 whitespace-nowrap">الرقم القومي</th>
              <th className="px-2 py-2 whitespace-nowrap">التوكيل</th>
              {!phoneNoPaths && <th className="px-2 py-2 whitespace-nowrap">المجلد</th>}
              <th className="px-2 py-2 text-center whitespace-nowrap">القضايا</th>
              <th className="px-2 py-2 text-center whitespace-nowrap">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {visibleClients.map((client) => {
              const linkedCount = caseCountsByClient.get(normalizePartyName(client.name)) || 0;
              const resolvedFolderPath = client.folder_path || `${clientsBasePath}\\${client.name}`;
              const isSelected = selectedClientId === client.id;

              const fullClientCardText = `📌 *بطاقة بيانات موكل*
الموكل: ${client.name}
الهاتف: ${client.phone}
الرقم القومي: ${client.national || 'غير مدخل'}
التوكيل: ${client.poa || 'غير مدخل'}
العنوان: ${client.address || 'غير محدد'}
المجلد: ${resolvedFolderPath}
القضايا المسجلة: ${linkedCount}`;

              return (
                <tr
                  key={client.id}
                  onClick={() => onOpenDossier(client)}
                  className={`transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-amber-400/10 border-amber-400/30'
                      : 'hover:bg-slate-100/80 dark:hover:bg-white/[0.05]'
                  }`}
                  title="انقر لعرض بطاقة بيانات الموكل وكافة القضايا الخاصة به"
                >
                  <td className="px-2 py-1.5 font-bold text-amber-700 dark:text-amber-300 max-w-[160px]" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => onOpenDossier(client)}
                      className="hover:underline text-right cursor-pointer flex items-center gap-1 font-bold text-amber-600 dark:text-amber-400 max-w-full"
                      title={client.name}
                    >
                      <Users className="w-3 h-3 opacity-70 shrink-0" />
                      <span className="truncate">{client.name}</span>
                      {client.device_type === 'mobile' && (
                        <span
                          className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-sky-500/15 text-sky-600 dark:text-sky-300 border border-sky-400/30 text-[9.5px] font-semibold shrink-0"
                          title="مضاف ومتزامن من تطبيق الأندرويد"
                        >
                          <Smartphone className="w-2.5 h-2.5" />
                          <span>هاتف</span>
                        </span>
                      )}
                    </button>
                  </td>
                  <td className="px-2 py-1.5 text-slate-900 dark:text-slate-200 tabular-nums whitespace-nowrap">
                    {client.phone ? <span className="dir-ltr inline-block font-mono">{client.phone}</span> : '-'}
                  </td>
                  <td className="px-2 py-1.5 text-slate-600 dark:text-slate-400 font-mono text-[11px] tabular-nums whitespace-nowrap">
                    {client.national || '-'}
                  </td>
                  <td className="px-2 py-1.5 text-slate-700 dark:text-slate-300 max-w-[140px] truncate" title={client.poa}>
                    {client.poa || '-'}
                  </td>
                  {!phoneNoPaths && (
                  <td
                    className="px-2 py-1.5 font-mono text-[11px] text-slate-600 dark:text-slate-400 max-w-[130px]"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => onOpenFolder(resolvedFolderPath, client.name)}
                        className="flex items-center gap-1 text-amber-700 dark:text-amber-300 hover:text-amber-600 dark:hover:text-amber-200 underline font-medium truncate cursor-pointer"
                        title={`فتح المجلد: ${resolvedFolderPath}`}
                      >
                        <FolderOpen className="w-3 h-3 shrink-0 text-amber-600 dark:text-amber-400" />
                        <span className="truncate">{client.name}</span>
                      </button>
                    </div>
                  </td>
                  )}
                  <td className="px-2 py-1.5 text-center whitespace-nowrap">
                    <span className="px-1.5 py-0.5 liquid-glass-btn bg-amber-500/15 text-amber-700 dark:text-amber-300 rounded-md text-[10.5px] font-semibold border border-amber-400/25 whitespace-nowrap tabular-nums">
                      {linkedCount} قضايا
                    </span>
                  </td>
                  <td className="px-2 py-1.5 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-center gap-1">
                      <button
                        onClick={() => onOpenDossier(client)}
                        className="flex items-center gap-1 px-2 py-1 liquid-glass-btn bg-sky-500/15 hover:bg-sky-500 text-sky-800 dark:text-sky-300 hover:text-slate-950 rounded-lg text-[10.5px] font-bold border border-sky-400/30 transition-all shadow-xs cursor-pointer whitespace-nowrap shrink-0"
                        title="الملف الرقمي الشامل للموكل وكافة قضاياه"
                      >
                        <Users className="w-3 h-3" />
                        <span className="hidden sm:inline">الملف</span>
                      </button>

                      {!phoneNoPaths && (
                      <button
                        onClick={() => onOpenFolder(resolvedFolderPath, client.name)}
                        className="flex items-center gap-1 px-2 py-1 liquid-glass-btn bg-slate-100 dark:bg-white/[0.06] hover:bg-amber-400 text-slate-800 dark:text-slate-200 hover:text-slate-950 border border-slate-300 dark:border-white/10 rounded-lg text-[10.5px] font-bold transition-all shadow-xs cursor-pointer whitespace-nowrap shrink-0"
                        title="فتح مجلد ملف الموكل مباشرة على الجهاز"
                      >
                        <FolderOpen className="w-3 h-3" />
                        <span className="hidden sm:inline">المجلد</span>
                      </button>
                      )}

                      <button
                        onClick={() => onEditClient(client)}
                        className="p-1 text-slate-600 dark:text-slate-300 hover:text-amber-600 dark:hover:text-amber-300 hover:bg-slate-200/70 dark:hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
                        title="تعديل بيانات الموكل"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>

                      {client.phone && (
                        <button
                          type="button"
                          onClick={() => openWhatsApp({ phone: client.phone })}
                          className="p-1 text-emerald-400 hover:bg-emerald-500/20 rounded-lg transition-colors cursor-pointer"
                          title="محادثة واتساب"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <ActionMenu
                        title={`خيارات: ${client.name}`}
                        onEdit={() => onEditClient(client)}
                        onOpenFolder={() => onOpenFolder(resolvedFolderPath, client.name)}
                        folderLabel="فتح مجلد الموكل"
                        onOpenDossier={() => onOpenDossier(client)}
                        onWhatsApp={
                          client.phone
                            ? () => openWhatsApp({ phone: client.phone, message: fullClientCardText })
                            : undefined
                        }
                        onCopyText={client.poa ? { label: 'نسخ رقم التوكيل', text: client.poa } : undefined}
                        onCopyFull={{ label: 'نسخ بطاقة الموكل كاملة', text: fullClientCardText }}
                        isSelected={isSelected}
                        onToggleSelect={() => setSelectedClientId(isSelected ? null : client.id)}
                        onDelete={() => onDeleteClient(client.id)}
                        deleteLabel="حذف الموكل"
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
