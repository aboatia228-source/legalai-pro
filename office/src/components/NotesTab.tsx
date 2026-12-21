import { UI } from '../lib/uiText';
import React, { useState, useMemo } from 'react';
import { formatDate } from '../lib/format';
import {
  StickyNote,
  Plus,
  Pin,
  PinOff,
  Trash2,
  Edit3,
  Copy,
  Check,
  FolderOpen,
  User,
  Building2,
  Printer,
  Tag,
  Clock,
  Layers,
} from 'lucide-react';
import { NoteItem, CaseItem, Client, LawyerProfile } from '../types';
import { printNotePdf } from '../lib/printPdfUtils';
import { WorkspaceCardShell } from './ui/WorkspaceCardShell';
import { SectionHeaderBar } from './ui/SectionHeaderBar';
import { PendingApprovalNotice } from './PendingApprovalBadge';
import { usePendingApprovalRows } from '../hooks/usePendingApprovalRows';

interface Props {
  notes: NoteItem[];
  cases: CaseItem[];
  clients: Client[];
  profile?: LawyerProfile;
  onOpenAddModal: (caseId?: string) => void;
  onEditNote: (note: NoteItem) => void;
  onDeleteNote: (id: string) => void;
  onTogglePin: (id: string) => void;
  onSelectCase?: (caseItem: CaseItem) => void;
  onOpenClientDossier?: (client: Client) => void;
  onNotify?: (msg: string) => void;
}

const CATEGORIES = [
  'الكل',
  'ملاحظة عامة',
  'مذكرة دفاع',
  'تكليف إجرائي',
  'استفسار موكل',
  'جلسة تحقيق',
  'مستند مطلوب',
] as const;

