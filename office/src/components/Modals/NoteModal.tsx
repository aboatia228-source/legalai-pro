import { UI } from '../../lib/uiText';
import React, { useState, useEffect, useRef } from 'react';
import { X, StickyNote, Edit3, FolderOpen, Pin, Tag } from 'lucide-react';
import { NoteItem, CaseItem, Client } from '../../types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  cases: CaseItem[];
  clients: Client[];
  initialCaseId?: string;
  noteToEdit?: NoteItem | null;
  onSave: (note: Omit<NoteItem, 'id' | 'created_at'>, editId?: string) => void;
}

const CATEGORIES: NoteItem['category'][] = [
  'ملاحظة عامة',
  'مذكرة دفاع',
  'تكليف إجرائي',
  'استفسار موكل',
  'جلسة تحقيق',
  'مستند مطلوب',
];

const COLORS: { id: NoteItem['color']; label: string; bgClass: string; borderClass: string }[] = [
  { id: 'amber', label: 'عنبري', bgClass: 'bg-amber-500/20 text-amber-300', borderClass: 'border-amber-400/40' },
  { id: 'blue', label: 'أزرق', bgClass: 'bg-sky-500/20 text-sky-300', borderClass: 'border-sky-400/40' },
  { id: 'emerald', label: 'زمردي', bgClass: 'bg-emerald-500/20 text-emerald-300', borderClass: 'border-emerald-400/40' },
  { id: 'purple', label: 'أرجواني', bgClass: 'bg-purple-500/20 text-purple-300', borderClass: 'border-purple-400/40' },
  { id: 'rose', label: 'وردي', bgClass: 'bg-rose-500/20 text-rose-300', borderClass: 'border-rose-400/40' },
  { id: 'slate', label: 'رمادي', bgClass: 'bg-slate-500/20 text-slate-300', borderClass: 'border-slate-400/40' },
];

