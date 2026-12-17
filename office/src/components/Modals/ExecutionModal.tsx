import { UI } from '../../lib/uiText';
import React, { useState, useEffect } from 'react';
import { X, Stamp, Edit3, FolderOpen, Sparkles, CheckCircle2, User } from 'lucide-react';
import { CaseItem, Client, EXEC_TYPE_EXECUTION, ExecutionItem, ExecutionType } from '../../types';
import { doesCaseBelongToClient } from '../../lib/folderUtils';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  clients: Client[];
  cases?: CaseItem[];
  initialDate?: string;
  executionToEdit?: ExecutionItem | null;
  onSave: (item: Omit<ExecutionItem, 'id'>, editId?: string) => void;
}

export const ExecutionModal: React.FC<Props> = ({ 
  isOpen, 
  onClose, 
  clients, 
  cases = [],
  initialDate, 
  executionToEdit, 
  onSave 
}) => {
  const [type, setType] = useState<ExecutionType>('إعلان قضائي');
  const [caseNo, setCaseNo] = useState('');
  const [client, setClient] = useState('');
  const [opponentName, setOpponentName] = useState('');
  const [expertName, setExpertName] = useState('');
  const [caseType, setCaseType] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [amountText, setAmountText] = useState('');
  const [status, setStatus] = useState('');
  const [date, setDate] = useState(initialDate || new Date().toISOString().split('T')[0]);
  const [court, setCourt] = useState('');
  const [action, setAction] = useState('');
  const [notes, setNotes] = useState('');
  const [linkNotice, setLinkNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      if (executionToEdit) {
        setType(executionToEdit.type || 'إعلان قضائي');
        setCaseNo(executionToEdit.caseNo || '');
        setClient(executionToEdit.client || '');
        setOpponentName(executionToEdit.opponentName || executionToEdit.opponent_name || '');
        setExpertName(executionToEdit.expertName || executionToEdit.assigneeName || executionToEdit.assignee_name || '');
        setCaseType(executionToEdit.caseType || executionToEdit.subType || executionToEdit.sub_type || '');
        setReferenceNumber(executionToEdit.referenceNumber || executionToEdit.reference_number || '');
        setAmountText(executionToEdit.amountText || executionToEdit.amount_text || '');
        setStatus(executionToEdit.status || '');
        setDate(executionToEdit.date || new Date().toISOString().split('T')[0]);
        setCourt(executionToEdit.court || executionToEdit.authorityName || executionToEdit.authority_name || '');
        setAction(executionToEdit.action || '');
        setNotes(executionToEdit.notes || '');
      } else {
        setType('إعلان قضائي');
        setCaseNo('');
        setClient('');
        setOpponentName('');
        setExpertName('');
        setCaseType('');
        setReferenceNumber('');
        setAmountText('');
        setStatus('قيد القيد');
        setDate(initialDate || new Date().toISOString().split('T')[0]);
        setCourt('');
        setAction('');
        setNotes('');
      }
      setLinkNotice(null);
      setFormError(null);
    }
  }, [isOpen, executionToEdit, initialDate]);

  if (!isOpen) return null;

  const isEditing = Boolean(executionToEdit);

  // Client matching cases
  const clientCases = client.trim()
    ? cases.filter((c) => doesCaseBelongToClient(c, client))
    : [];

  const handleClientChange = (selectedClientName: string) => {
    setClient(selectedClientName);

    const matched = cases.filter((c) => doesCaseBelongToClient(c, selectedClientName));

    if (matched.length === 1 && !caseNo.trim()) {
      setCaseNo(matched[0].no);
      if (matched[0].court && !court.trim()) setCourt(matched[0].court);
      if (matched[0].sub && !caseType.trim()) setCaseType(matched[0].sub);
      setLinkNotice(`✨ تم ربط قضية الموكل تلقائياً: (${matched[0].no})`);
      setTimeout(() => setLinkNotice(null), 4000);
    } else if (matched.length > 1 && !caseNo.trim()) {
      setLinkNotice(`💡 لدى هذا الموكل ${matched.length} قضايا مسجلة — يمكنك اختيار القضية من القائمة أدناه`);
    }
  };

  const handleCaseNoChange = (caseNumInput: string) => {
    setCaseNo(caseNumInput);

    const matchedCase = cases.find(
      (c) => c.no.trim().toLowerCase() === caseNumInput.trim().toLowerCase()
    );

    if (matchedCase) {
      if (matchedCase.client) setClient(matchedCase.client);
      if (matchedCase.court && !court.trim()) setCourt(matchedCase.court);
      if (matchedCase.sub && !caseType.trim()) setCaseType(matchedCase.sub);
      setLinkNotice(`✨ تم استدعاء الموكل (${matchedCase.client}) والمحكمة (${matchedCase.court}) تلقائياً`);
      setTimeout(() => setLinkNotice(null), 4000);
    }
  };

  const handleSelectPredefinedCase = (caseId: string) => {
    if (!caseId) return;
    const selected = cases.find((c) => c.id === caseId);
    if (selected) {
      setCaseNo(selected.no);
      setClient(selected.client);
      setCourt(selected.court);
      if (selected.sub && !caseType.trim()) setCaseType(selected.sub);
      setLinkNotice(`✨ تم ربط بيانات القضية: ${selected.no} بالموكل: ${selected.client}`);
      setTimeout(() => setLinkNotice(null), 4000);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!caseNo.trim() || !date) {
      setFormError('الرجاء إدخال رقم القضية والتاريخ المحدد للإجراء بشكل صحيح!');
      return;
    }
    setFormError(null);

    const derivedCategory =
      type === 'جلسة خبراء'
        ? 'خبراء'
        : type === EXEC_TYPE_EXECUTION || type === 'جلسة بيوع عقارية'
        ? 'تنفيذ'
        : 'إعلان';
    const subTypeVal = caseType.trim() || (type === 'جلسة بيوع عقارية' ? 'جلسة بيوع عقارية' : undefined);
    const trimmedCourt = court.trim();
    const trimmedExpert = expertName.trim();
    const trimmedOpp = opponentName.trim();
    const trimmedRef = referenceNumber.trim();
    const trimmedAmt = amountText.trim();
    const trimmedStatus = status.trim() || action.trim();

    onSave(
      {
        type,
        category: derivedCategory,
        subType: subTypeVal,
        sub_type: subTypeVal,
        caseNo: caseNo.trim(),
        client: client.trim(),
        opponentName: trimmedOpp || undefined,
        opponent_name: trimmedOpp || undefined,
        expertName: trimmedExpert,
        assigneeName: trimmedExpert || undefined,
        assignee_name: trimmedExpert || undefined,
        caseType: caseType.trim(),
        referenceNumber: trimmedRef || undefined,
        reference_number: trimmedRef || undefined,
        amountText: trimmedAmt || undefined,
        amount_text: trimmedAmt || undefined,
        date,
        court: trimmedCourt,
        authorityName: trimmedCourt || undefined,
        authority_name: trimmedCourt || undefined,
        action: action.trim() || trimmedStatus,
        status: trimmedStatus || undefined,
        notes: notes.trim() || undefined,
        created_by: executionToEdit?.created_by || UI.t24,
        device_type: executionToEdit?.device_type || 'desktop',
        device_name: executionToEdit?.device_name || UI.t24,
        updated_at: new Date().toISOString(),
      },
      executionToEdit ? executionToEdit.id : undefined
    );

    onClose();
  };

  const getExpertLabel = () => {
    if (type === 'جلسة خبراء') return 'اسم الخبير المنتدب ومكتب الخبراء *';
    if (type === 'إعلان قضائي') return 'قلم المحضرين المختص / المحضر المنوط به الإعلان';
    if (type === 'جلسة بيوع عقارية') return 'دائرة قاضي البيوع ومقر المزاد';
    return 'الجهة المنفذة / مأمورية التنفيذ';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop-clean animate-in fade-in duration-150" onClick={onClose}>
      <div 
        className="w-full max-w-lg modal-surface-clean rounded-2xl p-6 shadow-2xl space-y-4 fast-gpu max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
          <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold text-base">
            {isEditing ? <Edit3 className="w-5 h-5" /> : <Stamp className="w-5 h-5" />}
            <span>{isEditing ? `تعديل إجراء: ${executionToEdit?.caseNo}` : 'تسجيل إعلان / جلسة خبير / مأمورية تنفيذ'}</span>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {formError && (
          <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs text-rose-600 dark:text-rose-400 font-medium">
            ⚠️ {formError}
          </div>
        )}

        {/* Smart Linking Notification */}
        {linkNotice && (
          <div className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-medium animate-fadeIn">
            <Sparkles className="w-4 h-4 shrink-0 text-amber-400" />
            <span>{linkNotice}</span>
          </div>
        )}

        {/* Quick Predefined Case Selector */}
        {cases.length > 0 && !isEditing && (
          <div className="p-2.5 rounded-xl bg-white/[0.03] border border-amber-400/20 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-amber-400/90 font-bold">
              <span className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                استدعاء سريع من قضايا المكتب
              </span>
              <span className="text-[10px] text-slate-400 font-normal">({cases.length} قضايا)</span>
            </div>
            <select
              defaultValue=""
              onChange={(e) => handleSelectPredefinedCase(e.target.value)}
              className="w-full liquid-glass-input rounded-xl px-3 py-1.5 text-xs text-slate-100 bg-slate-900/95 border border-white/10 focus:outline-none cursor-pointer"
            >
              <option value="" disabled>-- اختر قضية لملء رقم الدعوى والموكل والمحكمة تلقائياً --</option>
              {cases.map((c) => (
                <option key={c.id} value={c.id} className="bg-slate-900 text-slate-200 py-1">
                  قضية: {c.no} • الموكل: {c.client} • {c.court}
                </option>
              ))}
            </select>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-3.5 text-xs">
          <div>
            <label className="block text-slate-300 font-medium mb-1.5">نوع الإجراء القضائي *</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(['إعلان قضائي', 'جلسة خبراء', 'جلسة بيوع عقارية', EXEC_TYPE_EXECUTION] as ExecutionType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setType(t)}
                  className={`py-2 px-2 rounded-xl text-center font-bold text-[11px] transition-all cursor-pointer border ${
                    type === t
                      ? 'bg-amber-400 text-slate-950 border-amber-400 shadow-[0_0_12px_var(--accent-glow)]'
                      : 'liquid-glass-btn bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] border-white/10'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">رقم القضية *</label>
              <input
                type="text"
                required
                list="execCasesList"
                value={caseNo}
                onChange={(e) => handleCaseNoChange(e.target.value)}
                placeholder="مثال: 5612 لسنة 2026"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
              <datalist id="execCasesList">
                {cases.map((c) => (
                  <option key={c.id} value={c.no}>
                    {c.client} - {c.court}
                  </option>
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-slate-300 font-medium mb-1.5 flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <User className="w-3.5 h-3.5 text-amber-400" />
                  اسم الموكل
                </span>
                {clientCases.length > 0 && (
                  <span className="text-[10px] text-amber-400 font-bold bg-amber-400/10 px-1.5 py-0.2 rounded border border-amber-400/20">
                    {clientCases.length} قضايا
                  </span>
                )}
              </label>
              <input
                type="text"
                list="execClientsList"
                value={client}
                onChange={(e) => handleClientChange(e.target.value)}
                placeholder="اسم الموكل..."
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
              <datalist id="execClientsList">
                {clients.map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
            </div>
          </div>

          {/* Client Cases Pills */}
          {clientCases.length > 0 && (
            <div className="p-2 rounded-xl bg-amber-400/5 border border-amber-400/20 space-y-1">
              <div className="text-[11px] font-semibold text-amber-300 flex items-center gap-1">
                <FolderOpen className="w-3 h-3" />
                قضايا مسجلة للموكل (انقر لاختيار رقم القضية):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {clientCases.map((c) => {
                  const isSelected = caseNo.trim() === c.no.trim();
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setCaseNo(c.no);
                        if (c.court) setCourt(c.court);
                        if (c.sub && !caseType.trim()) setCaseType(c.sub);
                        setLinkNotice(`✅ تم اختيار القضية: ${c.no}`);
                        setTimeout(() => setLinkNotice(null), 3000);
                      }}
                      className={`text-right px-2.5 py-1 rounded-lg text-xs transition-all flex items-center gap-1.5 cursor-pointer border ${
                        isSelected
                          ? 'bg-amber-400 text-slate-950 font-bold border-amber-300 shadow-sm'
                          : 'bg-white/5 hover:bg-white/10 text-slate-200 border-white/10'
                      }`}
                    >
                      {isSelected && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                      <span className="font-mono">{c.no}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">تاريخ الإجراء / الجلسة *</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">المحكمة / قلم المحضرين</label>
              <input
                type="text"
                value={court}
                onChange={(e) => setCourt(e.target.value)}
                placeholder="المحكمة / قلم المحضرين المختص..."
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">اسم الخصم / المعلن إليه</label>
              <input
                type="text"
                value={opponentName}
                onChange={(e) => setOpponentName(e.target.value)}
                placeholder="اسم الخصم أو المنفذ ضده..."
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">رقم المحضر / الإعلان / المأمورية</label>
              <input
                type="text"
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                placeholder="رقم قيد القلم / المحضر..."
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">{getExpertLabel()}</label>
              <input
                type="text"
                value={expertName}
                onChange={(e) => setExpertName(e.target.value)}
                placeholder="مثال: الخبير م/ خالد عبد الرحمن"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">المبلغ / الأمانة / الرسم</label>
              <input
                type="text"
                value={amountText}
                onChange={(e) => setAmountText(e.target.value)}
                placeholder="مثال: أمانة خبير 5000 ج.م"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">موضوع الإجراء / المأمورية / نوع الإعلان</label>
              <input
                type="text"
                value={caseType}
                onChange={(e) => setCaseType(e.target.value)}
                placeholder="مثال: معاينة هندسية / إعلان بأصل الصحيفة..."
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">حالة الإجراء</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 bg-slate-900/95 border border-white/10 focus:outline-none cursor-pointer"
              >
                <option value="قيد القيد">قيد القيد</option>
                <option value="جاري الإعلان">جاري الإعلان</option>
                <option value="تم الإعلان">تم الإعلان</option>
                <option value="استلام صيغة">استلام صيغة</option>
                <option value="جاري التنفيذ">جاري التنفيذ</option>
                <option value="قيد المأمورية">قيد المأمورية</option>
                <option value="تم التنفيذ">تم التنفيذ</option>
                <option value="معلق / مؤجل">معلق / مؤجل</option>
                {status && !['قيد القيد', 'جاري الإعلان', 'تم الإعلان', 'استلام صيغة', 'جاري التنفيذ', 'قيد المأمورية', 'تم التنفيذ', 'معلق / مؤجل'].includes(status) && (
                  <option value={status}>{status}</option>
                )}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-slate-300 font-medium mb-1.5">المطلوب إنجازه</label>
            <textarea
              rows={2}
              value={action}
              onChange={(e) => setAction(e.target.value)}
              placeholder="مثال: سداد أمانة الخبير وتقديم عقود الملكية والرسومات الهندسية..."
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
            />
          </div>

          <div>
            <label className="block text-slate-300 font-medium mb-1.5">ملاحظات تنفيذية إضافية</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="ملاحظات إضافية من الهاتف أو قلم المحضرين..."
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
            />
          </div>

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
              className="px-4 py-2 liquid-glass-btn bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold rounded-xl transition-all border-amber-400/40 shadow-[0_0_12px_var(--accent-glow)] cursor-pointer"
            >
              {isEditing ? 'حفظ التعديلات' : 'تسجيل الإجراء'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