export const NotesTab: React.FC<Props> = ({
  notes,
  cases,
  clients,
  profile,
  onOpenAddModal,
  onEditNote,
  onDeleteNote,
  onTogglePin,
  onSelectCase,
  onOpenClientDossier,
  onNotify,
}) => {
  // تعديلات الجهاز المستنية اعتماد المكتب: بتتعرض على الشاشة بدل ما تتخفي.
  const pendingApprovalIds = usePendingApprovalRows();

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCaseFilter, setSelectedCaseFilter] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('الكل');
  const [showPinnedOnly, setShowPinnedOnly] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingNoteId, setDeletingNoteId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Statistics
  const totalNotes = notes.length;
  const pinnedNotesCount = notes.filter((n) => n.isPinned).length;
  const caseLinkedNotesCount = notes.filter((n) => n.caseId || n.caseNo).length;
  const generalNotesCount = totalNotes - caseLinkedNotesCount;

  // Filtered Notes
  const filteredNotes = useMemo(() => {
    return notes
      .filter((n) => {
        if (searchTerm.trim()) {
          const q = searchTerm.trim().toLowerCase();
          const matchTitle = n.title.toLowerCase().includes(q);
          const matchContent = n.content.toLowerCase().includes(q);
          const matchCaseNo = n.caseNo?.toLowerCase().includes(q) || false;
          const matchClient = n.clientName?.toLowerCase().includes(q) || false;
          const matchCourt = n.court?.toLowerCase().includes(q) || false;
          if (!matchTitle && !matchContent && !matchCaseNo && !matchClient && !matchCourt) {
            return false;
          }
        }

        if (selectedCaseFilter !== 'all') {
          if (selectedCaseFilter === 'unlinked') {
            if (n.caseId || n.caseNo) return false;
          } else if (n.caseId !== selectedCaseFilter && n.caseNo !== selectedCaseFilter) {
            return false;
          }
        }

        if (selectedCategory !== 'الكل' && n.category !== selectedCategory) {
          return false;
        }

        if (showPinnedOnly && !n.isPinned) return false;

        return true;
      })
      .sort((a, b) => {
        if (a.isPinned && !b.isPinned) return -1;
        if (!a.isPinned && b.isPinned) return 1;
        const dateA = new Date(a.updated_at || a.created_at).getTime();
        const dateB = new Date(b.updated_at || b.created_at).getTime();
        return dateB - dateA;
      });
  }, [notes, searchTerm, selectedCaseFilter, selectedCategory, showPinnedOnly]);

  const handleCopyNote = (note: NoteItem) => {
    const textToCopy = `الملاحظة: ${note.title}\n${note.caseNo ? `القضية: ${note.caseNo} - الموكل: ${note.clientName || ''}\n` : ''}${note.content}`;
    navigator.clipboard.writeText(textToCopy);
    setCopiedId(note.id);
    onNotify?.('📋 تم نسخ نص الملاحظة إلى الحافظة');
    setTimeout(() => setCopiedId(null), 2500);
  };

  const handlePrintNote = (note: NoteItem) => {
    printNotePdf({
      note,
      profile,
      onNotify,
    });
  };

  const getColorClasses = (color?: NoteItem['color']) => {
    switch (color) {
      case 'blue':
        return {
          border: 'border-sky-500/30 hover:border-sky-400/60',
          accent: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
          glow: 'hover:shadow-[0_0_20px_rgba(56,189,248,0.15)]',
        };
      case 'emerald':
        return {
          border: 'border-emerald-500/30 hover:border-emerald-400/60',
          accent: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
          glow: 'hover:shadow-[0_0_20px_rgba(16,185,129,0.15)]',
        };
      case 'purple':
        return {
          border: 'border-purple-500/30 hover:border-purple-400/60',
          accent: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
          glow: 'hover:shadow-[0_0_20px_rgba(168,85,247,0.15)]',
        };
      case 'rose':
        return {
          border: 'border-rose-500/30 hover:border-rose-400/60',
          accent: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
          glow: 'hover:shadow-[0_0_20px_rgba(244,63,94,0.15)]',
        };
      case 'slate':
        return {
          border: 'border-slate-500/30 hover:border-slate-400/60',
          accent: 'bg-slate-500/15 text-slate-500 dark:text-slate-300 border-slate-500/30',
          glow: 'hover:shadow-[0_0_20px_rgba(148,163,184,0.15)]',
        };
      case 'amber':
      default:
        return {
          border: 'border-amber-500/30 hover:border-amber-400/60',
          accent: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
          glow: 'hover:shadow-[0_0_20px_var(--accent-glow)]',
        };
    }
  };

  return (
    <WorkspaceCardShell
      isFullscreen={isFullscreen}
      onCloseFullscreen={() => setIsFullscreen(false)}
    >
      <PendingApprovalNotice ids={pendingApprovalIds} className="mx-3 mt-2" />
      <div className={isFullscreen ? 'flex-1 flex flex-col min-h-0 overflow-hidden' : 'flex flex-col'} dir="rtl">
        <SectionHeaderBar
          icon={<StickyNote className="w-5 h-5 text-amber-500 dark:text-amber-400 shrink-0" />}
          title="مفكرة الملاحظات والمهام الإجرائية"
          count={filteredNotes.length}
          subtitle="دوّن أفكار الدفوع، المذكرات، المستندات المطلوبة، والمهام الإجرائية مع ربطها بملفات القضايا والموكلين"
          isFullscreen={isFullscreen}
          onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
          searchQuery={searchTerm}
          onSearchChange={setSearchTerm}
          searchPlaceholder="بحث في الملاحظات، رقم القضية، الموكل، الدفوع..."
          primaryActionLabel="إضافة ملاحظة جديدة"
          primaryActionIcon={<Plus className="w-4 h-4 stroke-[2.5]" />}
          onPrimaryAction={() => onOpenAddModal()}
        />

        {/* Quick Statistics Bar */}
        {!isFullscreen && (
          <div className="shrink-0 grid grid-cols-2 sm:grid-cols-4 gap-3 px-4 pt-3">
            <div className="p-3 liquid-glass rounded-xl border border-slate-200/70 dark:border-white/10 flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-400/10 flex items-center justify-center text-amber-400 border border-amber-400/20 shrink-0">
                <Layers className="w-4 h-4" />
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">إجمالي الملاحظات</div>
                <div className="text-lg font-black text-slate-100 tabular-nums">{totalNotes}</div>
              </div>
            </div>

            <div className="p-3 liquid-glass rounded-xl border border-slate-200/70 dark:border-white/10 flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-sky-400/10 flex items-center justify-center text-sky-400 border border-sky-400/20 shrink-0">
                <FolderOpen className="w-4 h-4" />
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">مرتبطة بقضايا</div>
                <div className="text-lg font-black text-slate-100 tabular-nums">{caseLinkedNotesCount}</div>
              </div>
            </div>

            <div className="p-3 liquid-glass rounded-xl border border-slate-200/70 dark:border-white/10 flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-500/10 flex items-center justify-center text-amber-400 border border-amber-400/20 shrink-0">
                <Pin className="w-4 h-4 fill-current" />
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">المثبتة</div>
                <div className="text-lg font-black text-slate-100 tabular-nums">{pinnedNotesCount}</div>
              </div>
            </div>

            <div className="p-3 liquid-glass rounded-xl border border-slate-200/70 dark:border-white/10 flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-emerald-400/10 flex items-center justify-center text-emerald-400 border border-emerald-400/20 shrink-0">
                <StickyNote className="w-4 h-4" />
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">ملاحظات عامة للمكتب</div>
                <div className="text-lg font-black text-slate-100 tabular-nums">{generalNotesCount}</div>
              </div>
            </div>
          </div>
        )}

        {/* Filters Toolbar */}
        <div className="shrink-0 px-4 py-3 border-b border-slate-200/80 dark:border-white/10 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex-1 min-w-[220px]">
              <select
                value={selectedCaseFilter}
                onChange={(e) => setSelectedCaseFilter(e.target.value)}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-xs text-slate-100 bg-slate-900/90 border border-slate-200/70 dark:border-white/10 focus:outline-none cursor-pointer"
              >
                <option value="all">📁 جميع الملاحظات (كل القضايا والملاحظات العامة)</option>
                <option value="unlinked">📝 الملاحظات العامة غير المرتبطة بقضية</option>
                {cases.map((c) => (
                  <option key={c.id} value={c.id}>
                    قضية: {c.no} • {c.client}
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={() => setShowPinnedOnly(!showPinnedOnly)}
              className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                showPinnedOnly
                  ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-[0_0_10px_var(--accent-glow)]'
                  : 'bg-white/5 hover:bg-white/10 text-slate-500 dark:text-slate-300 border-slate-200/70 dark:border-white/10'
              }`}
            >
              <Pin className={`w-3.5 h-3.5 ${showPinnedOnly ? 'fill-current' : ''}`} />
              <span>المثبتة فقط ({pinnedNotesCount})</span>
            </button>

            {(searchTerm || selectedCaseFilter !== 'all' || selectedCategory !== 'الكل' || showPinnedOnly) && (
              <button
                onClick={() => {
                  setSearchTerm('');
                  setSelectedCaseFilter('all');
                  setSelectedCategory('الكل');
                  setShowPinnedOnly(false);
                }}
                className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-500 dark:text-slate-400 hover:text-slate-200 border border-slate-200/70 dark:border-white/10 text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                إعادة ضبط
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pb-0.5 scrollbar-none">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap ml-1 flex items-center gap-1 shrink-0">
              <Tag className="w-3 h-3" />
              التصنيف:
            </span>
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`text-xs px-3 py-1 rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer border ${
                  selectedCategory === cat
                    ? 'bg-amber-400 text-slate-950 font-bold border-amber-400 shadow-sm'
                    : 'bg-white/5 hover:bg-white/10 text-slate-500 dark:text-slate-300 border-slate-200/70 dark:border-white/10'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Notes Grid Scroll Area */}
        <div className={isFullscreen ? 'flex-1 min-h-0 overflow-y-auto p-4' : 'p-4'}>
          {filteredNotes.length === 0 ? (
            <div className="h-full min-h-[240px] text-center space-y-3 flex flex-col items-center justify-center">
              <div className="w-14 h-14 rounded-2xl bg-amber-400/10 border border-amber-400/20 text-amber-400 flex items-center justify-center mx-auto shadow-lg">
                <StickyNote className="w-7 h-7" />
              </div>
              <h3 className="text-base font-bold text-slate-200">
                {notes.length === 0 ? 'المفكرة القانونية خالية حتى الآن' : 'لا توجد ملاحظات تطابق معايير البحث'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                {notes.length === 0
                  ? 'سجل ملاحظاتك وأفكار الدفوع والمهام القضائية بكل سهولة، واربطها بالقضايا والموكلين لتظل في متناول يدك دائماً.'
                  : 'جرّب تغيير كلمات البحث أو إعادة ضبط خيارات التصفية.'}
              </p>
              <button
                onClick={() =>
                  onOpenAddModal(
                    selectedCaseFilter !== 'all' && selectedCaseFilter !== 'unlinked'
                      ? selectedCaseFilter
                      : undefined
                  )
                }
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition-all shadow-[0_0_12px_var(--accent-glow)] cursor-pointer mt-2"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>إضافة ملاحظة جديدة الآن</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 content-start">
              {filteredNotes.map((note) => {
                const colorStyle = getColorClasses(note.color);
                const isCopied = copiedId === note.id;
                const linkedCase = cases.find((c) => c.id === note.caseId || c.no === note.caseNo);
                const linkedClient = clients.find((cl) => cl.name === note.clientName);

                return (
                  <div
                    key={note.id}
                    className={`liquid-glass liquid-glass-card rounded-2xl p-4 flex flex-col justify-between border transition-all duration-200 fast-gpu ${colorStyle.border} ${colorStyle.glow} ${
                      note.isPinned ? 'ring-1 ring-amber-400/50' : ''
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${colorStyle.accent}`}>
                            {note.category || 'ملاحظة عامة'}
                          </span>

                          {(note.sourceSection || note.source_section) && (note.sourceSection || note.source_section) !== 'مفكرة حرة' && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white/[0.06] text-slate-500 dark:text-slate-300 border border-slate-200/70 dark:border-white/10">
                              {note.sourceSection || note.source_section}
                            </span>
                          )}

                          {note.device_type === 'mobile' && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              من الهاتف
                            </span>
                          )}

                          {note.isPinned && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-400 text-slate-950 flex items-center gap-1 shadow-xs">
                              <Pin className="w-2.5 h-2.5 fill-current" />
                              مثبتة
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => onTogglePin(note.id)}
                            className={`p-1 rounded-lg transition-colors cursor-pointer ${
                              note.isPinned
                                ? 'text-amber-400 hover:text-amber-300 bg-amber-400/10'
                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-200 hover:bg-white/10'
                            }`}
                            title={note.isPinned ? 'إلغاء التثبيت' : UI.t14}
                          >
                            {note.isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                          </button>

                          <button
                            onClick={() => onEditNote(note)}
                            className="p-1 text-slate-500 dark:text-slate-400 hover:text-amber-400 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                            title="تعديل الملاحظة"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          {deletingNoteId === note.id ? (
                            <div className="flex items-center gap-1 bg-rose-500/10 px-1.5 py-0.5 rounded-lg border border-rose-500/30 text-[10px]">
                              <span className="text-rose-400 font-semibold">حذف؟</span>
                              <button
                                onClick={() => {
                                  onDeleteNote(note.id);
                                  setDeletingNoteId(null);
                                }}
                                className="px-1.5 py-0.5 bg-rose-600 hover:bg-rose-700 text-white rounded font-bold cursor-pointer transition"
                                title="تأكيد الحذف"
                              >
                                نعم
                              </button>
                              <button
                                onClick={() => setDeletingNoteId(null)}
                                className="px-1.5 py-0.5 bg-white/10 hover:bg-white/20 text-slate-500 dark:text-slate-300 rounded cursor-pointer transition"
                                title="إلغاء"
                              >
                                لا
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setDeletingNoteId(note.id)}
                              className="p-1 text-slate-500 dark:text-slate-400 hover:text-rose-400 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                              title="حذف الملاحظة"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <h3 className="text-sm font-bold text-slate-100 leading-snug">{note.title}</h3>

                      {note.caseNo || note.clientName ? (
                        <div className="p-2.5 rounded-xl bg-white/[0.04] border border-slate-200/70 dark:border-white/10 space-y-1 text-[11px]">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-amber-300 flex items-center gap-1 font-mono tabular-nums">
                              <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              {note.caseNo || 'قضية مسجلة'}
                            </span>
                            {linkedCase && onSelectCase && (
                              <button
                                type="button"
                                onClick={() => onSelectCase(linkedCase)}
                                className="text-[10px] text-amber-400 hover:underline cursor-pointer font-medium"
                              >
                                عرض القضية ←
                              </button>
                            )}
                          </div>

                          {note.clientName && (
                            <div className="flex items-center justify-between text-slate-500 dark:text-slate-300">
                              <span className="flex items-center gap-1 text-slate-500 dark:text-slate-300 truncate">
                                <User className="w-3 h-3 text-slate-500 dark:text-slate-400 shrink-0" />
                                {note.clientName}
                              </span>
                              {linkedClient && onOpenClientDossier && (
                                <button
                                  type="button"
                                  onClick={() => onOpenClientDossier(linkedClient)}
                                  className="text-[10px] text-slate-500 dark:text-slate-400 hover:text-amber-300 hover:underline cursor-pointer"
                                >
                                  الملف الشامل
                                </button>
                              )}
                            </div>
                          )}

                          {note.court && (
                            <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400 text-[10px] truncate">
                              <Building2 className="w-3 h-3 shrink-0" />
                              <span>{note.court}</span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 bg-white/[0.02] px-2 py-1 rounded-lg border border-white/5 flex items-center gap-1">
                          <StickyNote className="w-3 h-3 opacity-60" />
                          <span>ملاحظة عامة للمكتب (غير مرتبطة بقضية محددة)</span>
                        </div>
                      )}

                      <div className="pt-1 text-xs text-slate-800 dark:text-slate-200/90 leading-relaxed whitespace-pre-wrap line-clamp-6 font-sans select-text">
                        {note.content}
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-200/70 dark:border-white/10 flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                      <div className="flex items-center gap-1 tabular-nums">
                        <Clock className="w-3 h-3 text-slate-600 dark:text-slate-400" />
                        <span>
                          {note.created_at
                            ? formatDate(new Date(note.created_at))
                            : ''}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => handleCopyNote(note)}
                          className="px-2 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-slate-500 dark:text-slate-300 hover:text-amber-300 border border-white/5 transition-colors flex items-center gap-1 cursor-pointer"
                          title="نسخ نص الملاحظة"
                        >
                          {isCopied ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              <span className="text-emerald-400 font-bold">تم النسخ</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>نسخ</span>
                            </>
                          )}
                        </button>

                        <button
                          data-print-row="notes"
                          onClick={() => handlePrintNote(note)}
                          className="p-1 rounded-lg bg-white/5 hover:bg-white/10 text-slate-500 dark:text-slate-400 hover:text-slate-200 border border-white/5 transition-colors cursor-pointer"
                          title="طباعة الملاحظة"
                        >
                          <Printer className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </WorkspaceCardShell>
  );
};