export const NoteModal: React.FC<Props> = ({
  isOpen,
  onClose,
  cases,
  clients,
  initialCaseId,
  noteToEdit,
  onSave,
}) => {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [isLinkedToCase, setIsLinkedToCase] = useState(false);
  const [selectedCaseId, setSelectedCaseId] = useState('');
  const [customCaseNo, setCustomCaseNo] = useState('');
  const [clientName, setClientName] = useState('');
  const [court, setCourt] = useState('');
  const [category, setCategory] = useState<NoteItem['category']>('ملاحظة عامة');
  const [color, setColor] = useState<NoteItem['color']>('amber');
  const [isPinned, setIsPinned] = useState(false);
  const [sourceSection, setSourceSection] = useState('مفكرة حرة');
  const [attachToDesktopNotebook, setAttachToDesktopNotebook] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  // نفس القاعدة: القوائم بتتقرا من مرجع حي، ومش بتدخل في اعتماديات الفورم.
  const casesRef = useRef(cases);
  casesRef.current = cases;
  const noteToEditRef = useRef(noteToEdit);
  noteToEditRef.current = noteToEdit;

  useEffect(() => {
    const cases = casesRef.current;
    const noteToEdit = noteToEditRef.current;
    if (isOpen) {
      if (noteToEdit) {
        setTitle(noteToEdit.title || '');
        setContent(noteToEdit.content || '');
        setIsLinkedToCase(Boolean(noteToEdit.caseId || noteToEdit.caseNo));
        setSelectedCaseId(noteToEdit.caseId || '');
        setCustomCaseNo(noteToEdit.caseNo || '');
        setClientName(noteToEdit.clientName || '');
        setCourt(noteToEdit.court || '');
        setCategory(noteToEdit.category || 'ملاحظة عامة');
        setColor(noteToEdit.color || 'amber');
        setIsPinned(Boolean(noteToEdit.isPinned));
        setSourceSection(noteToEdit.sourceSection || noteToEdit.source_section || 'مفكرة حرة');
        setAttachToDesktopNotebook((noteToEdit.attachToDesktopNotebook ?? noteToEdit.attach_to_desktop_notebook) !== false);
      } else {
        setTitle('');
        setContent('');
        if (initialCaseId) {
          setIsLinkedToCase(true);
          setSelectedCaseId(initialCaseId);
          const found = cases.find((c) => c.id === initialCaseId);
          if (found) {
            setCustomCaseNo(found.no);
            setClientName(found.client);
            setCourt(found.court);
          }
        } else {
          setIsLinkedToCase(false);
          setSelectedCaseId('');
          setCustomCaseNo('');
          setClientName('');
          setCourt('');
        }
        setCategory('ملاحظة عامة');
        setColor('amber');
        setIsPinned(false);
        setSourceSection(initialCaseId ? 'متابعة قضية' : 'مفكرة حرة');
        setAttachToDesktopNotebook(true);
      }
      setFormError(null);
    }
  }, [isOpen, noteToEdit?.id, initialCaseId]);

  if (!isOpen) return null;

  const isEditing = Boolean(noteToEdit);

  // When picking a case from dropdown
  const handleCaseSelect = (caseId: string) => {
    setSelectedCaseId(caseId);
    if (!caseId) {
      setCustomCaseNo('');
      setClientName('');
      setCourt('');
      return;
    }
    const found = cases.find((c) => c.id === caseId);
    if (found) {
      setCustomCaseNo(found.no);
      setClientName(found.client);
      setCourt(found.court);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) {
      setFormError('يرجى كتابة عنوان الملاحظة وتفاصيلها بشكل كامل!');
      return;
    }
    setFormError(null);

    onSave(
      {
        title: title.trim(),
        content: content.trim(),
        caseId: isLinkedToCase ? (selectedCaseId || undefined) : undefined,
        caseNo: isLinkedToCase ? (customCaseNo.trim() || undefined) : undefined,
        clientName: isLinkedToCase ? (clientName.trim() || undefined) : undefined,
        court: isLinkedToCase ? (court.trim() || undefined) : undefined,
        category,
        color,
        isPinned,
        sourceSection: sourceSection || 'مفكرة حرة',
        source_section: sourceSection || 'مفكرة حرة',
        sourceRecordId: noteToEdit?.sourceRecordId || noteToEdit?.source_record_id || (isLinkedToCase ? selectedCaseId || undefined : undefined),
        source_record_id: noteToEdit?.source_record_id || noteToEdit?.sourceRecordId || (isLinkedToCase ? selectedCaseId || undefined : undefined),
        attachToDesktopNotebook,
        attach_to_desktop_notebook: attachToDesktopNotebook,
        updated_at: new Date().toISOString(),
        device_name: noteToEdit?.device_name || UI.t24,
      },
      noteToEdit ? noteToEdit.id : undefined
    );

    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop-clean animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl modal-surface-clean rounded-2xl p-6 shadow-2xl space-y-4 fast-gpu max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
          <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold text-base">
            {isEditing ? <Edit3 className="w-5 h-5" /> : <StickyNote className="w-5 h-5" />}
            <span>{isEditing ? `تعديل الملاحظة: ${noteToEdit?.title}` : 'تسجيل ملاحظة قانونية جديدة'}</span>
          </div>
          <button
            onClick={onClose}
            className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {formError && (
          <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs text-rose-600 dark:text-rose-400 font-medium">
            ⚠️ {formError}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4 text-xs">
          {/* Note Title & Pin */}
          <div className="flex items-start gap-3">
            <div className="flex-1">
              <label className="block text-slate-300 font-medium mb-1.5">عنوان أو موضوع الملاحظة *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: نقطة هامة في الدفع بالتقادم / مطلوب شهادة من جدول المحكمة"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all font-semibold"
              />
            </div>

            <div className="pt-6">
              <button
                type="button"
                onClick={() => setIsPinned(!isPinned)}
                className={`p-2.5 rounded-xl border transition-all cursor-pointer flex items-center gap-1.5 text-xs font-bold ${
                  isPinned
                    ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-[0_0_12px_var(--accent-glow)]'
                    : 'bg-white/5 hover:bg-white/10 text-slate-300 border-white/10'
                }`}
                title={isPinned ? 'مثبتة في القمة' : UI.t14}
              >
                <Pin className={`w-4 h-4 ${isPinned ? 'fill-current' : ''}`} />
                <span className="max-sm:hidden">{isPinned ? 'مثبتة' : 'تثبيت'}</span>
              </button>
            </div>
          </div>

          {/* Category & Color Tag */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1.5 flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-amber-400" />
                تصنيف الملاحظة
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as NoteItem['category'])}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all bg-slate-900/90 cursor-pointer"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat} className="bg-slate-900 text-slate-100">
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-slate-300 font-medium mb-1.5">لون البطاقة المميز</label>
              <div className="flex items-center gap-1.5 pt-1">
                {COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setColor(c.id)}
                    className={`w-7 h-7 rounded-lg transition-all border cursor-pointer ${c.bgClass} ${
                      color === c.id
                        ? `${c.borderClass} ring-2 ring-amber-400/80 scale-110 shadow-md`
                        : 'border-transparent opacity-60 hover:opacity-100'
                    }`}
                    title={c.label}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Case Linking Section (Toggle + Select) */}
          <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/10 space-y-3">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 font-bold text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={isLinkedToCase}
                  onChange={(e) => setIsLinkedToCase(e.target.checked)}
                  className="w-4 h-4 rounded text-amber-500 bg-slate-800 border-white/20 focus:ring-0 cursor-pointer"
                />
                <span className="flex items-center gap-1.5 text-amber-400">
                  <FolderOpen className="w-4 h-4" />
                  ربط هذه الملاحظة بملف قضية مسجلة
                </span>
              </label>

              {isLinkedToCase && cases.length > 0 && (
                <span className="text-[10px] text-slate-400 bg-white/5 px-2 py-0.5 rounded-full border border-white/10">
                  {cases.length} قضايا مسجلة
                </span>
              )}
            </div>

            {isLinkedToCase && (
              <div className="space-y-3 pt-2 border-t border-white/10 animate-fadeIn">
                {/* Choose from registered cases */}
                {cases.length > 0 ? (
                  <div>
                    <label className="block text-slate-300 font-medium mb-1 flex items-center justify-between">
                      <span>اختر من القضايا المسجلة بالمكتب:</span>
                      <span className="text-[10px] text-amber-300 font-normal">يتم ملء رقم القضية والموكل والمحكمة تلقائياً</span>
                    </label>
                    <select
                      value={selectedCaseId}
                      onChange={(e) => handleCaseSelect(e.target.value)}
                      className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 bg-slate-900/95 border border-white/10 focus:outline-none cursor-pointer text-xs"
                    >
                      <option value="">-- اختر ملف القضية --</option>
                      {cases.map((c) => (
                        <option key={c.id} value={c.id} className="bg-slate-900 text-slate-100">
                          قضية: {c.no} • الموكل: {c.client} • ({c.court})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-400 bg-white/[0.02] p-2.5 rounded-xl border border-white/5">
                    لا توجد قضايا مسجلة حالياً، يمكنك كتابة رقم القضية واسم الموكل يدوياً أدناه وسيقوم النظام بربطها.
                  </div>
                )}

                {/* Case Details Inputs */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-slate-300 text-[11px] mb-1">رقم القضية</label>
                    <input
                      type="text"
                      value={customCaseNo}
                      onChange={(e) => setCustomCaseNo(e.target.value)}
                      placeholder="رقم الدعوى..."
                      className="w-full liquid-glass-input rounded-xl px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-300 text-[11px] mb-1">اسم الموكل</label>
                    <input
                      type="text"
                      list="noteClientsList"
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      placeholder="اسم الموكل..."
                      className="w-full liquid-glass-input rounded-xl px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                    />
                    <datalist id="noteClientsList">
                      {clients.map((c) => (
                        <option key={c.id} value={c.name} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-slate-300 text-[11px] mb-1">المحكمة</label>
                    <input
                      type="text"
                      value={court}
                      onChange={(e) => setCourt(e.target.value)}
                      placeholder="المحكمة والدائرة..."
                      className="w-full liquid-glass-input rounded-xl px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Source section & Notebook routing */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-white/[0.02] border border-white/10">
            <div>
              <label className="block text-slate-300 font-medium mb-1">القسم المرتبط / المصدر</label>
              <select
                value={sourceSection}
                onChange={(e) => setSourceSection(e.target.value)}
                className="w-full liquid-glass-input rounded-xl px-3 py-1.5 text-slate-100 bg-slate-900/95 border border-white/10 focus:outline-none cursor-pointer"
              >
                <option value="مفكرة حرة">مفكرة حرة</option>
                <option value="متابعة قضية">متابعة قضية</option>
                <option value="جلسة">جلسة</option>
                <option value="معاينة / خبير">معاينة / خبير</option>
                <option value="إعلان وتنفيذ">إعلان وتنفيذ</option>
                <option value="استرداد وإعارة">استرداد وإعارة</option>
                {sourceSection && !['مفكرة حرة', 'متابعة قضية', 'جلسة', 'معاينة / خبير', 'إعلان وتنفيذ', 'استرداد وإعارة'].includes(sourceSection) && (
                  <option value={sourceSection}>{sourceSection}</option>
                )}
              </select>
            </div>
            <label className="flex items-center gap-2 text-slate-200 font-medium cursor-pointer select-none pt-5">
              <input
                type="checkbox"
                checked={attachToDesktopNotebook}
                onChange={(e) => setAttachToDesktopNotebook(e.target.checked)}
                className="w-4 h-4 rounded text-amber-500 bg-slate-800 border-white/20 focus:ring-0 cursor-pointer"
              />
              <span className="text-[11px]">توجيه للمفكرة المركزية والمزامنة مع الهاتف</span>
            </label>
          </div>

          {/* Note Content */}
          <div>
            <label className="block text-slate-300 font-medium mb-1.5">نص وتفاصيل الملاحظة القانونية *</label>
            <textarea
              required
              rows={6}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="اكتب ملاحظاتك، الدفوع القانونية المستجدة، المهام المطلوبة من المساعدين، أو أي وقائع تود تدوينها..."
              className="w-full liquid-glass-input rounded-xl px-3.5 py-2.5 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all leading-relaxed font-sans"
            />
          </div>

          {/* Modal Actions */}
          <div className="flex justify-end gap-2.5 pt-3 border-t border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 liquid-glass-btn bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 rounded-xl transition-all font-medium border border-white/10 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="px-5 py-2 liquid-glass-btn bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold rounded-xl transition-all border-amber-400/40 shadow-[0_0_12px_var(--accent-glow)] cursor-pointer"
            >
              {isEditing ? 'حفظ التعديلات' : 'حفظ الملاحظة بالمفكرة'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
